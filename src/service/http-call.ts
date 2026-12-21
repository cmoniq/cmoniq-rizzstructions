import type { Logger } from "@cmoniq/cmoniq-logging"
import { endCall, openCallOutcome } from "./call-outcome.js"

/**
 * The call of the service of the machine over HTTP.
 *
 * One line per call: the line names the method and the path of the call and the status of the
 * answer, and the library writes it at the end of the call with the time the call took. A
 * call that the service refused and a call that never arrived are two outcomes of that line.
 */

/** The request of a call of the service. */
export interface ServiceCallInit {
  /** The headers of the request. */
  readonly headers: Record<string, string>
  /** The body of the request, when it has one. */
  readonly body?: string
  /** The signal that stops the call when the time of the caller is up. */
  readonly signal: AbortSignal
}

/**
 * The call of the service, and the body of its answer.
 *
 * Nothing when the service cannot be reached or does not answer with a body: the failure is
 * in the line of the call, and the caller decides what to do without it.
 */
export async function callService(
  logger: Logger,
  method: "GET" | "POST",
  url: string,
  route: string,
  init: ServiceCallInit,
): Promise<unknown | undefined> {
  using outcome = openCallOutcome(logger, method, route)
  try {
    const response = await fetch(url, { ...init, method })
    endCall(
      outcome,
      response.status,
      response.ok
        ? `the service of the machine answered ${route}`
        : `REFUSED: the service of the machine refused ${route} with ${response.status}`,
    )
    if (!response.ok) return undefined
    return await response.json()
  } catch {
    endCall(outcome, null, `ERROR: the service of the machine did not answer ${route}`)
    return undefined
  }
}
