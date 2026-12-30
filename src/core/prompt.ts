/**
 * The unified prompt model of rizzstructions.
 *
 * Every prompt class — a general reminder, a rule, a skill, a conditional instruction — speaks the
 * same language: three forms (full, brief, nudge), one priority ladder and one activation window
 * (trigger + until). One rule therefore decides when each of them speaks, and one matrix can show
 * all of them.
 */

import { executedCommandsOf } from "../service/run-commands.js"
import { namesOneOf } from "./names-path.js"
import type { InstructionEvent } from "./types.js"

/** The forms a prompt takes, from the strongest to the weakest. */
export type PromptFormKind = "full" | "brief" | "nudge"

/** The forms of a prompt, from the strongest to the weakest. */
export const PROMPT_FORM_KINDS: readonly PromptFormKind[] = ["full", "brief", "nudge"]

/** The form a delivery carries: a form of a prompt, or the notice of a withdrawal. */
export type PromptDeliveryForm = PromptFormKind | "withdrawal"

/** The priority of a prompt: which prompt comes first when an event has no room for every due one. */
export type PromptPriority = "critical" | "high" | "normal" | "low"

/** The priorities, from the strongest to the weakest. */
export const PROMPT_PRIORITIES: readonly PromptPriority[] = ["critical", "high", "normal", "low"]

/**
 * The rank of a priority in the ladder, from the strongest to the weakest.
 *
 * A prompt without a priority, or with one that is not known, ranks like a normal prompt: it must
 * never jump to the front of the context.
 */
export function priorityRank(priority: string | undefined): number {
  const rank = PROMPT_PRIORITIES.indexOf(priority as PromptPriority)
  return rank >= 0 ? rank : PROMPT_PRIORITIES.indexOf("normal")
}

/** The three required forms of a prompt: every prompt must define all three explicitly. */
export interface PromptForms {
  readonly full: string
  readonly brief: string
  readonly nudge: string
}

/**
 * Raised when a prompt omits any required form (`full`, `brief`, or `nudge`) or when a
 * caller requests an unknown form name.
 */
export class PromptFormValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "PromptFormValidationError"
  }
}

/** The condition under which a prompt activates or expires. */
export interface PromptCondition {
  readonly tools?: readonly string[]
  readonly pathContains?: readonly string[]
  /**
   * The pattern an executed command of the work has to match (evaluated via `commandsRunBy`, not
   * raw shell prose, grep patterns, or heredoc file writes; commands invoked indirectly inside
   * external scripts or non-shell interpreters are not inspected).
   */
  readonly commandMatches?: string
  /**
   * The files or folders of the project of which the work has to name one: with the path of a tool
   * call, or anywhere in a shell command. The names are compared as a whole (`names-path.ts`).
   */
  readonly namesPath?: readonly string[]
  /**
   * The text that has to stand in a line which the tool call added to a file of a git repository.
   * It is read literally, in upper and lower case as it is written (`added-lines.ts`).
   */
  readonly addsText?: string
  /** The pattern the output of the command has to match. */
  readonly outputMatches?: string
  /** The pattern the prompt of the user has to match. */
  readonly promptMatches?: string
  /** The pattern the agent's reading of an open request has to match. */
  readonly requestMatches?: string
  readonly contractPhases?: readonly string[]
}

/** The activation window of a prompt: the condition and the action the prompt asks for afterwards. */
export interface PromptTrigger {
  /** The condition that opens the window. */
  readonly when: PromptCondition
  /**
   * The other conditions that open the window as well.
   *
   * A deck names the conditions of a skill as a list, and the list holds alternatives: the
   * skill is needed when one of them answers to the work. The condition above is the first of
   * them, the ones below are the rest.
   */
  readonly any?: readonly PromptCondition[]
  /** The action the agent takes after the prompt reached the transcript. */
  readonly followUpAction: string
}

/** The end of the activation window of a prompt. */
export type PromptUntil = "step-end" | "turn-end" | "scope-end" | PromptCondition

/** History-observable condition proving the follow-up action of a rizz was carried out. */
export interface FollowUpCheck {
  readonly tools?: readonly string[]
  readonly pathContains?: readonly string[]
  readonly commandMatches?: string
}

/** History-observable condition showing that the situation of a rizz occurred. */
export type SituationCheck = FollowUpCheck

/** The facts of one moment, used to match a condition against the work. */
export interface PromptFacts {
  readonly tool?: string
  readonly path?: string
  /** Project files written by the call (for example a shell command) when the tool carries no path of its own. */
  readonly changedPaths?: readonly string[]
  readonly command?: string
  /** The lines that the call added to the files of its git repository; missing when git was not asked. */
  readonly addedLines?: readonly string[]
  /** The root of the project in which the work happens, when the project is a git repository. */
  readonly projectDir?: string
  /** What the command printed; the empty text when it printed nothing. */
  readonly output?: string
  readonly prompt?: string
  /** The agent's reading of every open request, one text per request. */
  readonly requests?: readonly string[]
  readonly contractPhase?: string
  /** The abilities the focus of the session names. */
  readonly abilities?: readonly string[]
  readonly env: readonly string[]
}

/** The events a prompt subscribes to: one event, or a list of them. */
export function eventList(on: InstructionEvent | readonly InstructionEvent[]): readonly InstructionEvent[] {
  return typeof on === "string" ? [on] : on
}

/** The length of a text in tokens, by the cheap estimate of four characters per token. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

/**
 * List the required forms missing or blank on a prompt.
 *
 * Returns an empty array only when `full`, `brief`, and `nudge` are all non-empty strings.
 */
