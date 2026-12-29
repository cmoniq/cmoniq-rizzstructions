/**
 * The check of an onboarding: what is still open for one directory (`SRQ-RIZ-094`, `SRQ-RIZ-096`, `SRQ-RIZ-098`, `SRQ-RIZ-101`).
 *
 * The check reads the set-up itself and nothing that an agent says about it: a project handbook
 * matches the directory, every path the handbook names exists, no placeholder of the templates is left,
 * every section of a rule file has an answer, every quote stands in its file, and every conditional instruction
 * arrives for the example that is written down with it.
 */
import { existsSync } from "node:fs"
import { isAbsolute, join } from "node:path"
import {
  canonicalToolName,
  speaksAt,
  type CliInstructionEvent,
  type InstructionMoment,
} from "../conditional-instructions/cli-instruction.js"
import { detectMachineEnv } from "../core/machine-env.js"
import { PROMPT_CONDITIONS } from "../core/prompt-conditions.js"
import { eventList, matchesEnvFilter, type PromptCondition } from "../core/prompt.js"
import { validateHandbookHygiene } from "../manage/validate-handbook-hygiene.js"
import { executedCommandsOf } from "../service/run-commands.js"
import { validateRegistryForSave } from "../targets/registry-validation.js"
import { normalizeTargetScopes, readTargetRegistry } from "../targets/registry.js"
import type { InstructionExample, TargetInstructionSpec, TargetRegistry } from "../targets/types.js"
import { findOpenRuleSteps } from "./check-rule-files.js"
import { findHandbooks } from "./find-handbooks.js"
import { findPlaceholders } from "./find-placeholders.js"
import { detectGitInfo } from "./inspect.js"
import { listRuleFiles, type RuleFileList } from "./list-rule-files.js"
import { shellQuote } from "./shell-quote.js"

/** One step of the onboarding that is still open. */
export interface OpenStep {
  readonly step: "handbook" | "path" | "placeholder" | "section" | "quote" | "instruction"
  readonly summary: string
  readonly cause: string
  /** The next command, ready to run. */
  readonly next: string
}

/** The result of the check. */
export interface OnboardingCheck extends RuleFileList {
  readonly projectDir: string
  /** The file that holds the project handbooks. */
  readonly playbook: string
  /** The project handbooks that match the directory. */
  readonly handbooks: readonly string[]
  readonly openSteps: readonly OpenStep[]
  /** The conditional instructions that arrive for their example. */
  readonly arriving: readonly string[]
  /** The conditional instructions that no command and no path can bring on this computer. */
  readonly notTried: readonly string[]
}

/** Where the check looks, and how the commands it names reach the same playbook. */
export interface CheckPlace {
  readonly projectDir: string
  readonly configDir: string
  /** ` --config <dir>` for a playbook at another place than the default one, else the empty text. */
  readonly configFlag: string
}

/** The conditions that an example can meet; `tools` only narrows them. */
const EXAMPLE_CONDITIONS: readonly string[] = ["commandMatches", "pathContains", "namesPath", "tools"]
/** The events at which a command happens, with the moment that each of them is for the evaluator. */
const COMMAND_EVENTS: Readonly<Record<string, CliInstructionEvent>> = { "tool.before": "pre-tool", "tool.after": "post-tool" }
/** The events at which a changed file is known; the prompt after the change knows it as well. */
const PATH_EVENTS: Readonly<Record<string, CliInstructionEvent>> = { ...COMMAND_EVENTS, prompt: "prompt" }
const SHELL_TOOL = "bash"
const EDIT_TOOL = "edit"

const namesOf = (condition: PromptCondition) => PROMPT_CONDITIONS.filter((name) => condition[name] !== undefined)

function conditionsOf(spec: TargetInstructionSpec): readonly PromptCondition[] {
  return spec.trigger ? [spec.trigger.when, ...(spec.trigger.any ?? [])] : []
}

/** Whether a command or a path alone can bring the conditional instruction. */
function canBeTried(spec: TargetInstructionSpec): boolean {
  if (!eventList(spec.on).some((event) => event in PATH_EVENTS)) return false
  return conditionsOf(spec).some((condition) => {
    const names = namesOf(condition)
    return names.some((name) => name !== "tools") && names.every((name) => EXAMPLE_CONDITIONS.includes(name))
  })
}

/** The moments at which the example happens, as far as the conditional instruction speaks at them. */
function listMoments(spec: TargetInstructionSpec, example: InstructionExample, projectDir: string): InstructionMoment[] {
  const { command, path } = example
  const happens = command !== undefined ? COMMAND_EVENTS : PATH_EVENTS
  const named = conditionsOf(spec).flatMap((condition) => condition.tools ?? [])
  const editing = [...named.filter((tool) => canonicalToolName(tool) !== SHELL_TOOL), EDIT_TOOL]
  const tools = command !== undefined ? [SHELL_TOOL] : editing
  return eventList(spec.on).filter((event) => event in happens).flatMap((event) =>
    tools.map((tool) => ({
      event: happens[event]!,
      tool,
      ...(command !== undefined ? { command } : {}),
      ...(path !== undefined ? { path: isAbsolute(path) ? path : join(projectDir, path) } : {}),
    })),
  )
}

