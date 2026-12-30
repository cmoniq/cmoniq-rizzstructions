/**
 * The conditions that the trigger and the until of a rizz may name (SRQ-RIZ-044).
 *
 * The matching passes over a name it does not know. With a misspelled condition, a conditional
 * instruction would speak at every call and a skill would never answer to its trigger. The
 * validation of the playbook, the adoption of a skill and the running session therefore ask here
 * whether a rizz can be served. A value that matches never or always is refused in the same way:
 * a pattern that does not compile, an empty pattern, an empty list, an empty word, a text of
 * several lines.
 */
import type { FollowUpCheck, PromptCondition, PromptTrigger, PromptUntil } from "./prompt.js"

/** Every condition that the window of a prompt may name. */
export const PROMPT_CONDITIONS = [
  "tools",
  "pathContains",
  "commandMatches",
  "outputMatches",
  "promptMatches",
  "requestMatches",
  "namesPath",
  "addsText",
  "contractPhases",
] as const satisfies readonly (keyof PromptCondition)[]

/**
 * The conditions of the trigger of a skill: the phase belongs to the request contract, not to the
 * work, a skill waits for a file that the work writes, not for one that the work only names, and
 * a skill has to arrive before a text is written, not after it.
 */
export const SKILL_CONDITIONS: readonly string[] = PROMPT_CONDITIONS.filter(
  (name) => name !== "contractPhases" && name !== "namesPath" && name !== "addsText",
)

/** The history-observable conditions that an optional follow-up check may name (SRQ-RIZ-044). */
export const FOLLOW_UP_CONDITIONS = [
  "tools",
  "pathContains",
  "commandMatches",
] as const satisfies readonly (keyof FollowUpCheck)[]

/** The ends of a window that need no condition. */
const WINDOW_ENDS: readonly unknown[] = ["step-end", "turn-end", "scope-end"] satisfies PromptUntil[]

/**
 * A condition that cannot be matched: its name, and the shape that it lacks or the fault of its
 * value. An unknown condition has neither.
 */
export interface WrongCondition {
  readonly name: string
  readonly mustBe?: "a list of words" | "a pattern" | "a text"
  /** What is wrong with a value of the right shape, with the value and the way out. */
  readonly fault?: string
}

/** Whether a condition holds a pattern. Every other one holds a list of words, except `addsText`. */
export function holdsPattern(condition: string): boolean {
  return condition.endsWith("Matches")
}

/** The condition that holds one literal text. */
const TEXT_CONDITION = "addsText" satisfies keyof PromptCondition

/** Why a pattern matches never or always, or nothing when it can tell one text from another. */
function faultOfPattern(pattern: string): string | undefined {
  if (pattern === "") return `is "", and an empty pattern matches every text. Write the pattern, or take the condition out.`
  try {
    // The flags of the matcher of the conditions (prompt.ts).
    new RegExp(pattern, "i")
    return undefined
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    return `is ${JSON.stringify(pattern)}, and that is no regular expression, so it matches never (${reason}). Write a pattern that compiles.`
  }
}

/** Why a list of words matches always, or nothing when it can tell one moment from another. */
function faultOfWords(words: readonly string[]): string | undefined {
  if (words.length === 0) return `is [], and an empty list matches every moment. Name at least one word, or take the condition out.`
  if (words.some((word) => word.trim() === "")) {
    return `is ${JSON.stringify(words)}, and an empty word matches every moment. Take the empty word out.`
  }
  return undefined
}

/** Why a literal text matches never or always, or nothing when it can tell one line from another. */
function faultOfText(text: string): string | undefined {
  if (text.trim() === "") return `is ${JSON.stringify(text)}, and an empty text stands in every line. Write the text, or take the condition out.`
  if (/[\r\n]/.test(text)) return `is ${JSON.stringify(text)}, and no line holds a line break, so it matches never. Write a text of one line.`
  return undefined
}

/** The first condition of a place that cannot be matched there, or nothing when all of them can. */
export function wrongConditionOf(
  conditions: Readonly<Record<string, unknown>>,
  known: readonly string[],
): WrongCondition | undefined {
  for (const [name, value] of Object.entries(conditions)) {
    if (!known.includes(name)) return { name }
    if (holdsPattern(name)) {
      if (typeof value !== "string") return { name, mustBe: "a pattern" }
      const fault = faultOfPattern(value)
      if (fault) return { name, fault }
    } else if (name === TEXT_CONDITION) {
      if (typeof value !== "string") return { name, mustBe: "a text" }
      const fault = faultOfText(value)
      if (fault) return { name, fault }
    } else if (!Array.isArray(value) || value.some((word) => typeof word !== "string")) {
      return { name, mustBe: "a list of words" }
    } else {
      const fault = faultOfWords(value as readonly string[])
      if (fault) return { name, fault }
    }
  }
  return undefined
}

