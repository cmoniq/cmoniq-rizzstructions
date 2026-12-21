import {
  COMPACTION_PRESERVATION_ID,
  preservationDirective,
} from "../conditional-instructions/compaction-preservation.js"
import { MARK_PREFIX } from "../core/context-marks.js"
import type { ServiceDelivery } from "../service/protocol.js"
import type { SessionState } from "./session-state.js"

/** What the directive of the compaction says about the facts the service did not name. */
const UNKNOWN_FACTS = "unknown (the service did not answer)"

/** The facts of the turn: the place it works in and the prompt it answers. */
export function turnFacts(state: SessionState): { readonly cwd?: string; readonly prompt?: string } {
  return {
    ...(state.cwd ? { cwd: state.cwd } : {}),
    ...(state.prompt ? { prompt: state.prompt } : {}),
  }
}

/**
 * The delivery of the preservation, taken out of the deliveries of the turn.
 *
 * The instruction of the preservation is not spoken: it is handed to the summarizer of the IDE
 * (SRQ-RIZ-066). It is not a conditional instruction of the turn, so the state of the turn
 * neither holds it back nor counts it.
 */
export function preservationOf(deliveries: readonly ServiceDelivery[]): ServiceDelivery | undefined {
  return deliveries.find((delivery) => delivery.id === COMPACTION_PRESERVATION_ID)
}

/** The deliveries of the turn that the session speaks. */
export function spokenDeliveries(deliveries: readonly ServiceDelivery[]): ServiceDelivery[] {
  return deliveries.filter((delivery) => delivery.id !== COMPACTION_PRESERVATION_ID)
}

/**
 * The instruction that goes to the summarizer of the IDE.
 *
 * The text of the delivery is a context section: the anchors that mark it in the transcript of
 * the session mean nothing to the summarizer, so they are left out. When the service did not
 * answer, the directive goes out without the facts it would have named.
 */
export function preservationText(delivery: ServiceDelivery | undefined): string {
  if (!delivery) return preservationDirective(UNKNOWN_FACTS, UNKNOWN_FACTS)
  const lines = delivery.text.split("\n").filter((line) => !line.startsWith(MARK_PREFIX))
  return lines.join("\n").trim()
}
