/**
 * The conditions that the trigger and the until of a rizz may name (SRQ-RIZ-044).
 *
 * The matching passes over a name it does not know. With a misspelled condition, a conditional
 * instruction would speak at every call and a skill would never answer to its trigger. The
 * validation of the playbook, the adoption of a skill and the running session therefore ask here
 * whether a rizz can be served.
 */
import type { PromptCondition, PromptTrigger, PromptUntil } from "./prompt.js"

/** Every condition that the window of a prompt may name. */
export const PROMPT_CONDITIONS = [
  "tools",
  "pathContains",
  "commandMatches",
  "outputMatches",
  "promptMatches",
  "requestMatches",
  "contractPhases",
] as const satisfies readonly (keyof PromptCondition)[]

/** The conditions of the trigger of a skill: the phase belongs to the request contract, not to the work. */
export const SKILL_CONDITIONS: readonly string[] = PROMPT_CONDITIONS.filter((name) => name !== "contractPhases")

/** The ends of a window that need no condition. */
const WINDOW_ENDS: readonly unknown[] = ["step-end", "turn-end", "scope-end"] satisfies PromptUntil[]

/** A condition that cannot be matched: its name, and the shape that it lacks. An unknown condition has no shape. */
export interface WrongCondition {
  readonly name: string
  readonly mustBe?: "a list of words" | "a pattern"
}

/** Whether a condition holds a pattern; every other one holds a list of words. */
export function holdsPattern(condition: string): boolean {
  return condition.endsWith("Matches")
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
    } else if (!Array.isArray(value) || value.some((word) => typeof word !== "string")) {
      return { name, mustBe: "a list of words" }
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
