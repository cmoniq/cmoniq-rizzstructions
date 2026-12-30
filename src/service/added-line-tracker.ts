import { canonicalToolName } from "../conditional-instructions/cli-instruction.js"
import type { RizzstructionsEngine } from "../core/engine.js"
import { findRepositories } from "../core/find-repositories.js"
import { readAddedLines, readCheckout, type Checkout } from "./added-lines.js"
import { unknownWrittenText } from "./missing.js"
import type { HookFactOverrides, ServiceEventRequest, ServiceMissing } from "./protocol.js"

/** How long one comparison may take. The IDE waits for the answer of the service, and the agent waits for the IDE. */
const COMPARISON_LIMIT_MS = 700

/** The tools that write no file. Every other tool may write one, also a tool that nobody knows here. */
const READING_TOOLS: ReadonlySet<string> = new Set(["read", "glob", "grep", "list", "webfetch", "websearch", "question"])

/** What a call added, and what to tell the session about a repository in which git did not answer. */
export interface AddedLines {
  readonly lines: readonly string[]
  readonly missing: readonly ServiceMissing[]
}

/** The calls of one session. */
interface SessionCalls {
  /** The repositories before every call that is running, by the name of the call. */
  readonly running: Map<string, readonly Checkout[]>
  /**
   * The repositories before the calls whose lines nobody has seen yet, by their root.
   *
   * No IDE reports the end of a call that fails, and `make && npm test` fails after it has written.
   * So the next call starts from the same state, and its end brings the lines of both.
   */
  readonly unseen: Map<string, Checkout>
  /** The repositories in which git did not answer, with what the session is told about them. */
  readonly stopped: Map<string, ServiceMissing>
}

/** Both events of a call name the same tool, path and command, and nothing else tells calls at the same time apart. */
function nameCall({ tool, path, command }: HookFactOverrides): string {
  return JSON.stringify([tool, path, command])
}

/**
 * Finds the lines that every tool call of a session added, as far as a prompt of the session waits
 * for a written text (`SRQ-RIZ-100`). A session without such a prompt starts no git command.
 */
export class AddedLineTracker {
  private readonly sessions = new Map<string, SessionCalls>()

  async observe(engine: RizzstructionsEngine, session: string, request: ServiceEventRequest): Promise<AddedLines> {
    const { moments, observeOnly, overrides: facts = {} } = request
    const calls = this.callsOf(session)
    if (moments.includes("prompt")) {
      // What the developer has changed by hand since the last call is no work of the agent.
      calls.unseen.clear()
      // A slow repository costs time once in a turn, and with the next prompt it may answer again.
      calls.stopped.clear()
    }
    if (moments.includes("pre-tool")) await this.noteCheckouts(calls, await engine.awaitedTexts(session), facts)
    const lines = moments.includes("post-tool") && !observeOnly ? await this.compare(calls, facts) : []
    return { lines, missing: [...calls.stopped.values()] }
  }

  forget(session: string): void {
    this.sessions.delete(session)
  }

  private callsOf(session: string): SessionCalls {
    const calls = this.sessions.get(session) ?? { running: new Map(), unseen: new Map(), stopped: new Map() }
    this.sessions.set(session, calls)
    return calls
  }

  private async noteCheckouts(calls: SessionCalls, texts: readonly string[], facts: HookFactOverrides): Promise<void> {
    if (texts.length === 0) return
    const writes = !READING_TOOLS.has(canonicalToolName(facts.tool ?? ""))
    const roots = writes ? findRepositories({ dir: facts.callDir ?? facts.cwd, path: facts.path, command: facts.command }) : []
    const read = await this.withinLimit(calls, roots.filter((root) => !calls.unseen.has(root)), (root, signal) => readCheckout(root, texts, signal))
    for (const checkout of read) calls.unseen.set(checkout.root, checkout)
    calls.running.set(nameCall(facts), [...calls.unseen.values()])
  }

  private async compare(calls: SessionCalls, facts: HookFactOverrides): Promise<readonly string[]> {
    const before = new Map(calls.running.get(nameCall(facts))?.map((checkout) => [checkout.root, checkout]))
    calls.running.delete(nameCall(facts))
    for (const [root, checkout] of before) if (calls.unseen.get(root) === checkout) calls.unseen.delete(root)
    return (await this.withinLimit(calls, [...before.keys()], (root, signal) => readAddedLines(before.get(root)!, signal))).flat()
  }

  /** Reads the repositories at the same time. One in which git does not answer is left out until the next prompt. */
  private async withinLimit<T>(calls: SessionCalls, roots: readonly string[], read: (root: string, signal: AbortSignal) => Promise<T>): Promise<T[]> {
    const signal = AbortSignal.timeout(COMPARISON_LIMIT_MS)
    const results = await Promise.all(
      roots.filter((root) => !calls.stopped.has(root)).map(async (root) => {
        try {
          return [await read(root, signal)]
        } catch (error) {
          const cause = signal.aborted ? `the comparison took longer than ${COMPARISON_LIMIT_MS} ms` : error instanceof Error ? error.message.trim() : String(error)
          calls.stopped.set(root, unknownWrittenText(root, cause))
          return []
        }
      }),
    )
    return results.flat()
  }
}
