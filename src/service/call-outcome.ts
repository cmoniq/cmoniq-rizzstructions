import type { Logger, OutcomeLine } from "@cmoniq/cmoniq-logging"
import { CALL_SUBJECT } from "../logging/events.js"

/**
 * The outcome line of a call of the service.
 *
 * One line per call that the client makes: the line names the method and the path of the
 * call and the status of the answer, and the library writes it at the end of the call with
 * the time the call took. A call that the service refused and a call that never arrived are
 * two outcomes of the same line.
 */

/** The fields of the outcome line of a call of the service. */
const CALL_FIELDS = ["method", "path", "status"] as const

/** The outcome line of a call of the service. */
export type CallOutcome = OutcomeLine<(typeof CALL_FIELDS)[number]>

/**
 * Opens the outcome line of a call of the service.
 *
 * The status of the answer is not known yet: it is `null` until the call ends.
 */
export function openCallOutcome(logger: Logger, method: string, path: string): CallOutcome {
  const line = logger.outcomeLine(CALL_SUBJECT, CALL_FIELDS)
  line.set({ method, path, status: null })
  return line
}

/**
 * Ends the outcome line of a call: answered, refused or failed.
 *
 * A call that never arrived has no status: the status of the line is 0, and the line ends
 * as `failed`.
 */
export function endCall(outcome: CallOutcome, status: number | null, message: string): void {
  outcome.set({ status: status ?? 0 })
  if (status === null) {
    outcome.end("failed", { level: "ERROR", message })
    return
  }
  if (status >= 200 && status < 300) {
    outcome.end("answered", { message })
    return
  }
  outcome.end("refused", { level: "ERROR", message })
}
