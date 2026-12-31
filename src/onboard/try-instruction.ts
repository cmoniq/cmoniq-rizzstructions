/**
 * Tries a conditional instruction of a project handbook: whether it arrives when a command runs, a file
 * changes or a text is written, and what keeps it silent when it does not.
 */
import { isAbsolute, join } from "node:path"
import {
  canonicalToolName,
  speaksAt,
  type CliInstructionEvent,
  type InstructionMoment,
} from "../conditional-instructions/cli-instruction.js"
import { findProjectRoot } from "../core/find-project-root.js"
import { PROMPT_CONDITIONS } from "../core/prompt-conditions.js"
import { eventList, type PromptCondition } from "../core/prompt.js"
import { executedCommandsOf } from "@cmoniq/cmoniq-ide-adapter"
import type { InstructionExample, TargetInstructionSpec } from "../targets/types.js"
import type { OpenStep } from "./check-onboarding.js"

/** The conditions that an example can meet; `tools` only narrows them. */
const EXAMPLE_CONDITIONS: readonly string[] = ["commandMatches", "pathContains", "namesPath", "addsText", "tools"]
/** The events at which a command happens, with the moment that each of them is for the evaluator. */
const COMMAND_EVENTS: Readonly<Record<string, CliInstructionEvent>> = { "tool.before": "pre-tool", "tool.after": "post-tool" }
/** The events at which a changed file is known; the prompt after the change knows it as well. */
const PATH_EVENTS: Readonly<Record<string, CliInstructionEvent>> = { ...COMMAND_EVENTS, prompt: "prompt" }
/** The event at which a written text is known: before the call nobody knows which lines it adds. */
const TEXT_EVENTS: Readonly<Record<string, CliInstructionEvent>> = { "tool.after": "post-tool" }
const SHELL_TOOL = "bash"
const EDIT_TOOL = "edit"

const namesOf = (condition: PromptCondition) => PROMPT_CONDITIONS.filter((name) => condition[name] !== undefined)

function conditionsOf(spec: TargetInstructionSpec): readonly PromptCondition[] {
  return spec.trigger ? [spec.trigger.when, ...(spec.trigger.any ?? [])] : []
}

/** Whether only a written text can bring the conditional instruction. */
export function waitsOnlyForText(spec: TargetInstructionSpec): boolean {
  const conditions = conditionsOf(spec)
  return conditions.length > 0 && conditions.every((condition) => condition.addsText !== undefined)
}

/** Whether a command, a path or a written text alone can bring the conditional instruction. */
export function canBeTried(spec: TargetInstructionSpec): boolean {
  if (!eventList(spec.on).some((event) => event in PATH_EVENTS)) return false
  return conditionsOf(spec).some((condition) => {
    const names = namesOf(condition)
    return names.some((name) => name !== "tools") && names.every((name) => EXAMPLE_CONDITIONS.includes(name))
  })
}

/** The events at which the example happens: the narrowest set of its fields counts. */
function eventsOf({ command, text }: InstructionExample): Readonly<Record<string, CliInstructionEvent>> {
  if (text !== undefined) return TEXT_EVENTS
  return command !== undefined ? COMMAND_EVENTS : PATH_EVENTS
}

/** The moments at which the example happens, as far as the conditional instruction speaks at them. */
function listMoments(spec: TargetInstructionSpec, example: InstructionExample, projectDir: string): InstructionMoment[] {
  const { command, path, text } = example
  const happens = eventsOf(example)
  const named = conditionsOf(spec).flatMap((condition) => condition.tools ?? [])
  const editing = [...named.filter((tool) => canonicalToolName(tool) !== SHELL_TOOL), EDIT_TOOL]
  const tools = command !== undefined ? [SHELL_TOOL] : editing
  // `namesPath` never sees the folders above the project, so they bring no instruction here either.
  const root = findProjectRoot(projectDir, undefined)
  return eventList(spec.on).filter((event) => event in happens).flatMap((event) =>
    tools.map((tool) => ({
      event: happens[event]!,
      tool,
      ...(command !== undefined ? { command } : {}),
      ...(path !== undefined ? { path: isAbsolute(path) ? path : join(projectDir, path) } : {}),
      ...(text !== undefined ? { addedLines: [text] } : {}),
      ...(root !== undefined ? { projectDir: root } : {}),
    })),
  )
}

