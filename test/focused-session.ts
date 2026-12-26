import assert from "node:assert/strict"
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createClaudeCodeAdapter, runHook } from "@cmoniq/cmoniq-ide-adapter"
import {
  createRizzstructionsTool,
  startRizzstructionsService,
  type RizzstructionsService,
  type ServiceEventAnswer,
  type ServiceMoment,
  type TargetRegistry,
  type TargetSessionSnapshot,
} from "../src/index.js"
import { machine, pushEntry, writeDeck, writeRegistry } from "./rizzplays-test-machine.js"

/**
 * A session for the tests of the focus: what the work and the focus of the session are, and what
 * the service of the machine delivers for them.
 */

/** The three forms of a rizz of the tests. */
export function forms(name: string): { full: string; brief: string; nudge: string } {
  return { full: `${name} in full.`, brief: `${name} brief.`, nudge: `${name} nudge.` }
}

/** The rules of a scope: the file that holds the full form, and the two shorter forms. */
export function rulesOf(folder: string): { rules: string; rulesBrief: string; rulesNudge: string } {
  return { rules: `${folder}/AGENTS.md`, rulesBrief: `${folder} brief.`, rulesNudge: `${folder} nudge.` }
}

/** The playbook of a session: the registry and the folders that hold its texts. */
export interface TestPlaybook {
  readonly registry: TargetRegistry
  /** The folders that hold the rules of a scope. */
  readonly ruleFolders: readonly string[]
  /** Where the body of every skill lies in the playbook. */
  readonly skillFolders: Readonly<Record<string, string>>
  /** The bodies of the skills that need more than a line. */
  readonly bodies?: Readonly<Record<string, string>>
  /** Whether rattorney is on the machine: the instructions of the request contract speak only with it. */
  readonly hasRattorney?: boolean
}

/** An open request, as the agent read it. */
export interface OpenRequest {
  /** What the agent will do. */
  readonly meaning: string
  readonly expectedResult?: string
  readonly phase?: string
}

/** What rattorney publishes for a session, as far as a test needs it. */
export interface PublishedContract {
  readonly focus?: { readonly abilities: readonly string[] }
  readonly activeRequests?: readonly OpenRequest[]
  /** The state of the newest message of the session. */
  readonly phase?: string
  readonly isChatOnly?: boolean
  readonly requests?: readonly unknown[]
  readonly settled?: readonly unknown[]
  /** The files that the session changed. */
  readonly paths?: readonly string[]
}

/** A session of a service of its own, on a machine and a playbook of its own. */
export class FocusedSession {
  /** What the contract of the session says: its focus and its open requests. */
  private contract: PublishedContract = {}

  private constructor(
    private service: RizzstructionsService,
    private readonly root: string,
    private readonly env: NodeJS.ProcessEnv,
    private readonly startService: () => Promise<RizzstructionsService>,
  ) {}

