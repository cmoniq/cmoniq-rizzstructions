import type { Logger } from "@cmoniq/cmoniq-logging"
import { withScopedLogger } from "../logging/logger.js"
import { CALL_SUBJECT } from "../logging/events.js"

/**
 * The call of the service of the machine over HTTP.
 *
 * Fast successful calls (`2xx`) are already logged once by the service itself with the caller's
 * `cmon_trace` and `cmon_session` (carried in W3C headers), so the client writes no duplicate
 * `rizzstructions.call.answered` line. Refusals (`4xx`/`5xx`), unreachable/failed calls, and
 * slow responses (`>= SLOW_SERVICE_CALL_MS`) are always logged on the client side with their
 * reason so broken or sluggish hooks remain visible (t-93b8e4, SRQ-CLG-005).
 */

/** Loopback response latency above which a successful client call logs a slow-call warning. */
export const SLOW_SERVICE_CALL_MS = 1000

/** The request of a call of the service. */
export interface ServiceCallInit {
  /** The headers of the request. */
  readonly headers: Record<string, string>
  /** The body of the request, when it has one. */
  readonly body?: string
  /** The signal that stops the call when the time of the caller is up. */
  readonly signal: AbortSignal
  /** Environment used when lazily opening a session archive on failure or slowness. */
  readonly env?: NodeJS.ProcessEnv
  /** Override for the slow-call warning threshold in milliseconds (defaults to `SLOW_SERVICE_CALL_MS`). */
  readonly slowCallMs?: number
  /** When true, suppress client-side failure/slow logging (used when a caller passes `logDir: null`). */
  readonly silent?: boolean
}

function logCallOutcome(
  logger: Logger | undefined,
  env: NodeJS.ProcessEnv | undefined,
  outcome: "refused" | "failed" | "slow",
  level: "WARN" | "ERROR",
  message: string,
  fields: { readonly method: string; readonly path: string; readonly status: number; readonly duration_ms: number },
  err?: unknown,
): void {
  withScopedLogger({ logger, env }, (target) => {
    const event = `rizzstructions.${CALL_SUBJECT}.${outcome}`
    if (level === "ERROR") {
      target.error(message, { event, ...fields, ...(err instanceof Error ? { err } : {}) })
      return
    }
    target.warn(message, { event, ...fields })
  })
}

/**
 * The call of the service, and the body of its answer.
 *
 * Nothing when the service cannot be reached or does not answer with a body: the failure is
 * in the line of the call, and the caller decides what to do without it.
 */
export async function callService(
  logger: Logger | undefined,
  method: "GET" | "POST",
  url: string,
  route: string,
  init: ServiceCallInit,
): Promise<unknown | undefined> {
  const startedAt = Date.now()
  const slowThreshold = init.slowCallMs ?? SLOW_SERVICE_CALL_MS
  try {
    // connection: outside — the service of rizzstructions itself
    const response = await fetch(url, {
      headers: init.headers,
      ...(init.body !== undefined ? { body: init.body } : {}),
      signal: init.signal,
      method,
    })
    const durationMs = Date.now() - startedAt
    if (!response.ok) {
      if (!init.silent) {
        logCallOutcome(
          logger,
          init.env,
          "refused",
          "ERROR",
          `REFUSED: the service of the machine refused ${route} with ${response.status}`,
          { method, path: route, status: response.status, duration_ms: durationMs },
        )
      }
      return undefined
    }
    const parsed: unknown = await response.json()
    const totalMs = Date.now() - startedAt
    if (!init.silent && slowThreshold > 0 && totalMs >= slowThreshold) {
      logCallOutcome(
        logger,
        init.env,
        "slow",
        "WARN",
        `the service of the machine answered ${route} slowly (${totalMs} ms)`,
        { method, path: route, status: response.status, duration_ms: totalMs },
      )
    }
    return parsed
  } catch (error) {
    if (!init.silent) {
      logCallOutcome(
        logger,
        init.env,
        "failed",
        "ERROR",
        `ERROR: the service of the machine did not answer ${route}`,
        { method, path: route, status: 0, duration_ms: Date.now() - startedAt },
        error,
      )
    }
    return undefined
  }
}