/** Whether the conditional instruction reaches an agent when the example happens. */
export function arrivesFor(spec: TargetInstructionSpec, example: InstructionExample, projectDir: string): boolean {
  return listMoments(spec, example, projectDir).some((moment) => speaksAt(spec, moment))
}

/** Why the conditional instruction stays silent: the conditions that the example leaves unmet, of the closest alternative. */
function explainSilence(spec: TargetInstructionSpec, example: InstructionExample, moments: readonly InstructionMoment[]): string {
  if (moments.length === 0) {
    const happens = example.text !== undefined ? "a written text is known" : "a command happens"
    return `it speaks on ${eventList(spec.on).join(", ")}, and ${happens} only at ${Object.keys(eventsOf(example)).join(" and ")}`
  }
  const unmet = conditionsOf(spec).map((condition) =>
    namesOf(condition).filter((name) => {
      const alone = { ...spec, trigger: { ...spec.trigger!, when: { [name]: condition[name] }, any: undefined } }
      return !moments.some((moment) => speaksAt(alone, moment))
    }).map((name) => `${name} ${JSON.stringify(condition[name])}`),
  )
  const closest = unmet.reduce((best, names) => (names.length < best.length ? names : best))
  return `its trigger waits for ${closest.join(" and ")}`
}

/** What was tried; a command also in the form in which the matcher reads it. */
function describeExample({ command, path, text }: InstructionExample): string {
  const quote = (value: string) => `"${value}"`
  const read = command === undefined ? [] : executedCommandsOf(command)
  return [
    ...(command !== undefined
      ? [`the command ${quote(command)}${read.includes(command) ? "" : `, which is read as ${read.map(quote).join(", ") || "no command"}`}`]
      : []),
    ...(path !== undefined ? [`the path ${quote(path)}`] : []),
    ...(text !== undefined ? [`the written text ${quote(text)}`] : []),
  ].join(" and ")
}

/** Tries one conditional instruction with its example; `undefined` when it arrives. */
export function tryInstruction(spec: TargetInstructionSpec, projectDir: string, playbook: string): Omit<OpenStep, "next"> | undefined {
  const { example } = spec
  if (!example) {
    return {
      step: "instruction",
      summary: `The conditional instruction "${spec.id}" has no example.`,
      cause: `the handbook does not say at which command, path or written text it has to arrive; add "example": { "command": "…" }, { "path": "…" } or { "text": "…" } to it in ${playbook}`,
    }
  }
  const moments = listMoments(spec, example, projectDir)
  if (moments.some((moment) => speaksAt(spec, moment))) return undefined
  return {
    step: "instruction",
    summary: `The conditional instruction "${spec.id}" does not arrive.`,
    cause: `${explainSilence(spec, example, moments)}; tried with ${describeExample(example)}; correct the trigger or the example in ${playbook}`,
  }
}

/** The step of an instruction that waits for a written text where no git repository can tell what was written (`SRQ-RIZ-102`). */
export function explainMissingGit(spec: TargetInstructionSpec, projectDir: string, playbook: string): Omit<OpenStep, "next"> {
  const texts = conditionsOf(spec).map((condition) => `"${condition.addsText}"`)
  return {
    step: "instruction",
    summary: `The conditional instruction "${spec.id}" can never arrive.`,
    cause:
      `it waits until ${texts.join(" or ")} is written into a file, and only git can tell which lines were written, but ${projectDir} is in no git repository; ` +
      `replace it in ${playbook}: name the command or the path at which its rule matters, or write a reason for the section of the rule into "ruleFiles"`,
  }
}