/** Why the conditional instruction stays silent: the conditions that the example leaves unmet, of the closest alternative. */
function explainSilence(spec: TargetInstructionSpec, moments: readonly InstructionMoment[]): string {
  if (moments.length === 0) {
    return `it speaks on ${eventList(spec.on).join(", ")}, and a command happens only at ${Object.keys(COMMAND_EVENTS).join(" and ")}`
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
function describeExample({ command, path }: InstructionExample): string {
  const quote = (text: string) => `"${text}"`
  const read = command === undefined ? [] : executedCommandsOf(command)
  return [
    ...(command !== undefined
      ? [`the command ${quote(command)}${read.includes(command) ? "" : `, which is read as ${read.map(quote).join(", ") || "no command"}`}`]
      : []),
    ...(path !== undefined ? [`the path ${quote(path)}`] : []),
  ].join(" and ")
}

/** Tries one conditional instruction with its example; `undefined` when it arrives. */
function tryInstruction(spec: TargetInstructionSpec, projectDir: string, playbook: string): Omit<OpenStep, "next"> | undefined {
  const { example } = spec
  if (!example) {
    return {
      step: "instruction",
      summary: `The conditional instruction "${spec.id}" has no example.`,
      cause: `the handbook does not say at which command or path it has to arrive; add "example": { "command": "…" } or { "path": "…" } to it in ${playbook}`,
    }
  }
  const moments = listMoments(spec, example, projectDir)
  if (moments.some((moment) => speaksAt(spec, moment))) return undefined
  return {
    step: "instruction",
    summary: `The conditional instruction "${spec.id}" does not arrive.`,
    cause: `${explainSilence(spec, moments)}; tried with ${describeExample(example)}; correct the trigger or the example in ${playbook}`,
  }
}

/** The playbook, or the step that is open because no playbook can be read. */
function readPlaybook(place: CheckPlace, file: string): { readonly registry: TargetRegistry } | { readonly open: OpenStep } {
  if (!existsSync(file)) {
    return {
      open: {
        step: "handbook",
        summary: "There is no playbook yet.",
        cause: `${file} does not exist`,
        next: `rizzstructions init --yes${place.configFlag ? ` --dir ${shellQuote(place.configDir)}` : ""}`,
      },
    }
  }
  const raw = readTargetRegistry(place.configDir)
  const valid = raw ? validateRegistryForSave(raw) : undefined
  if (raw && valid?.ok) return { registry: raw }
  return {
    open: {
      step: "handbook",
      summary: "The playbook is not valid.",
      cause: valid && !valid.ok ? valid.error : `${file} holds no JSON object`,
      next: `rizzstructions validate${place.configFlag}`,
    },
  }
}

/** Checks the onboarding of a directory. */
export function checkOnboarding(place: CheckPlace): OnboardingCheck {
  const { projectDir, configDir, configFlag } = place
  const playbook = join(configDir, "targets.json")
  const nothing = { projectDir, playbook, handbooks: [], arriving: [], notTried: [] }
  const read = readPlaybook(place, playbook)
  if ("open" in read) return { ...nothing, ...listRuleFiles(projectDir, undefined), openSteps: [read.open] }

  const { registry } = read
  const found = findHandbooks(registry, configDir, projectDir)
  const ids = found.map(({ id }) => id)
  const handbooks = { configDir, registry, found }
  const rules = listRuleFiles(projectDir, handbooks)
  if (ids.length === 0) {
    const open: OpenStep = {
      step: "handbook",
      summary: "No project handbook matches the directory.",
      cause: `no handbook in ${playbook} names ${projectDir} or its repository in "match"`,
      next: `rizzstructions onboard ${shellQuote(projectDir)}${configFlag}`,
    }
    return { ...nothing, ...rules, openSteps: [open] }
  }

  // `targets set` replaces a handbook as a whole. So a fault is corrected in the file that the cause
  // names, and the next command shows whether the correction holds.
  const checkAgain = `rizzstructions onboard ${shellQuote(projectDir)} --check${configFlag}`
  const { missingPaths } = validateHandbookHygiene(registry, {
    configDir,
    projectDir,
    targetIds: ids,
    repositoryRoot: detectGitInfo(projectDir).repoRoot ?? projectDir,
  })
  const openSteps: OpenStep[] = [
    ...missingPaths.map(({ owner, path }): OpenStep => ({
      step: "path",
      summary: `The path "${path}" does not exist.`,
      cause: `${owner} names it, and ${projectDir} has no such file or folder; correct the path, or begin a path outside of the project with ~ or /`,
      next: checkAgain,
    })),
    ...findPlaceholders(registry, configDir, ids).map(({ placeholder, places }): OpenStep => ({
      step: "placeholder",
      summary: `The placeholder "${placeholder}" is not replaced yet.`,
      cause: `it stands in ${places.join(" and ")}; replace it with what you find in ${projectDir}`,
      next: checkAgain,
    })),
    ...findOpenRuleSteps(projectDir, playbook, handbooks, rules.ruleFiles).map((open): OpenStep => ({ ...open, next: checkAgain })),
  ]

  const arriving: string[] = []
  const notTried: string[] = []
  const machineEnv = detectMachineEnv()
  for (const id of ids) {
    const { rules, conditionalInstructions } = normalizeTargetScopes(registry.targets![id]!).develop
    if (rules && !existsSync(join(configDir, rules))) {
      openSteps.push({
        step: "path",
        summary: `The rules file of the project handbook "${id}" does not exist.`,
        cause: `the handbook names "${rules}", and ${configDir} has no such file; write the rules of the project into it`,
        next: checkAgain,
      })
    }
    for (const spec of conditionalInstructions) {
      if (spec.enabled === false) continue
      if (!canBeTried(spec) || !matchesEnvFilter(spec.env, machineEnv)) {
        notTried.push(spec.id)
        continue
      }
      const open = tryInstruction(spec, projectDir, playbook)
      if (open) openSteps.push({ ...open, next: checkAgain })
      else arriving.push(spec.id)
    }
  }
  return { projectDir, playbook, handbooks: ids, ...rules, openSteps, arriving, notTried }
}
