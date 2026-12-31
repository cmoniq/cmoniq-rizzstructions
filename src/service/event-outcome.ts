import { currentContext, withContext } from "@cmoniq/cmoniq-logging"
import type { FocusState } from "../core/focus.js"
import { estimateTokens } from "../core/prompt.js"
import type { TargetIdentificationResult } from "../targets/types.js"
import { EVENT_SUBJECT } from "../logging/events.js"
import { getLogger } from "../logging/logger.js"
import type { StoredDeliveryEvidence } from "./history-protocol.js"
import type { RegistryDeliveryGroup } from "./registry-deliveries.js"
import type { ServiceDelivery, ServiceEventRequest } from "./protocol.js"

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

/** Additional delivery-truth fields emitted alongside SRQ-RIZ-064 `EVENT_FIELDS` on each outcome line. */
const DELIVERY_TRUTH_FIELDS = ["delivered_bytes", "evidence"] as const

/** Optional HTTP request context merged into the event outcome line to avoid duplicate request lines. */
export interface EventHttpContext {
  readonly method: string
  readonly route: string
  readonly status: number
  /** Reports how many event outcome lines were emitted (or deferred to handoff confirmation) for this request. */
  readonly onWritten?: (count: number) => void
}

/** The outcome lines of the moments of a request. */
export interface EventOutcomes {
  /** Number of per-moment outcome lines opened for this request. */
  readonly count: number
  /**
   * Claim the HTTP request's single outcome slot while waiting for `POST /handoff` confirmation,
   * so `handleEventPostRequest` emits no duplicate `request.answered` line while `end()` waits.
   */
  defer(): void
  /** Ends the line of every moment and writes it (idempotent if called after finalization). */
  end(input: EventOutcomeEnd): void
}

/** How the service identified the work of an event (`SRQ-RIZ-064`). */
export type EventIdentifiedBy = "paths" | "focus" | null

/** What the writer needs to write the outcome lines of the moments of a request. */
export interface EventOutcomeEnd {
  /** Fallback step counter used only when a moment in the request has no matching delivery group. */
  readonly fallbackStep: number
  /** What every moment of the request produced, carrying each moment's captured step and emitted deliveries. */
  readonly groups: readonly RegistryDeliveryGroup[]
  /** The instructions the session delivered once for the whole request (attached to the last moment). */
  readonly extra: readonly ServiceDelivery[]
  /** The identification of the work of the session, when the service found one. */
  readonly identified: TargetIdentificationResult | undefined
  /** The active focus of the session, when one governs the session. */
  readonly focus?: FocusState
  /** Whether changed paths on this event matched a project handbook. */
  readonly pathMatched?: boolean
  /** Delivery evidence quality (`confirmed`, `unconfirmed-legacy`, or `unknown`). */
  readonly evidence?: StoredDeliveryEvidence
}

/** Opens the outcome line of every moment of a request. */
export function openEventOutcomes(request: ServiceEventRequest, http?: EventHttpContext): EventOutcomes {
  const logger = getLogger()
  const capturedContext = currentContext()
  const fields = http
    ? [...EVENT_FIELDS, ...DELIVERY_TRUTH_FIELDS, ...HTTP_REQUEST_FIELDS]
    : [...EVENT_FIELDS, ...DELIVERY_TRUTH_FIELDS]
  const lines = request.moments.map((moment) => ({
    moment,
    line: logger.outcomeLine(EVENT_SUBJECT, fields),
  }))
  let notifiedHttp = false
  let finished = false
  return {
    count: lines.length,
    defer(): void {
      if (notifiedHttp) return
      notifiedHttp = true
      http?.onWritten?.(lines.length)
    },
    end(input: EventOutcomeEnd): void {
      if (finished) return
      finished = true
      const identifiedBy = resolveIdentifiedBy({
        identified: input.identified,
        focus: input.focus,
        pathMatched: input.pathMatched,
      })
      const evidence: StoredDeliveryEvidence = input.evidence ?? "unconfirmed-legacy"
      withContext(capturedContext, () => {
        let groupIndex = 0
        for (const [index, entry] of lines.entries()) {
          // The skills of the session and the notifications of the publishers belong to the
          // last moment of the request: the agent hears them with it.
          const last = index === lines.length - 1
          const candidate = input.groups[groupIndex]
          const group = candidate?.moment === entry.moment ? candidate : undefined
          if (group) groupIndex += 1
          const deliveries = group ? (last ? [...group.deliveries, ...input.extra] : group.deliveries) : []
          entry.line.set({
            program: request.program,
            session: request.session,
            step: group ? group.step : input.fallbackStep,
            moment: entry.moment,
            seq: index + 1,
            identified_by: identifiedBy,
            deliveries: deliveries.length,
            tokens: tokensOf(deliveries),
            delivered_bytes: bytesOf(deliveries),
            evidence,
            ...(http ? { method: http.method, route: http.route, status: http.status } : {}),
          })
          entry.line.end("answered")
        }
      })
      if (!notifiedHttp) {
        notifiedHttp = true
        http?.onWritten?.(lines.length)
      }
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

/** The exact UTF-8 bytes the deliveries of a moment carry. */
function bytesOf(deliveries: readonly ServiceDelivery[]): number {
  return deliveries.reduce((sum, delivery) => sum + Buffer.byteLength(delivery.text, "utf8"), 0)
}