  static async start(texts: TestPlaybook, selected?: TargetSessionSnapshot): Promise<FocusedSession> {
    const { env, dir } = machine()
    const playbook = join(dir, "playbook")
    const write = (path: string, content: string): void => {
      mkdirSync(dirname(join(playbook, path)), { recursive: true })
      writeFileSync(join(playbook, path), content)
    }
    write("targets.json", JSON.stringify(texts.registry))
    for (const folder of texts.ruleFolders) write(`${folder}/AGENTS.md`, `The rules of ${folder}.`)
    for (const [id, folder] of Object.entries(texts.skillFolders)) {
      write(`${folder}/skills/${id}/SKILL.md`, `---\nname: ${id}\ndescription: ${id}\n---\n${texts.bodies?.[id] ?? `The body of ${id}`}`)
    }
    // The governed tool brings the skill `use-demo`, which waits for the word "demo" in a prompt.
    writeDeck(join(dir, "decks", "demo"), "demo")
    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      ...(texts.hasRattorney ? { rattorney: { package: "@cmoniq/cmoniq-rattorney" } } : {}),
      demo: { rizzdeck: join(dir, "decks", "demo"), governedBy: "rizzstructions", pushFunction: pushEntry(dir, "demo") },
    })
    const startService = () =>
      startRizzstructionsService({
        configDir: playbook,
        port: 0,
        announce: false,
        env,
        memoryDir: join(dir, "session-memory"),
        contractFile: join(dir, "contracts.json"),
      })
    const session = new FocusedSession(await startService(), dir, env, startService)
    if (selected) await session.select(selected)
    return session
  }

  private async post(route: string, body: Record<string, unknown>): Promise<unknown> {
    const response = await fetch(`${this.service.url}${route}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ program: "claude-code", session: "ses-focus", ...body }),
    })
    assert.equal(response.status, 200)
    return response.json()
  }

  /** The scopes the work of the session selected. */
  async select(selected: TargetSessionSnapshot): Promise<void> {
    await this.post("/state", { namespace: "target", value: selected })
  }

  /** The program tells the service about a call before it runs: the call uses the billing service. */
  async useBilling(): Promise<void> {
    await this.post("/identify", { workText: "", tool: "bash", command: "billctl list" })
  }

  /** The focus reaches the service with the contract, the way rattorney publishes it. */
  async focusOn(...abilities: string[]): Promise<void> {
    await this.publishContract({ focus: { abilities } })
  }

  /** The agent recorded its reading of the message: these requests are open now. */
  async readRequests(...activeRequests: OpenRequest[]): Promise<void> {
    await this.publishContract({ activeRequests })
  }

  /** rattorney publishes the contract again: what the change does not name stays as it was. */
  async publishContract(change: PublishedContract): Promise<void> {
    this.contract = { ...this.contract, ...change }
    await this.post("/state", { namespace: "contract", value: this.contract })
  }

  /** The service starts again: it keeps only what it wrote down. */
  async restart(whileDown: () => Promise<unknown> | void = () => {}): Promise<void> {
    await this.service.close()
    await whileDown()
    this.service = await this.startService()
  }

  /** Change a text of the playbook. */
  rewrite(path: string, content: string): void {
    writeFileSync(join(this.root, "playbook", path), content)
  }

  /** What the hook of Claude Code adds to the session when the host reports an event. */
  async hookMessage(event: string, payload: Record<string, unknown>): Promise<string> {
    const env = {
      ...this.env,
      RIZZSTRUCTIONS_STATE_DIR: join(this.root, "state"),
      RIZZSTRUCTIONS_SERVICE_URL: this.service.url,
      // The hook asks the service of the test, no daemon is started behind it.
      RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
    }
    const { stdout } = await runHook({
      adapter: createClaudeCodeAdapter(),
      tools: [createRizzstructionsTool({ configDir: join(this.root, "playbook"), env })],
      payload: { hook_event_name: event, session_id: "ses-focus", ...payload },
    })
    // Before a compaction the host reads the plain text; at every other event it reads an object.
    if (!stdout.trim().startsWith("{")) return stdout
    const output = JSON.parse(stdout) as { hookSpecificOutput?: { additionalContext?: string } }
    return output.hookSpecificOutput?.additionalContext ?? ""
  }

  async at(moment: ServiceMoment, overrides: Record<string, unknown>): Promise<ServiceEventAnswer> {
    return (await this.post("/event", { moments: [moment], overrides })) as ServiceEventAnswer
  }

  /** The program tells the service about a moment at which it cannot say anything to the agent. */
  async report(moment: ServiceMoment): Promise<void> {
    await this.post("/event", { moments: [moment], observeOnly: true })
  }

  /** A tool call that matches no scope and no trigger of the playbook. */
  async unmatchedCall(): Promise<ServiceEventAnswer> {
    return this.at("post-tool", { tool: "bash", command: "ls", output: "ok" })
  }

  async close(): Promise<void> {
    await this.service.close()
    rmSync(this.root, { recursive: true, force: true })
  }
}

/** The rizzes of the playbook and of the governed tool that an answer delivers in full, sorted. */
export function broughtIn(answer: ServiceEventAnswer): string[] {
  return answer.deliveries
    .filter((delivery) => delivery.form === "full")
    .map((delivery) => delivery.id.replace(/^(skill:.+):full$/, "$1"))
    .filter((id) => /^(rule|skill|reminder|domain):|:skill:/.test(id))
    .sort()
}

/** The rizzes an answer takes out of the session, sorted. */
export function takenOut(answer: ServiceEventAnswer): string[] {
  return answer.withdrawals.map(({ id, owner }) => (owner === "skills" ? `skill:${id}` : id)).sort()
}

/** Run a test on a session of its own. */
export async function runSession(
  texts: TestPlaybook,
  selected: TargetSessionSnapshot | undefined,
  run: (session: FocusedSession) => Promise<void>,
): Promise<void> {
  const session = await FocusedSession.start(texts, selected)
  try {
    await run(session)
  } finally {
    await session.close()
  }
}