/** Why the conditions of a place are refused, or nothing when they can be matched. */
function refusalOfConditions(conditions: unknown, place: string, known: readonly string[]): string | undefined {
  if (!conditions || typeof conditions !== "object" || Array.isArray(conditions)) {
    return `The conditions of ${place} must be an object.`
  }
  const wrong = wrongConditionOf(conditions as Record<string, unknown>, known)
  if (!wrong) return undefined
  if (wrong.mustBe) return `The ${wrong.name} of ${place} must be ${wrong.mustBe}.`
  if (wrong.fault) return `The ${wrong.name} of ${place} ${wrong.fault}`
  return `The condition "${wrong.name}" of ${place} is unknown. The known conditions: ${known.join(", ")}.`
}

/** Why a skill or a reminder is refused because of its triggers, or nothing when they can be matched. */
export function refusalOfTriggers(triggers: unknown, owner: string, known: readonly string[]): string | undefined {
  if (triggers === undefined) return undefined
  if (!Array.isArray(triggers)) return `The triggers of ${owner} must be an array.`
  for (const trigger of triggers) {
    const refusal = refusalOfConditions(trigger, `a trigger of ${owner}`, known)
    if (refusal) return refusal
  }
  return undefined
}

/** Why a prompt is refused because of its trigger or its until, or nothing when both can be matched. */
export function refusalOfWindow(
  { trigger, until }: { readonly trigger?: PromptTrigger; readonly until?: PromptUntil },
  owner: string,
): string | undefined {
  const others: unknown = trigger?.any ?? []
  if (!Array.isArray(others)) return `The any of the trigger of ${owner} must be an array.`
  for (const opening of trigger ? [trigger.when, ...others] : []) {
    const refusal = refusalOfConditions(opening, `the trigger of ${owner}`, PROMPT_CONDITIONS)
    if (refusal) return refusal
  }
  if (!until || WINDOW_ENDS.includes(until)) return undefined
  if (typeof until === "string") {
    return `The until of ${owner} names the unknown end "${until}". The known ends: ${WINDOW_ENDS.join(", ")}, or an object with conditions.`
  }
  return refusalOfConditions(until, `the until of ${owner}`, PROMPT_CONDITIONS)
}

/** Why a rizz is refused because of its follow-up check, or nothing when the follow-up check is valid (SRQ-RIZ-044). */
export function refusalOfFollowUpCheck(followUpCheck: unknown, owner: string): string | undefined {
  if (followUpCheck === undefined) return undefined
  if (!followUpCheck || typeof followUpCheck !== "object" || Array.isArray(followUpCheck)) {
    return `The followUpCheck of ${owner} must be an object.`
  }
  const entries = followUpCheck as Record<string, unknown>
  if (Object.keys(entries).length === 0) {
    return `The followUpCheck of ${owner} names no condition. Name at least one of: ${FOLLOW_UP_CONDITIONS.join(", ")}.`
  }
  return refusalOfConditions(entries, `the followUpCheck of ${owner}`, FOLLOW_UP_CONDITIONS)
}

/** Why a rizz is refused because of its situation check, or nothing when valid and paired with a follow-up check (SRQ-RIZ-044). */
export function refusalOfSituationCheck(
  situationCheck: unknown,
  followUpCheck: unknown,
  owner: string,
): string | undefined {
  if (situationCheck === undefined) return undefined
  if (followUpCheck === undefined) {
    return `The situationCheck of ${owner} requires a followUpCheck. Add a followUpCheck or remove situationCheck.`
  }
  if (!situationCheck || typeof situationCheck !== "object" || Array.isArray(situationCheck)) {
    return `The situationCheck of ${owner} must be an object.`
  }
  const entries = situationCheck as Record<string, unknown>
  if (Object.keys(entries).length === 0) {
    return `The situationCheck of ${owner} names no condition. Name at least one of: ${FOLLOW_UP_CONDITIONS.join(", ")}.`
  }
  return refusalOfConditions(entries, `the situationCheck of ${owner}`, FOLLOW_UP_CONDITIONS)
}
