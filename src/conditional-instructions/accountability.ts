import type { ConditionalInstruction, InstructionContext } from "../core/types.js"
import { CONTRACT_STATE_NAMESPACE, type ContractOpeningSnapshot } from "./response-opening.js"

/** The state that names the files a session had changed before the service started again. */
export const FILES_BEFORE_RESTART_NAMESPACE = "files-before-restart"

/** How many tool calls pass between two checkpoints when the playbook names no number. */
const DEFAULT_HEARTBEAT_INTERVAL = 12

export interface AccountabilityOptions {
  readonly owner?: string
  readonly namespace?: string
  /** Tool-call interval between Drift Heartbeat checkpoints (default: 12). */
  readonly heartbeatInterval?: number | undefined
}

interface SessionTracker {
  knownPaths: Set<string>
  pendingNewPaths: string[]
  recentActions: string[]
  toolsSinceHeartbeat: number
  heartbeatDue: boolean
  lastMirrorTurn: number
}

const MAX_FULL_PATHS = 6
const MAX_BRIEF_PATHS = 3
const MAX_PATH_LABEL_CHARS = 64
/** The longest row of the brief card: the card of a session with many requests still fits into a message. */
const MAX_BRIEF_ROW_CHARS = 160

function compactPathLabel(path: string): string {
  if (path.length <= MAX_PATH_LABEL_CHARS) return path
  const parts = path.split("/").filter(Boolean)
  return parts.length > 3 ? `…/${parts.slice(-3).join("/")}` : path.slice(-MAX_PATH_LABEL_CHARS)
}

function formatPathSummary(paths: readonly string[] | undefined, limit: number): string {
  if (!paths || paths.length === 0) return "none"
  const shown = paths.slice(0, limit).map(compactPathLabel)
  const extra = paths.length - shown.length
  return extra > 0 ? `${shown.join(", ")} (+${extra} more)` : shown.join(", ")
}

/** A row of the card, cut to the length of the brief card. */
function shortenRow(row: string): string {
  return row.length <= MAX_BRIEF_ROW_CHARS ? row : `${row.slice(0, MAX_BRIEF_ROW_CHARS - 1)}…`
}

function summarizeToolAction(payload: Record<string, unknown>): string {
  const tool = typeof payload.tool === "string" ? payload.tool : "tool"
  const input = (payload.input ?? {}) as Record<string, unknown>
  const target =
    typeof input.filePath === "string"
      ? input.filePath
      : typeof input.path === "string"
        ? input.path
        : typeof payload.path === "string"
          ? payload.path
          : typeof input.command === "string"
            ? input.command.slice(0, 60)
            : typeof payload.command === "string"
              ? payload.command.slice(0, 60)
              : ""
  return target ? `${tool}(${target})` : tool
}

function formatActiveRequestRow(
  phase: string,
  meaning: string,
  expectedResult?: string,
  higherGoal?: string,
  ambiguity?: { readonly text: string; readonly verdict: "blocking" | "unimportant" },
): string {
  const exp = expectedResult ? ` → expected: ${expectedResult}` : ""
  const goal = higherGoal ? ` (goal: ${higherGoal})` : ""
  const amb = ambiguity ? ` [ambiguity (${ambiguity.verdict}): ${ambiguity.text}]` : ""
  return `- [${phase}] ${meaning}${exp}${goal}${amb}`
}

