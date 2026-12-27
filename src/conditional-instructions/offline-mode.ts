import type { PromptPriority } from "../core/prompt.js"
import type { ConditionalInstruction, InstructionContext } from "../core/types.js"

/**
 * The slice of contract state published by `request-contract-attorney` that indicates
 * whether the shared board is currently unreachable and served from the offline cache.
 */
export interface OfflineModeSnapshot {
  readonly offline?: boolean
  /** ISO-8601 timestamp when the current board outage began, when reported by rattorney. */
  readonly offlineSince?: string
}

export const OFFLINE_MODE_STATE_NAMESPACE = "contract"

/**
 * Minimum sustained outage duration before injecting offline-mode guidance.
 *
 * Brief outages of a few seconds (e.g. a momentary restart or transient load spike) must not
 * flip an agent into offline-mode habits for the rest of the session.
 */
export const DEFAULT_MIN_OUTAGE_MS = 30_000

/** Command an agent runs to verify whether the shared board answers again. */
export const BOARD_HEALTH_CHECK_COMMAND = "rattorney store health"

/** Per-session tracking of outage onset, whether offline guidance was injected, and recovery delivery. */
interface OfflineSessionState {
  firstSeenAt: number
  sinceIso: string
  instructed: boolean
  recoveredOnTurn?: number
}

/** Resolve the outage start timestamp (ms + ISO string) from snapshot or first observation. */
function resolveOutageStart(
  snapshot: OfflineModeSnapshot,
  existing: OfflineSessionState | undefined,
  nowMs: number,
): { readonly startMs: number; readonly sinceIso: string } {
  const raw = snapshot.offlineSince?.trim()
  if (raw) {
    const parsed = Date.parse(raw)
    if (Number.isFinite(parsed)) return { startMs: parsed, sinceIso: raw }
  }
  if (existing) return { startMs: existing.firstSeenAt, sinceIso: existing.sinceIso }
  return { startMs: nowMs, sinceIso: new Date(nowMs).toISOString() }
}

/**
 * Render the conditional offline-mode guidance when the shared board is in a sustained outage.
 *
 * Returns `undefined` while the board is online so online sessions pay zero tokens and
 * keep their normal online rules untouched.
 */
export function renderOfflineModeInstruction(
  snapshot: OfflineModeSnapshot | undefined,
  sinceOverride?: string,
): string | undefined {
  if (!snapshot?.offline) return undefined
  const since = snapshot.offlineSince?.trim() || sinceOverride?.trim()
  const sinceLabel = since ? `since ${since}` : "time unknown"
  return [
    `Offline mode is active (the shared board has been unreachable ${sinceLabel}; local SQLite handles session contracts and the commit ledger while shared work items queue in the local cache):`,
    `- Check whether the board answers again with \`${BOARD_HEALTH_CHECK_COMMAND}\` before assuming it is still down (do not probe raw ports or diagnose board containers).`,
    `- Land normally with \`rattorney land\` when the git remote is reachable. If the git remote is also unreachable, keep commits safely on the session branch (never advance local \`main\` without pushing); start dependent follow-up work via \`rattorney worktree create <next> --from <current-branch>\`.`,
    `- Do not report the offline board as a blocker or finding, and do not offer A/B options to start services — include a single-line notice only (e.g. \`Offline since ${since ?? "unknown"}: board unreachable; shared work items queued for rattorney sync.\`).`,
  ].join("\n")
}

/**
 * Render the one-shot recovery notice injected on the first prompt after a real outage ends.
 *
 * Explicitly retracting offline mode prevents an agent from staying in offline habits after
 * the shared board answers again.
 */
export function renderOfflineRecoveryInstruction(since?: string): string {
  const windowNote = since ? ` (the outage since ${since} has ended)` : ""
  return [
    `The board answers again${windowNote} — offline mode is over.`,
    `- Resume normal online operation: use the live task/request board and normal \`rattorney land\`.`,
    `- Run \`${BOARD_HEALTH_CHECK_COMMAND}\` if you need to check sync status or queued writes.`,
  ].join("\n")
}

/**
 * Create the conditional instruction that aligns agent behaviour during a real board outage
 * and explicitly announces recovery on the next prompt once the board answers again.
 *
 * Brief outages shorter than `minOutageMs` (default 30 s) inject nothing. Once a real outage
 * triggers the instruction, the first prompt after recovery notifies the agent that the board
 * answers again, after which online prompts pay zero tokens.
 */
