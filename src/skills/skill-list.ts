/**
 * The skills of a scope that wait for their situation, and the list that names them.
 *
 * A skill that is needed in one situation of its scope does not come with the scope: the scope
 * lists it, and its trigger or the focus brings it. The list tells the agent what there is, so
 * that it can ask for a skill before the trigger answers.
 */
import { refusalOfTriggers } from "../core/prompt-conditions.js"
import type { SkillRegistryEntry } from "./types.js"

/** A skill that waits, as its scope names it. */
export interface WaitingSkill {
  readonly id: string
  /** The end of the sentence "You need this skill when ...". */
  readonly situation: string
}

/** Why a skill is refused because of its situation, or nothing when a trigger can bring the skill. */
export function refusalOfSituation({ situation, triggers }: SkillRegistryEntry, owner: string): string | undefined {
  if (situation === undefined) return undefined
  if (typeof situation !== "string" || !situation.trim()) {
    return `The situation of ${owner} must be a text: the end of the sentence "You need this skill when ...".`
  }
  const canBeBrought = Array.isArray(triggers) && triggers.some((trigger) => Object.keys(trigger ?? {}).length > 0)
  if (canBeBrought) return undefined
  return `The entry of ${owner} names a situation and no trigger, so nothing would ever bring the skill. Add a trigger, or remove the situation.`
}

/**
 * The situation of its own that a skill waits for; a skill without one shares the situation of its scope.
 *
 * A skill that no trigger can bring would wait for ever: it does not wait, it comes with its scope.
 */
export function situationOf(entry: SkillRegistryEntry | undefined): string | undefined {
  if (!entry || refusalOfSituation(entry, "") || refusalOfTriggers(entry.triggers, "")) return undefined
  return entry.situation?.trim()
}

/** The skills of a scope that wait for a situation of their own, in the order the scope names them. */
export function waitingSkills(
  ids: readonly string[],
  entries: Readonly<Record<string, SkillRegistryEntry>> | undefined,
): WaitingSkill[] {
  return ids.flatMap((id) => {
    const situation = situationOf(entries?.[id])
    return situation ? [{ id, situation }] : []
  })
}

/** The list in full: every skill that waits, with its situation. */
export function renderSkillList(skills: readonly WaitingSkill[]): string {
  return [
    "## Skills",
    "",
    "Each one arrives by itself when you need it. To get one earlier, add `skill:<name>` to your focus.",
    "",
    ...skills.map(({ id, situation }) => `- \`${id}\`: when ${situation}`),
  ].join("\n")
}

/** The list in brief: the names alone. */
export function renderSkillNames(skills: readonly WaitingSkill[]): string {
  return `Skills that arrive when you need them: ${skills.map(({ id }) => `\`${id}\``).join(", ")}.`
}
