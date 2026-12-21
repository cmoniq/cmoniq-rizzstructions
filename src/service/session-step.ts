import type { RizzstructionsEngine } from "../core/engine.js"

/**
 * The step a session is in.
 *
 * The step counts the steps of the session, not the events: it is the number the history of
 * the session carries, so that a reader of the log and a reader of the history speak of the
 * same step.
 */
export function stepOf(engine: RizzstructionsEngine, key: string): number {
  const snapshot = engine.exportSessions().find((entry) => entry.sessionID === key)
  return snapshot?.steps ?? 0
}
