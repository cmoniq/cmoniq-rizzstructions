import { existsSync } from "node:fs"
import { dirname, isAbsolute, join } from "node:path"
import type { ConditionalInstruction, InstructionContext } from "../core/types.js"
import { CONTRACT_STATE_NAMESPACE, type ContractOpeningSnapshot } from "./contract-snapshot.js"

/** The state that names the files a session had changed before the service started again. */
export const FILES_BEFORE_RESTART_NAMESPACE = "files-before-restart"

export interface AccountabilityOptions {
  readonly owner?: string
  readonly namespace?: string
}

interface SessionTracker {
  knownPaths: Set<string>
  pendingNewPaths: string[]
  /** Turn index on which the full post-edit-mirror instruction text was last emitted. */
  lastFullMirrorTurn: number
}

/** The most files one check names, so that its text fits into a message. The next check names the rest. */
const MAX_PATHS_PER_CHECK = 60
const MAX_PATH_LABEL_CHARS = 64
/** The longest row of the brief card: the card of a session with many requests still fits into a message. */
const MAX_BRIEF_ROW_CHARS = 160
/** The longest name of a request in the nudge card, which comes while the context holds the full one. */
const MAX_NUDGE_ROW_CHARS = 80

/**
 * Whether a file belongs to a repository.
 *
 * rattorney names a file of the checkout relative to its root, and every other file as the agent wrote
 * it. A linked worktree holds a file `.git` where a clone holds a folder.
 */
function isFileOfRepository(path: string): boolean {
  if (!isAbsolute(path)) return true
  for (let folder = dirname(path); ; folder = dirname(folder)) {
    if (existsSync(join(folder, ".git"))) return true
    if (folder === dirname(folder)) return false
  }
}

function compactPathLabel(path: string): string {
  if (path.length <= MAX_PATH_LABEL_CHARS) return path
  const parts = path.split("/").filter(Boolean)
  return parts.length > 3 ? `…/${parts.slice(-3).join("/")}` : path.slice(-MAX_PATH_LABEL_CHARS)
}

function shortenRow(row: string, limit: number): string {
  return row.length <= limit ? row : `${row.slice(0, limit - 1)}…`
}

type ActiveRequest = NonNullable<ContractOpeningSnapshot["activeRequests"]>[number]

function formatActiveRequestRow({ phase, meaning, current, expectedResult, higherGoal, ambiguity }: ActiveRequest): string {
  const exp = expectedResult ? ` → expected: ${expectedResult}` : ""
  const goal = higherGoal ? ` (goal: ${higherGoal})` : ""
  const amb = ambiguity ? ` [ambiguity (${ambiguity.verdict}): ${ambiguity.text}]` : ""
  return `- [${phase}] ${current ? "**← current** " : ""}${meaning}${exp}${goal}${amb}`
}

function activeRequestsOf(snap: ContractOpeningSnapshot): readonly ActiveRequest[] {
  const list = snap.activeRequests ?? []
  if (list.length > 0) return list
  // A session that has only a focus publishes a contract without requests.
  return (snap.requests ?? []).filter(({ outcome }) => outcome === "in progress").map((request) => ({ ...request, phase: "working" }))
}

function formatMessageContextLines(snap: ContractOpeningSnapshot): string[] {
  const lines: string[] = []
  const mood = snap.message?.mood?.filter((entry) => entry.target && entry.sentiment) ?? []
  if (mood.length > 0) {
    lines.push(`User mood: ${mood.map((entry) => `${entry.target}: ${entry.sentiment}`).join("; ")}`)
  }
  const disclosure = snap.message?.selfDisclosure?.trim()
  if (disclosure) {
    lines.push(`User context: ${disclosure}`)
  }
  return lines
}

/**
 * The instructions that keep the work of a session in step with its requests. None of them blocks:
 *
 * 1. `accountability-card` shows every active request with each message of the developer.
 * 2. `post-edit-mirror` names each file of a repository once, when the session changes it for the first
 *    time, and asks whether an active request needs the change.
 */
