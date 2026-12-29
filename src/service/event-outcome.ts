import type { FocusState } from "../core/focus.js"
import { estimateTokens } from "../core/prompt.js"
import type { RizzstructionsEngine } from "../core/engine.js"
import type { TargetIdentificationResult } from "../targets/types.js"
import { EVENT_SUBJECT } from "../logging/events.js"
import { getLogger } from "../logging/logger.js"
import type { RegistryDeliveryGroup } from "./registry-deliveries.js"
import type { ServiceDelivery, ServiceEventRequest } from "./protocol.js"
import { stepOf } from "./session-step.js"

/**
 * The outcome line of a session event (SRQ-RIZ-064).
 *
 * One line per moment that the service handled: the line names the program and the session
 * the moment belongs to, the step of the session, the moment itself, what the identification
 * of the work was, and what the moment delivered. The library measures the time from the
 * opening of the line to its end and writes it as `duration_ms`.
 */

/** The fields of the outcome line of a session event. */
export const EVENT_FIELDS = [
  "program",
  "session",
  "step",
  "moment",
  "seq",
  "identified_by",
  "deliveries",
  "tokens",
] as const

/** The HTTP request fields carried on the single event outcome line when served over HTTP. */
const HTTP_REQUEST_FIELDS = ["method", "route", "status"] as const

/** Optional HTTP request context merged into the event outcome line to avoid duplicate request lines. */
export interface EventHttpContext {
  readonly method: string
  readonly route: string
  readonly status: number
  /** Reports how many event outcome lines were emitted for this request. */
  readonly onWritten?: (count: number) => void
}

/** The outcome lines of the moments of a request. */
export interface EventOutcomes {
  /** Number of per-moment outcome lines opened for this request. */
  readonly count: number
  /** Ends the line of every moment and writes it. */
  end(input: EventOutcomeEnd): void
}

/** How the service identified the work of an event (`SRQ-RIZ-064`). */
export type EventIdentifiedBy = "paths" | "focus" | null

/** What the writer needs to write the outcome lines of the moments of a request. */
interface EventOutcomeEnd {
  /** The engine that holds the state of the session. */
  readonly engine: RizzstructionsEngine
  /** The key of the session inside the engine. */
  readonly key: string
  /** What every moment of the request produced. */
  readonly groups: readonly RegistryDeliveryGroup[]
  /** The instructions the session delivers once for the whole request. */
  readonly extra: readonly ServiceDelivery[]
  /** The identification of the work of the session, when the service found one. */
  readonly identified: TargetIdentificationResult | undefined
  /** The active focus of the session, when one governs the session. */
  readonly focus?: FocusState
  /** Whether changed paths on this event matched a project handbook. */
  readonly pathMatched?: boolean
}

/** Opens the outcome line of every moment of a request. */
export function openEventOutcomes(request: ServiceEventRequest, http?: EventHttpContext): EventOutcomes {
  const logger = getLogger()
  const fields = http ? [...EVENT_FIELDS, ...HTTP_REQUEST_FIELDS] : EVENT_FIELDS
  const lines = request.moments.map((moment) => ({
    moment,
    line: logger.outcomeLine(EVENT_SUBJECT, fields),
  }))
  return {
    count: lines.length,
    end(input: EventOutcomeEnd): void {
      const step = stepOf(input.engine, input.key)
      const identifiedBy = resolveIdentifiedBy({
        identified: input.identified,
        focus: input.focus,
        pathMatched: input.pathMatched,
      })
      for (const [index, entry] of lines.entries()) {
        // The skills of the session and the notifications of the publishers belong to the
        // last moment of the request: the agent hears them with it.
        const last = index === lines.length - 1
        const group = input.groups[index]
        const deliveries = group ? (last ? [...group.deliveries, ...input.extra] : group.deliveries) : []
        entry.line.set({
          program: request.program,
          session: request.session,
          step,
          moment: entry.moment,
          seq: index + 1,
          identified_by: identifiedBy,
          deliveries: deliveries.length,
          tokens: tokensOf(deliveries),
          ...(http ? { method: http.method, route: http.route, status: http.status } : {}),
        })
        entry.line.end("answered")
      }
      http?.onWritten?.(lines.length)
    },
  }
}

/**
 * Whether the work of the event was identified by changed paths or by the session focus
 * (`SRQ-RIZ-064`).
 */
export function resolveIdentifiedBy(input: {
  readonly identified: TargetIdentificationResult | undefined
  readonly focus?: FocusState
  readonly pathMatched?: boolean
}): EventIdentifiedBy {
  const matched = input.identified !== undefined && input.identified.unmatched !== true
  if (input.focus !== undefined) {
    return matched && input.pathMatched === true ? "paths" : "focus"
  }
  if (matched) return "paths"
  return null
}

/** The tokens the deliveries of a moment carry. */
function tokensOf(deliveries: readonly ServiceDelivery[]): number {
  return deliveries.reduce((sum, delivery) => sum + estimateTokens(delivery.text), 0)
}