function formatActiveRequestList(snap: ContractOpeningSnapshot): string[] {
  const list = snap.activeRequests ?? []
  if (list.length > 0) {
    return list.map((r) => formatActiveRequestRow(r.phase, r.meaning, r.expectedResult, r.higherGoal, r.ambiguity))
  }
  // A session that has only a focus publishes a contract without requests.
  return (snap.requests ?? [])
    .filter((r) => r.outcome === "in progress")
    .map((r) => formatActiveRequestRow("working", r.meaning, r.expectedResult, r.higherGoal, r.ambiguity))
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
 * Dynamic Accountability Loop conditional instructions (zero hard blocks, ephemeral high-priority `context` ones):
 *
 * 1. `accountability-card`: Multi-request Live Contract Card listing ALL currently active
 *    requests in the session + files changed so far.
 * 2. `post-edit-mirror`: Fires ONCE immediately after any new file is modified, holding the
 *    touched file(s) up against the active request(s) to catch accidental edits during diagnosis.
 * 3. `drift-heartbeat`: Every N tool calls while working (default 12), injects a compact
 *    checkpoint comparing recent tool actions against the active request(s).
 */
export function createAccountabilityInstructions(opts: AccountabilityOptions = {}): ConditionalInstruction[] {
  const owner = opts.owner ?? "request-contract"
  const namespace = opts.namespace ?? CONTRACT_STATE_NAMESPACE
  const interval = Math.max(1, opts.heartbeatInterval ?? DEFAULT_HEARTBEAT_INTERVAL)

  const trackers = new Map<string, SessionTracker>()
  const trackerFor = (sessionID: string): SessionTracker => {
    let t = trackers.get(sessionID)
    if (!t) {
      t = {
        knownPaths: new Set<string>(),
        pendingNewPaths: [],
        recentActions: [],
        toolsSinceHeartbeat: 0,
        heartbeatDue: false,
        lastMirrorTurn: -1,
      }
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
        t.pendingNewPaths.push(p)
      }
    }
    return t
  }

  return [
    // Internal silent tracker on tool.after + session.deleted (critical priority ensures it runs before mirror/heartbeat).
    {
      id: "accountability-tracker",
      owner,
      label: "accountability tracker",
      surface: "silent",
      on: ["tool.after", "session.deleted"],
      priority: "critical",
      when: (ctx) => {
        if (ctx.event === "session.deleted") {
          trackers.delete(ctx.sessionID)
          return false
        }
        const snap = ctx.state<ContractOpeningSnapshot>(namespace)
        const t = syncPaths(ctx, snap)
        if (snap && (snap.phase === "working" || snap.phase === "unvalidated")) {
          const action = summarizeToolAction(ctx.payload)
          t.recentActions.push(action)
          if (t.recentActions.length > 6) t.recentActions.shift()
          t.toolsSinceHeartbeat += 1
          if (t.toolsSinceHeartbeat >= interval) {
            t.heartbeatDue = true
            t.toolsSinceHeartbeat = 0
          }
        }
        return false
      },
      render: () => undefined,
    },

    // A. Multi-Request Live Contract Card (all active requests + files touched so far).
    {
      id: "accountability-card",
      owner,
      label: "active requests card",
      purpose: "Keeps all currently active requests, expected results, and touched files in front of the agent.",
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
      when: (ctx) => {
        const snap = ctx.state<ContractOpeningSnapshot>(namespace)
        if (!snap || formatActiveRequestList(snap).length === 0) return false
        // A compaction drops every open request, whatever the newest message of the session waits for.
        if (ctx.event === "compaction") return true
        return snap.phase === "working" || snap.phase === "unvalidated"
      },
      render: (ctx) => {
        const snap = ctx.state<ContractOpeningSnapshot>(namespace)!
        const rows = formatActiveRequestList(snap)
        const contextLines = formatMessageContextLines(snap)
        const filesFull = formatPathSummary(snap.paths, MAX_FULL_PATHS)
        const filesBrief =
          snap.paths && snap.paths.length > MAX_BRIEF_PATHS
            ? `${snap.paths.length} files`
            : formatPathSummary(snap.paths, MAX_BRIEF_PATHS)
        const full = [
          "Active requests in this session:",
          ...rows,
          ...contextLines,
          `Files changed so far: ${filesFull}`,
          'Before writing your final reply, call "validate_request" with observed evidence so the response-opening protocol activates.',
        ].join("\n")
        const contextBrief = contextLines.length > 0 ? ` ${contextLines.join(" | ")}.` : ""
        return {
          forms: {
            full,
            brief: `Active requests (${rows.length}): ${rows.map(shortenRow).join(" | ")}.${contextBrief} Files changed: ${filesBrief}. Validate with observed evidence before replying.`,
            nudge: `Active requests (${rows.length}); call "validate_request" before replying.`,
          },
          summary: `Active requests card (${rows.length} active).`,
        }
      },
    },

    // B. Post-Edit Sanity Mirror (fires once right after any new file is modified, mid-turn or on next speakable prompt).
    {
      id: "post-edit-mirror",
      owner,
      label: "post-edit accountability mirror",
      purpose: "Sanity-checks newly modified files against active requests without hard-blocking writes.",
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
        return t.pendingNewPaths.length > 0 && Boolean(snap)
      },
      render: (ctx) => {
        const snap = ctx.state<ContractOpeningSnapshot>(namespace)
        const t = trackerFor(ctx.sessionID)
        const newlyTouched = t.pendingNewPaths.splice(0, t.pendingNewPaths.length)
        if (newlyTouched.length === 0) return undefined
        const scopeDesc = snap?.isChatOnly
          ? "read-only / chat message (no task raised)"
          : formatActiveRequestList(snap!).join(" | ") || "current request"
        const summaryFull = formatPathSummary(newlyTouched, MAX_FULL_PATHS)
        const summaryBrief = formatPathSummary(newlyTouched, MAX_BRIEF_PATHS)
        const repeatedInTurn = t.lastMirrorTurn === ctx.turn
        t.lastMirrorTurn = ctx.turn
        const compactCheck = `Post-edit check — newly modified file(s): ${summaryBrief}. Confirm each matches the active request(s) above; undo if unrequested.`
        const full = repeatedInTurn
          ? compactCheck
          : [
              `Accountability check — newly modified file(s): ${summaryFull}.`,
              `Compare directly against: ${scopeDesc}.`,
              `If this edit was not requested (for example, fixing a bug when only a diagnosis was asked), stop editing, undo if needed, and report only what was asked.`,
            ].join("\n")
        return {
          forms: {
            full,
            brief: repeatedInTurn
              ? compactCheck
              : `Post-edit check for ${summaryBrief}: verify each edit matches ${scopeDesc}; undo unrequested changes.`,
            nudge: `Check ${newlyTouched.length} newly modified file(s) against active requests.`,
          },
          summary: `Post-edit check (${summaryBrief}).`,
        }
      },
    },

    // C. Drift Heartbeat (every N tool calls while working, mid-turn or on next speakable prompt).
    {
      id: "drift-heartbeat",
      owner,
      label: "drift accountability heartbeat",
      purpose: "Periodic progress-vs-request checkpoint to pull long tool chains back on track.",
      surface: "contract",
      on: ["tool.after", "prompt"],
      priority: "normal",
      trigger: {
        when: {},
        followUpAction: "Check the drift between the request and the work before you continue.",
      },
      until: "step-end",
      when: (ctx) => {
        const snap = ctx.state<ContractOpeningSnapshot>(namespace)
        if (!snap || (snap.phase !== "working" && snap.phase !== "unvalidated")) return false
        const t = trackerFor(ctx.sessionID)
        return t.heartbeatDue && formatActiveRequestList(snap).length > 0
      },
      render: (ctx) => {
        const t = trackerFor(ctx.sessionID)
        t.heartbeatDue = false
        const recent = t.recentActions.slice(-3).join(", ") || "none"
        const full = `Accountability checkpoint (${interval} tool calls): recent actions (${recent}). Verify you are still directly converging on the active request(s) and expected result(s) above — not drifting into unrequested work.`
        return {
          forms: {
            full,
            brief: `Checkpoint (${interval} calls, recent: ${recent}): confirm actions stay within active requests.`,
            nudge: `Checkpoint (${interval} calls): stay aligned with active requests.`,
          },
          summary: `Drift checkpoint (${interval} tool calls).`,
        }
      },
    },
  ]
}