export function createAccountabilityInstructions(opts: AccountabilityOptions = {}): ConditionalInstruction[] {
  const owner = opts.owner ?? "request-contract"
  const namespace = opts.namespace ?? CONTRACT_STATE_NAMESPACE

  const trackers = new Map<string, SessionTracker>()
  const trackerFor = (sessionID: string): SessionTracker => {
    let t = trackers.get(sessionID)
    if (!t) {
      t = { knownPaths: new Set<string>(), pendingNewPaths: [], lastFullMirrorTurn: -1 }
      trackers.set(sessionID, t)
    }
    return t
  }

  const syncPaths = (ctx: InstructionContext, snap: ContractOpeningSnapshot | undefined): SessionTracker => {
    const isFirstLook = !trackers.has(ctx.sessionID)
    const t = trackerFor(ctx.sessionID)
    if (isFirstLook) {
      for (const p of ctx.state<readonly string[]>(FILES_BEFORE_RESTART_NAMESPACE) ?? []) t.knownPaths.add(p)
    }
    for (const p of snap?.paths ?? []) {
      if (!t.knownPaths.has(p)) {
        t.knownPaths.add(p)
        if (isFileOfRepository(p)) t.pendingNewPaths.push(p)
      }
    }
    return t
  }

  return [
    // Silent: forgets deleted sessions and resets turn-level mirror compaction after compaction.
    {
      id: "accountability-tracker",
      owner,
      label: "accountability tracker",
      surface: "silent",
      on: ["session.deleted", "compaction"],
      when: (ctx) => {
        if (ctx.event === "compaction") {
          const t = trackers.get(ctx.sessionID)
          if (t) t.lastFullMirrorTurn = -1
        } else {
          trackers.delete(ctx.sessionID)
        }
        return false
      },
      render: () => undefined,
    },

    {
      id: "accountability-card",
      owner,
      label: "active requests card",
      purpose: "Keeps all currently active requests and their expected results in front of the agent.",
      surface: "contract",
      // The card speaks after a compaction too: the summary of the IDE drops the requests that
      // were in flight, and the session continues with them (SRQ-RIZ-067).
      on: ["prompt", "compaction"],
      priority: "high",
      trigger: {
        when: {},
        followUpAction: "Keep the request card and the validation in step with the work of the session.",
      },
      until: "turn-end",
      // The requests of earlier messages stay active while the newest message waits for its reading.
      when: (ctx) => {
        const snap = ctx.state<ContractOpeningSnapshot>(namespace)
        return snap !== undefined && activeRequestsOf(snap).length > 0
      },
      render: (ctx) => {
        const snap = ctx.state<ContractOpeningSnapshot>(namespace)!
        const requests = activeRequestsOf(snap)
        const rows = requests.map(formatActiveRequestRow)
        const contextLines = formatMessageContextLines(snap)
        const full = [
          "Active requests in this session:",
          ...rows,
          ...contextLines,
          'Before writing your final reply, call "validate_request" with observed evidence; the answer to the last one names what the reply has to contain.',
        ].join("\n")
        const contextBrief = contextLines.length > 0 ? ` ${contextLines.join(" | ")}.` : ""
        return {
          forms: {
            full,
            brief: `Active requests (${rows.length}): ${rows.map((row) => shortenRow(row, MAX_BRIEF_ROW_CHARS)).join(" | ")}.${contextBrief} Validate with observed evidence before replying.`,
            nudge: `Active requests (${rows.length}): ${requests.map(({ meaning, current }) => (current ? "← current " : "") + shortenRow(meaning, MAX_NUDGE_ROW_CHARS)).join(" | ")}. Call "validate_request" before replying.`,
          },
          summary: `Active requests card (${rows.length} active).`,
        }
      },
    },

    {
      id: "post-edit-mirror",
      owner,
      label: "post-edit accountability mirror",
      purpose: "Asks once for each new file of a repository whether an active request needs the change.",
      surface: "contract",
      on: ["tool.after", "prompt"],
      priority: "high",
      trigger: {
        when: {},
        followUpAction: "Reconcile the newly modified files with the active requests before you continue.",
      },
      until: "step-end",
      when: (ctx) => {
        const snap = ctx.state<ContractOpeningSnapshot>(namespace)
        const t = syncPaths(ctx, snap)
        if (snap && (snap.isChatOnly || activeRequestsOf(snap).length > 0)) return t.pendingNewPaths.length > 0
        // Nothing can be asked about these files now, and a later request is not the reason for them.
        t.pendingNewPaths.length = 0
        return false
      },
      render: (ctx) => {
        const t = trackerFor(ctx.sessionID)
        const paths = t.pendingNewPaths.splice(0, MAX_PATHS_PER_CHECK)
        const isRepeatInTurn = t.lastFullMirrorTurn === ctx.turn
        if (!isRepeatInTurn) t.lastFullMirrorTurn = ctx.turn
        const question = isRepeatInTurn
          ? "Needed by an active request?"
          : "Does an active request need this change? If none does, undo it and state the consideration in the reply instead."
        const check = `newly modified file(s): ${paths.map(compactPathLabel).join(", ")}. ${question}`
        const compactCheck = `Post-edit check — ${check}`
        return {
          forms: {
            full: isRepeatInTurn ? compactCheck : `Accountability check — ${check}`,
            brief: compactCheck,
            nudge: compactCheck,
          },
          ...(isRepeatInTurn ? { compact: true } : {}),
          summary: `Post-edit check (${paths.length} new file(s)).`,
        }
      },
    },
  ]
}