export function createOfflineModeInstruction(opts?: {
  owner?: string
  namespace?: string
  priority?: PromptPriority
  /** Minimum sustained outage duration in ms before injecting offline guidance (default 30 000 ms). */
  minOutageMs?: number
}): ConditionalInstruction {
  const owner = opts?.owner ?? "request-contract"
  const namespace = opts?.namespace ?? OFFLINE_MODE_STATE_NAMESPACE
  const minOutageMs = opts?.minOutageMs ?? DEFAULT_MIN_OUTAGE_MS
  const sessions = new Map<string, OfflineSessionState>()

  const modeFor = (
    ctx: InstructionContext,
  ): { readonly kind: "offline"; readonly sinceIso: string } | { readonly kind: "recovered"; readonly sinceIso: string } | undefined => {
    const snapshot = ctx.state<OfflineModeSnapshot>(namespace)
    const existing = sessions.get(ctx.sessionID)

    if (snapshot?.offline) {
      const { startMs, sinceIso } = resolveOutageStart(snapshot, existing, ctx.now)
      const state: OfflineSessionState = existing
        ? { ...existing, firstSeenAt: startMs, sinceIso, recoveredOnTurn: undefined }
        : { firstSeenAt: startMs, sinceIso, instructed: false }
      sessions.set(ctx.sessionID, state)
      if (ctx.now - startMs < minOutageMs) return undefined
      return { kind: "offline", sinceIso }
    }

    if (!existing) return undefined
    if (!existing.instructed) {
      // Brief outage ended before any offline instruction was injected: clear quietly.
      sessions.delete(ctx.sessionID)
      return undefined
    }
    if (existing.recoveredOnTurn !== undefined && existing.recoveredOnTurn < ctx.turn) {
      sessions.delete(ctx.sessionID)
      return undefined
    }
    return { kind: "recovered", sinceIso: existing.sinceIso }
  }

  return {
    id: "offline-mode",
    owner,
    label: "offline mode",
    purpose:
      "Guides the agent during sustained board outages (naming start time and health check) and announces recovery on the next prompt once the board answers again.",
    surface: "contract",
    on: ["prompt", "session.deleted"],
    priority: opts?.priority ?? "high",
    trigger: {
      when: {},
      followUpAction: "Follow the current board connectivity status (offline cache during a real outage, normal online flow once recovered).",
    },
    until: "turn-end",
    when: (ctx) => {
      if (ctx.event === "session.deleted") {
        sessions.delete(ctx.sessionID)
        return false
      }
      return modeFor(ctx) !== undefined
    },
    render: (ctx) => {
      const mode = modeFor(ctx)
      if (!mode) return undefined
      const entry = sessions.get(ctx.sessionID)
      if (mode.kind === "offline") {
        if (entry) entry.instructed = true
        const text = renderOfflineModeInstruction(ctx.state<OfflineModeSnapshot>(namespace), mode.sinceIso)
        if (!text) return undefined
        return {
          forms: {
            full: text,
            brief: `Offline mode active (board down since ${mode.sinceIso}; check with \`${BOARD_HEALTH_CHECK_COMMAND}\`): land via rattorney land if remote is reachable (otherwise keep commits on the session branch) and include a one-line offline notice.`,
            nudge: `Offline mode (down since ${mode.sinceIso}; check: \`${BOARD_HEALTH_CHECK_COMMAND}\`): land via rattorney land when online or keep commits on the session branch, with a one-line notice.`,
          },
          detail: `board unreachable since ${mode.sinceIso}`,
          summary: `Offline mode active since ${mode.sinceIso} (check with ${BOARD_HEALTH_CHECK_COMMAND}).`,
        }
      }
      if (entry) entry.recoveredOnTurn = ctx.turn
      const recovery = renderOfflineRecoveryInstruction(mode.sinceIso)
      return {
        forms: {
          full: recovery,
          brief: `The board answers again (outage since ${mode.sinceIso} ended); resume normal online operation.`,
          nudge: `Board answers again; offline mode is over.`,
        },
        detail: "board answers again",
        summary: "The board answers again; offline mode is over.",
      }
    },
  }
}
