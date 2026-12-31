/**
 * The sessions of the engine.
 *
 * The engine holds one runtime per session: the counters of the session, the state the prompts
 * publish into it, and the ledger of every prompt that spoke in it. A published build hands its
 * sessions over to the next one through a snapshot, so a restart keeps the counters and the
 * ledgers of the sessions that were open.
 */

import { freshLedger, type RuleSessionLedger, type SessionRuntime } from "./ledger.js"

/** The live counters and ledgers of one session, as a published build hands them over. */
export interface SessionRuntimeSnapshot {
  readonly sessionID: string
  readonly createdAt: number
  readonly turn: number
  readonly toolCalls: number
  readonly steps: number
  readonly pendingCompaction?: boolean
  readonly state: ReadonlyArray<readonly [string, unknown]>
  readonly notes: ReadonlyArray<readonly [string, readonly string[]]>
  readonly rules: ReadonlyArray<readonly [string, RuleSessionLedger]>
}

/**
 * The store of the sessions.
 *
 * It owns the runtime of every session and the ledger of every prompt in it; the engine asks it
 * for the runtime of a session and keeps the rest of the evaluation for itself.
 */
export class SessionStore {
  private readonly sessions = new Map<string, SessionRuntime>()

  constructor(private readonly nowFn: () => number) {}

  /** The runtime of the session, created on the first use. */
  runtime(sessionID: string): SessionRuntime {
    let rt = this.sessions.get(sessionID)
    if (!rt) {
      rt = { createdAt: this.nowFn(), turn: 0, toolCalls: 0, steps: 0, state: new Map(), notes: new Map(), rules: new Map() }
      this.sessions.set(sessionID, rt)
    }
    return rt
  }

  /** The ledger of the prompt in the session, created on the first use. */
  ledger(rt: SessionRuntime, ruleId: string): RuleSessionLedger {
    let entry = rt.rules.get(ruleId)
    if (!entry) {
      entry = freshLedger()
      rt.rules.set(ruleId, entry)
    }
    return entry
  }

  /** Publish namespaced state for a session (visible to every prompt via `ctx.state(namespace)`). */
  setState(sessionID: string, namespace: string, value: unknown): void {
    this.runtime(sessionID).state.set(namespace, value)
  }

  getState<T = unknown>(sessionID: string, namespace: string): T | undefined {
    return this.sessions.get(sessionID)?.state.get(namespace) as T | undefined
  }

  deleteState(sessionID: string, namespace: string): void {
    this.runtime(sessionID).state.delete(namespace)
  }

  /** Increment the user-turn counter (called on non-harness user prompts). */
  noteUserPrompt(sessionID: string): number {
    const rt = this.runtime(sessionID)
    rt.turn += 1
    return rt.turn
  }

  /** Increment the tool-call counter (called on tool completion). */
  noteToolCall(sessionID: string): number {
    const rt = this.runtime(sessionID)
    rt.toolCalls += 1
    return rt.toolCalls
  }

  /** The turn the session is in — the number of user prompts it has heard. */
  turnOf(sessionID: string): number {
    return this.runtime(sessionID).turn
  }

  clearSession(sessionID: string): void {
    this.sessions.delete(sessionID)
  }

  /** The snapshots of every live session, so a new published build can inherit them. */
  exportSessions(): SessionRuntimeSnapshot[] {
    const out: SessionRuntimeSnapshot[] = []
    for (const [sessionID, rt] of this.sessions) {
      out.push({
        sessionID,
        createdAt: rt.createdAt,
        turn: rt.turn,
        toolCalls: rt.toolCalls,
        steps: rt.steps,
        ...(rt.pendingCompaction ? { pendingCompaction: true } : {}),
        state: [...rt.state.entries()],
        notes: [...rt.notes.entries()].map(([name, list]) => [name, [...list]]),
        rules: [...rt.rules.entries()].map(([id, led]) => [id, { ...led }]),
      })
    }
    return out
  }

  /** Restore session counters and ledgers exported from a previous engine instance. */
  importSessions(snapshots: readonly SessionRuntimeSnapshot[]): void {
    for (const snap of snapshots) {
      this.sessions.set(snap.sessionID, {
        createdAt: snap.createdAt,
        turn: snap.turn,
        toolCalls: snap.toolCalls,
        steps: snap.steps,
        ...(snap.pendingCompaction ? { pendingCompaction: true } : {}),
        state: new Map(snap.state),
        notes: new Map(snap.notes.map(([name, list]) => [name, [...list]])),
        // An older build may have written the snapshot: a field it did not know starts fresh.
        rules: new Map(snap.rules.map(([id, led]) => [id, { ...freshLedger(), ...led }])),
      })
    }
  }
}
