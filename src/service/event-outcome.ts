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

/** The outcome lines of the moments of a request. */
export interface EventOutcomes {
  /** Ends the line of every moment and writes it. */
  end(input: EventOutcomeEnd): void
}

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
}

/** Opens the outcome line of every moment of a request. */
export function openEventOutcomes(request: ServiceEventRequest): EventOutcomes {
  const logger = getLogger()
  const lines = request.moments.map((moment) => ({
    moment,
    line: logger.outcomeLine(EVENT_SUBJECT, EVENT_FIELDS),
  }))
  return {
    end(input: EventOutcomeEnd): void {
      const step = stepOf(input.engine, input.key)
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
          identified_by: identifiedBy(input.identified),
          deliveries: deliveries.length,
          tokens: tokensOf(deliveries),
        })
        entry.line.end("answered")
      }
    },
  }
}

/**
 * The layer of the identification, as the log names it.
 *
 * The signals of the machine decide without a model, the model decides the work itself, and
 * the fallback is what the service says when neither of them could decide.
 */
function identifiedBy(identification: TargetIdentificationResult | undefined): string | null {
  if (!identification) return null
  if (identification.layer === "deterministic") return "signals"
  if (identification.layer === "llm") return "model"
  return "fallback"
}

/** The tokens the deliveries of a moment carry. */
function tokensOf(deliveries: readonly ServiceDelivery[]): number {
  return deliveries.reduce((sum, delivery) => sum + estimateTokens(delivery.text), 0)
}
