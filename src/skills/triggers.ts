import { matchesPromptCondition, type PromptFacts } from "../core/prompt.js"
import type { SkillTrigger } from "./types.js"

/** What the work of a step looks like to a trigger. */
export interface SkillWork {
  /** The tool that was called (e.g. "edit", "shell"). */
  readonly tool?: string
  /** The file the work touched. */
  readonly filePath?: string
  /** Project files written by the call (for example a shell command). */
  readonly changedPaths?: readonly string[]
  /** The command the work ran. */
  readonly command?: string
  /** What the command printed; the empty text when it printed nothing. */
  readonly output?: string
  /** The prompt the work started with. */
  readonly prompt?: string
  /** The agent's reading of every open request, one text per request. */
  readonly requests?: readonly string[]
  /** The phase of the request contract, when known. */
  readonly contractPhase?: string
}

/** Whether a trigger names at least one condition on the work. */
function hasTriggerCondition(trigger: SkillTrigger): boolean {
  return (
    trigger.tools !== undefined ||
    trigger.pathContains !== undefined ||
    trigger.commandMatches !== undefined ||
    trigger.outputMatches !== undefined ||
    trigger.promptMatches !== undefined ||
    trigger.requestMatches !== undefined
  )
}

/** Project step work into the unified prompt-condition facts. */
function factsOfSkillWork(work: SkillWork): PromptFacts {
  return {
    tool: work.tool,
    path: work.filePath,
    changedPaths: work.changedPaths,
    command: work.command,
    output: work.output,
    prompt: work.prompt,
    requests: work.requests,
    contractPhase: work.contractPhase,
    env: [],
  }
}

/**
 * Does a trigger answer to the work of this step?
 *
 * Delegates to {@link matchesPromptCondition} so skills and conditional instructions evaluate
 * every condition — including write-only `pathContains` and executed-command `commandMatches` —
 * through one matcher. A trigger that names no condition matches nothing: a trigger is a
 * condition, and one without a condition would fire at every step.
 */
export function matchesSkillTrigger(trigger: SkillTrigger, work: SkillWork): boolean {
  if (!hasTriggerCondition(trigger)) return false
  return matchesPromptCondition(trigger, factsOfSkillWork(work))
}
