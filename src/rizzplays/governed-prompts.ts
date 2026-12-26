/**
 * The prompts of the rizzplays of the machine, and the tool that governs them.
 *
 * A rizzplay holds the prompts of a tool: its skills, its reminders and its conditional
 * instructions. They reach the sessions as the prompts of the engine, under the id
 * `rizzplay:<tool>:<kind>:<id>`, and the tool owns their words: the next compilation of the
 * deck writes them again, so an edit of them would be an edit that is lost without a word.
 *
 * The module reads the store of the machine and answers which tool governs a prompt. The
 * command line and the studio share the answer, and both of them treat the prompt of a
 * rizzplay as read-only.
 */
import type { Rizzplay } from "@cmoniq/cmoniq-rizzler"
import type { PromptForms } from "../core/prompt.js"
import { listRizzplayFiles, readStoredRizzplay } from "./store.js"

/** The kinds of prompt a rizzplay holds. */
type GovernedPromptKind = "skill" | "reminder" | "instruction"

/** The prefix of the namespace the prompts of the rizzplays live in. */
const NAMESPACE = "rizzplay:"

/** One prompt of a rizzplay: the words of a tool, and the tool that holds them. */
export interface GovernedPrompt {
  /** The id of the prompt as the engine knows it. */
  readonly id: string
  /** The tool that governs the prompt. */
  readonly tool: string
  /** The kind of the prompt. */
  readonly kind: GovernedPromptKind
  /** The label of the prompt. */
  readonly label: string
  /** The three forms of the prompt. */
  readonly forms: PromptForms
}

/** The id of a prompt of a rizzplay, as the engine knows it. */
function governedPromptId(tool: string, kind: GovernedPromptKind, localId: string): string {
  return `${NAMESPACE}${tool}:${kind}:${localId}`
}

/**
 * The tool of an id of the namespace of the rizzplays.
 *
 * An id that is not of that namespace belongs to nobody: the ids of the registry are the
 * words of the user, and they are his to change.
 */
export function toolOfGovernedId(id: string): string | undefined {
  if (!id.startsWith(NAMESPACE)) return undefined
  const tool = id.slice(NAMESPACE.length).split(":")[0]?.trim()
  return tool ? tool : undefined
}

/** The prompts of one rizzplay. */
function promptsOf(tool: string, rizzplay: Rizzplay): GovernedPrompt[] {
  const prompts: GovernedPrompt[] = []
  for (const skill of rizzplay.skills) {
    prompts.push({
      id: governedPromptId(tool, "skill", skill.id),
      tool,
      kind: "skill",
      label: skill.title,
      forms: skill.forms,
    })
  }
  for (const reminder of rizzplay.reminders) {
    prompts.push({
      id: governedPromptId(tool, "reminder", reminder.id),
      tool,
      kind: "reminder",
      label: reminder.title,
      forms: reminder.forms,
    })
  }
  for (const instruction of rizzplay.conditionalInstructions) {
    prompts.push({
      id: governedPromptId(tool, "instruction", instruction.id),
      tool,
      kind: "instruction",
      label: instruction.title,
      forms: instruction.forms,
    })
  }
  return prompts
}

/** The rizzplays of the store of the machine, read once. */
function storedRizzplays(env: NodeJS.ProcessEnv): { tool: string; rizzplay: Rizzplay }[] {
  const stored: { tool: string; rizzplay: Rizzplay }[] = []
  for (const path of listRizzplayFiles(env)) {
    const file = readStoredRizzplay(path)
    if (!file) continue
    stored.push({ tool: file.tool, rizzplay: file.rizzplay })
  }
  return stored
}

/** The rizzplays of the machine, and the prompts and the tools they hold. */
export interface GovernedState {
  /** The prompts of the rizzplays. */
  readonly prompts: readonly GovernedPrompt[]
  /** The tools that have a rizzplay in the store. */
  readonly tools: readonly string[]
}

/**
 * The rizzplays of the machine, read once.
 *
 * A tool may have one rizzplay per surface: the prompts of the surfaces are the prompts of
 * the tool, and the first file that holds a prompt is the one that counts.
 */
export function governedState(env: NodeJS.ProcessEnv = process.env): GovernedState {
  const prompts = new Map<string, GovernedPrompt>()
  const tools = new Set<string>()
  for (const stored of storedRizzplays(env)) {
    tools.add(stored.tool)
    for (const prompt of promptsOf(stored.tool, stored.rizzplay)) {
      if (!prompts.has(prompt.id)) prompts.set(prompt.id, prompt)
    }
  }
  return {
    prompts: [...prompts.values()].sort((a, b) => a.id.localeCompare(b.id)),
    tools: [...tools].sort(),
  }
}

/** The prompts of every rizzplay of the machine. */
export function governedPrompts(env: NodeJS.ProcessEnv = process.env): GovernedPrompt[] {
  return [...governedState(env).prompts]
}

/** The tools that have a rizzplay in the store of the machine. */
export function governedTools(env: NodeJS.ProcessEnv = process.env): string[] {
  return [...governedState(env).tools]
}

/** The local skill ids of every compiled rizzplay in the store of the machine. */
export function rizzplaySkillIds(env: NodeJS.ProcessEnv = process.env): string[] {
  const ids = new Set<string>()
  for (const stored of storedRizzplays(env)) {
    for (const skill of stored.rizzplay.skills ?? []) {
      if (typeof skill.id === "string" && skill.id.trim()) ids.add(skill.id)
    }
  }
  return [...ids].sort()
}

/** The local ids of the reminders with a situation of every compiled rizzplay: a focus can name them. */
export function rizzplayReminderIds(env: NodeJS.ProcessEnv = process.env): string[] {
  const reminders = storedRizzplays(env).flatMap(({ rizzplay }) => rizzplay.reminders ?? [])
  return [...new Set(reminders.filter(({ situation }) => situation !== undefined).map(({ id }) => id))].sort()
}

/**
 * The tool that governs an id, when the id names a prompt of a rizzplay of the machine.
 *
 * The namespace of the rizzplays belongs to the tools: an id of that namespace is the
 * prompt of a tool, and a tool that has a rizzplay governs it.
 */
export function governorOfId(id: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  return governorWithTools(id, governedTools(env))
}

/**
 * The tool that governs an id, when the tools of the machine are known.
 *
 * A trace holds many entries and one read of the store is enough for all of them.
 */
export function governorWithTools(id: string, tools: readonly string[]): string | undefined {
  const tool = toolOfGovernedId(id)
  if (!tool) return undefined
  return tools.includes(tool) ? tool : undefined
}

/** One prompt of a rizzplay, as a read command shows it. */
export interface GovernedPromptSummary {
  /** The id of the prompt. */
  readonly id: string
  /** The kind of the prompt. */
  readonly kind: GovernedPromptKind
  /** The label of the prompt. */
  readonly label: string
  /** The tool that governs the prompt. */
  readonly governedBy: string
}

/**
 * The prompts of the rizzplays, as the read commands show them.
 *
 * A read command names the prompts of the rizzplays and the tool that governs each of them,
 * so that the user sees whose words they are before he wonders why he cannot change them.
 */
export function governedPromptSummaries(env: NodeJS.ProcessEnv = process.env): GovernedPromptSummary[] {
  return governedPrompts(env).map((prompt) => ({
    id: prompt.id,
    kind: prompt.kind,
    label: prompt.label,
    governedBy: prompt.tool,
  }))
}
