import type { OutcomeLine } from "@cmoniq/cmoniq-logging"
import { REQUEST_SUBJECT } from "../logging/events.js"
import { getLogger } from "../logging/logger.js"

/**
 * The outcome line of a request of the service.
 *
 * One line per request that the service answers: the line names the method and the route of
 * the request and the status of the answer, and the library writes it at the end of the
 * request with the time the request took. A refusal is that line — the verdict of the
 * refusal and the fields of the line live in one place, so a way out cannot lose a field.
 */

/** The fields of the outcome line of a request of the service. */
const REQUEST_FIELDS = ["method", "route", "status"] as const

/** The outcome line of a request of the service. */
export type RequestOutcome = OutcomeLine<(typeof REQUEST_FIELDS)[number]>

/**
 * Opens the outcome line of a request of the service.
 *
 * The status of the answer is not known yet: it is `null` until the request ends.
 */
export function openRequestOutcome(method: string, route: string): RequestOutcome {
  const line = getLogger().outcomeLine(REQUEST_SUBJECT, REQUEST_FIELDS)
  line.set({ method, route, status: null })
  return line
}