export function validatePromptForms(forms: Partial<PromptForms> | undefined): PromptFormKind[] {
  const missing: PromptFormKind[] = []
  for (const kind of PROMPT_FORM_KINDS) {
    const value = forms?.[kind]
    if (typeof value !== "string" || value.trim().length === 0) {
      missing.push(kind)
    }
  }
  return missing
}

/**
 * Validate and return all three forms of a prompt without silent fallbacks.
 *
 * Throws `PromptFormValidationError` loudly whenever any of `full`, `brief`, or `nudge`
 * is absent or blank (SRQ-RIZ-044).
 */
export function resolvePromptForms(
  forms: Partial<PromptForms> | undefined,
  label?: string,
): Record<PromptFormKind, string> {
  const missing = validatePromptForms(forms)
  if (missing.length > 0) {
    const who = label ? ` "${label}"` : ""
    throw new PromptFormValidationError(
      `Prompt${who} is missing required form(s): ${missing.join(", ")}. Every prompt must define full, brief, and nudge.`,
    )
  }
  return {
    full: forms!.full!,
    brief: forms!.brief!,
    nudge: forms!.nudge!,
  }
}

/**
 * The forms of a prompt of the registry, or a refusal that waits until the prompt is due.
 *
 * One incomplete text must not keep the complete ones from the sessions, so it does not stop the
 * compilation of the registry: the prompt keeps its place, and the engine refuses it in the
 * sessions it belongs to (SRQ-RIZ-037, SRQ-RIZ-044).
 */
export function formsOrRefusal(
  build: () => PromptForms,
): { readonly forms: PromptForms } | { readonly render: () => never } {
  try {
    return { forms: build() }
  } catch (refusal) {
    return {
      render: () => {
        throw refusal
      },
    }
  }
}

/**
 * Select a single form from a prompt's validated forms, throwing loudly on unknown form names.
 *
 * Guards against silent undefined lookups or misspelled form names at call sites.
 */
export function selectPromptForm(
  forms: Partial<PromptForms> | undefined,
  form: string,
  label?: string,
): string {
  if (!PROMPT_FORM_KINDS.includes(form as PromptFormKind)) {
    const who = label ? ` for "${label}"` : ""
    throw new PromptFormValidationError(
      `Unknown prompt form "${form}" requested${who}. Expected one of: ${PROMPT_FORM_KINDS.join(", ")}.`,
    )
  }
  const resolved = resolvePromptForms(forms, label)
  return resolved[form as PromptFormKind]
}

/** Whether a pattern matches a text; a pattern that is not a regular expression matches nothing. */
function matchesPattern(pattern: string, text: string): boolean {
  try {
    return new RegExp(pattern, "i").test(text)
  } catch {
    return false
  }
}

/**
 * Whether a condition matches the facts of a moment.
 *
 * Every condition that is written has to match; a condition that is not written does not restrict
 * anything. An empty condition therefore matches every moment.
 */
export function matchesPromptCondition(condition: PromptCondition | undefined, facts: PromptFacts): boolean {
  if (!condition) return false
  if (condition.tools && condition.tools.length > 0) {
    const tool = (facts.tool ?? "").toLowerCase()
    if (!condition.tools.some((entry) => entry.toLowerCase() === tool)) return false
  }
  if (condition.pathContains && condition.pathContains.length > 0) {
    const candidates = [facts.path, ...(facts.changedPaths ?? [])]
      .filter((entry): entry is string => typeof entry === "string" && entry.length > 0)
      .map((entry) => entry.replace(/\\/g, "/").toLowerCase())
    if (
      !condition.pathContains.some((entry) => {
        const needle = entry.toLowerCase()
        return candidates.some((candidate) => candidate.includes(needle))
      })
    ) {
      return false
    }
  }
  if (condition.commandMatches) {
    const pattern = condition.commandMatches
    const executed = facts.command ? executedCommandsOf(facts.command) : []
    if (!executed.some((command) => matchesPattern(pattern, command))) return false
  }
  if (condition.namesPath && !namesOneOf(condition.namesPath, facts)) return false
  if (condition.addsText !== undefined) {
    const text = condition.addsText
    if (!(facts.addedLines ?? []).some((line) => line.includes(text))) return false
  }
  if (condition.outputMatches) {
    const output = facts.output ?? ""
    if (!matchesPattern(condition.outputMatches, output)) return false
  }
  if (condition.promptMatches) {
    const prompt = facts.prompt ?? ""
    if (!matchesPattern(condition.promptMatches, prompt)) return false
  }
  if (condition.requestMatches) {
    const pattern = condition.requestMatches
    if (!(facts.requests ?? []).some((request) => matchesPattern(pattern, request))) return false
  }
  if (condition.contractPhases && condition.contractPhases.length > 0) {
    const phase = (facts.contractPhase ?? "").toLowerCase()
    if (!condition.contractPhases.some((entry) => entry.toLowerCase() === phase)) return false
  }
  return true
}

/**
 * Whether the window of a prompt opens for the facts of a moment.
 *
 * The window opens when its condition holds or when one of its alternatives holds: a prompt
 * that names several conditions is needed when one of them answers to the work.
 */
export function matchesPromptTrigger(trigger: PromptTrigger, facts: PromptFacts): boolean {
  if (matchesPromptCondition(trigger.when, facts)) return true
  return (trigger.any ?? []).some((condition) => matchesPromptCondition(condition, facts))
}

/** Whether a prompt with an environment filter belongs to the machine it runs on. */
export function matchesEnvFilter(filter: readonly string[] | undefined, machineEnv: readonly string[]): boolean {
  if (!filter || filter.length === 0) return true
  return filter.some((entry) => machineEnv.includes(entry))
}
