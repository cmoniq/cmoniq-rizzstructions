import { currentContext, type OutcomeLine } from "@cmoniq/cmoniq-logging"
import { ASK_SUBJECT } from "../logging/events.js"
import { optionalLogger, withScopedLogger } from "../logging/logger.js"

/** The fields of the outcome line of an ask of the service. */
export const ASK_FIELDS = ["session", "moments", "state", "deliveries", "tokens", "missing"] as const

export type AskOutcomeLine = OutcomeLine<(typeof ASK_FIELDS)[number]>

/** Input describing one completed hook ask of the rizzstructions service. */
export interface HookAskLogInput {
  readonly call: AskOutcomeLine | undefined
  readonly silentLogs: boolean
  readonly env: NodeJS.ProcessEnv
  readonly sessionId: string
  readonly moments: readonly string[]
  readonly reachable: boolean
  readonly waitMs: number
  readonly slowThreshold: number
  readonly deliveries: number
  readonly tokens: number
  readonly missingReasons: readonly string[]
}

/**
 * Records the client-side outcome of one hook ask:
 * - Explicit `logDir` (`call` defined): always writes `rizzstructions.ask.{answered|fallback}`.
 * - Real hook run without explicit `logDir`: stays silent on fast healthy runs (the service
 *   already logged the single event outcome line with `cmon_session`), and writes a WARN entry
 *   to the shared session archive on fallback, slowness, or missing instructions.
 */
export function recordHookAskOutcome(input: HookAskLogInput): void {
  const fields = {
    session: input.sessionId,
    moments: input.moments.join(","),
    state: input.reachable ? "reachable" : "unreachable",
    deliveries: input.deliveries,
    tokens: input.tokens,
    missing: input.missingReasons.join(","),
  }
  if (input.call) {
    input.call.set(fields)
    if (input.reachable) input.call.end("answered")
    else input.call.end("fallback", { level: "WARN", message: `the service did not answer the session ${input.sessionId}` })
    return
  }
  const slowAsk = input.reachable && input.slowThreshold > 0 && input.waitMs >= input.slowThreshold
  const noteworthy = !input.reachable || slowAsk || input.missingReasons.length > 0
  if (input.silentLogs || !noteworthy) return
  if (!currentContext().cmon_session && !optionalLogger()) return

  withScopedLogger({ env: input.env }, (logger) => {
    const outcome = !input.reachable ? "fallback" : slowAsk ? "slow" : "answered"
    const message = !input.reachable
      ? `the service did not answer the session ${input.sessionId}`
      : slowAsk
        ? `the service answered the session ${input.sessionId} slowly (${input.waitMs} ms)`
        : `ask answered with missing instructions (${input.missingReasons.join(",")})`
    logger.warn(message, {
      event: `rizzstructions.${ASK_SUBJECT}.${outcome}`,
      ...fields,
      duration_ms: input.waitMs,
    })
  })
}
