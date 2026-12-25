import type { SessionSkill, SkillTrigger } from "./types.js"

/** What the work of a step looks like to a trigger. */
export interface SkillWork {
  /** The tool that was called (e.g. "edit", "shell"). */
  readonly tool?: string
  /** The file the work touched. */
  readonly filePath?: string
  /** The command the work ran. */
  readonly command?: string
  /** What the command printed; the empty text when it printed nothing. */
  readonly output?: string
  /** The prompt the work started with. */
  readonly prompt?: string
  /** The agent's reading of every open request, one text per request. */
  readonly requests?: readonly string[]
}

/**
 * Does a trigger answer to the work of this step?
 *
 * The conditions of a trigger are the `when` conditions of a conditional instruction, and they
 * all have to hold. A trigger that names no condition matches nothing: a trigger is a
 * condition, and one without a condition would fire at every step.
 */
export function matchesSkillTrigger(trigger: SkillTrigger, work: SkillWork): boolean {
  const named = [
    trigger.tools !== undefined,
    trigger.pathContains !== undefined,
    trigger.commandMatches !== undefined,
    trigger.outputMatches !== undefined,
    trigger.promptMatches !== undefined,
    trigger.requestMatches !== undefined,
  ]
  if (!named.some(Boolean)) return false

  if (trigger.tools && trigger.tools.length > 0) {
    const tool = (work.tool ?? "").toLowerCase()
    if (!trigger.tools.some((name) => name.toLowerCase() === tool)) return false
  }

  if (trigger.pathContains && trigger.pathContains.length > 0) {
    const candidate = [work.filePath ?? "", work.command ?? ""].join(" ").toLowerCase()
    if (!trigger.pathContains.some((fragment) => candidate.includes(fragment.toLowerCase()))) {
      return false
    }
  }

  if (trigger.commandMatches) {
    if (!matchesPattern(trigger.commandMatches, work.command ?? "")) return false
  }

  if (trigger.outputMatches) {
    if (!matchesPattern(trigger.outputMatches, work.output ?? "")) return false
  }

  if (trigger.promptMatches) {
    if (!matchesPattern(trigger.promptMatches, work.prompt ?? "")) return false
  }

  if (trigger.requestMatches) {
    const pattern = trigger.requestMatches
    if (!(work.requests ?? []).some((request) => matchesPattern(pattern, request))) return false
  }

  return true
}

/**
 * The skills of the session whose trigger answers to the moment of this step.
 *
 * An open request is no moment: it holds until the request is closed. It brings a skill into the
 * session, and it does not say the skill again at every step that follows.
 */
export function triggeredSkillIds(
  skills: readonly SessionSkill[],
  work: SkillWork,
): string[] {
  const moment: SkillWork = { ...work, requests: [] }
  const ids: string[] = []
  for (const skill of skills) {
    if (skill.triggers.some((trigger) => matchesSkillTrigger(trigger, moment))) ids.push(skill.id)
  }
  return ids
}

/** A pattern that does not compile never matches: a broken trigger must not fire. */
function matchesPattern(pattern: string, text: string): boolean {
  try {
    return new RegExp(pattern, "i").test(text)
  } catch {
    return false
  }
}
