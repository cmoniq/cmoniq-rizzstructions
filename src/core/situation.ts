/**
 * The situation of a skill or of a general reminder.
 *
 * A text with a situation does not come with its scope. It waits until one of its triggers matches
 * or the focus names it, and from then on it belongs to the session.
 */
import type { PromptCondition } from "./prompt.js"
import type { ConditionalInstruction, InstructionEvent } from "./types.js"

/** A text that may wait: when the work needs it, and the conditions that show that moment. */
export interface WaitingText {
  /** The end of the sentence "You need it when ...". */
  readonly situation?: string
  /** The conditions on the work; one that matches is enough. */
  readonly triggers?: readonly PromptCondition[]
}

/** The events that a waiting text listens to: they carry the work of the session. */
const SITUATION_EVENTS: readonly InstructionEvent[] = ["prompt", "compaction", "tool.before", "tool.after"]

/** Why a text is refused because of its situation, or nothing when a trigger can bring the text. */
export function refusalOfSituation({ situation, triggers }: WaitingText, owner: string): string | undefined {
  if (situation === undefined) return undefined
  if (typeof situation !== "string" || !situation.trim()) {
    return `The situation of ${owner} must be a text: the end of the sentence "You need it when ...".`
  }
  const canBeBrought = Array.isArray(triggers) && triggers.some((trigger) => Object.keys(trigger ?? {}).length > 0)
  if (canBeBrought) return undefined
  return `The entry of ${owner} names a situation and no trigger, so nothing would ever bring it. Add a trigger, or remove the situation.`
}

/** The part of a prompt that lets it wait for its triggers or for a focus that names its ability. */
export function waitForTriggers(
  ability: string,
  triggers: readonly PromptCondition[],
  followUpAction: string,
): Pick<ConditionalInstruction, "ability" | "on" | "trigger"> {
  const [when, ...any] = triggers
  return { ability, on: SITUATION_EVENTS, ...(when ? { trigger: { when, any, followUpAction } } : {}) }
}
