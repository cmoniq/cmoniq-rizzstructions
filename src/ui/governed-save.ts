/**
 * The refusal of a save that touches a prompt of a rizzplay.
 *
 * The prompts of a rizzplay belong to the tool that governs them: the next compilation of
 * the deck writes them again, so an edit of them would be an edit that is lost without a
 * word. The studio writes none of them - a save that adds such a prompt to the registry,
 * that changes one of them or that takes one of them away is refused, and the refusal names
 * the tool that owns the prompt.
 */
import {
  governedState,
  toolOfGovernedId,
  type GovernedPrompt,
} from "../rizzplays/governed-prompts.js"

/** The body the studio sends when it saves the registry. */
export interface StudioSaveBody {
  /** The registry the page holds. */
  readonly registry?: unknown
  /** The prompts of the rizzplays the page holds. */
  readonly governed?: unknown
}

/** One prompt of a rizzplay, as the page holds it. */
interface SubmittedPrompt {
  readonly id: string
  readonly label?: string
  readonly forms?: { full?: string; brief?: string; nudge?: string }
}

/** The ids of the conditional instructions a holder holds. */
function instructionIdsOf(holder: unknown, ids: string[]): void {
  if (!holder || typeof holder !== "object") return
  const spec = holder as Record<string, unknown>
  for (const instruction of (spec.conditionalInstructions ?? []) as Array<Record<string, unknown>>) {
    if (typeof instruction?.id === "string") ids.push(instruction.id)
  }
  const scopes = (spec.scopes ?? {}) as Record<string, unknown>
  for (const scope of Object.values(scopes)) instructionIdsOf(scope, ids)
}

/** The ids of the prompts a registry holds. */
function idsOfRegistry(registry: unknown): string[] {
  const ids: string[] = []
  if (!registry || typeof registry !== "object") return ids
  const reg = registry as Record<string, unknown>
  const general = (reg.general ?? {}) as Record<string, unknown>
  for (const reminder of (general.reminders ?? []) as Array<Record<string, unknown>>) {
    if (typeof reminder?.id === "string") ids.push(reminder.id)
  }
  for (const skill of (general.alwaysSkills ?? []) as unknown[]) {
    if (typeof skill === "string") ids.push(skill)
  }
  instructionIdsOf(general, ids)
  for (const id of Object.keys((reg.skills ?? {}) as Record<string, unknown>)) ids.push(id)
  for (const [id, target] of Object.entries((reg.targets ?? {}) as Record<string, unknown>)) {
    ids.push(id)
    instructionIdsOf(target, ids)
  }
  for (const [id, domain] of Object.entries((reg.domains ?? {}) as Record<string, unknown>)) {
    ids.push(id)
    instructionIdsOf(domain, ids)
  }
  return ids
}

/** The prompts the page holds, as a list. */
function submittedPrompts(body: StudioSaveBody): SubmittedPrompt[] {
  if (!Array.isArray(body.governed)) return []
  return body.governed.filter(
    (entry): entry is SubmittedPrompt =>
      !!entry && typeof entry === "object" && typeof (entry as { id?: unknown }).id === "string",
  )
}

/** Whether the page holds the prompt as the machine has it. */
function samePrompt(submitted: SubmittedPrompt, compiled: GovernedPrompt): boolean {
  if (submitted.label !== compiled.label) return false
  const forms = submitted.forms ?? {}
  return (
    forms.full === compiled.forms.full &&
    forms.brief === compiled.forms.brief &&
    forms.nudge === compiled.forms.nudge
  )
}

/**
 * The refusal of a save that touches a prompt of a rizzplay, or nothing when the save is
 * clean.
 *
 * The machine without a rizzplay has no governed prompt, and the guard has nothing to say.
 * A request that carries no list of the prompts of the rizzplays has nothing to compare:
 * the registry is checked, and the list is left alone.
 */
export function governedSaveRefusal(body: StudioSaveBody, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const state = governedState(env)
  const compiled = state.prompts
  const tools = state.tools
  if (compiled.length === 0 && tools.length === 0) return undefined
  const byId = new Map(compiled.map((prompt) => [prompt.id, prompt]))
  /** The tool that governs an id of the namespace of the rizzplays. */
  const governor = (id: string): string | undefined => {
    const tool = toolOfGovernedId(id)
    return tool && tools.includes(tool) ? tool : undefined
  }

  for (const id of idsOfRegistry(body.registry)) {
    const tool = governor(id)
    if (tool) {
      return `${id} is governed by ${tool}; the studio cannot write a prompt of a tool into the registry.`
    }
  }

  // A request that carries no list of the prompts of the rizzplays has nothing to compare.
  if (!Array.isArray(body.governed)) return undefined

  const submitted = submittedPrompts(body)
  const submittedIds = new Set(submitted.map((prompt) => prompt.id))
  for (const prompt of compiled) {
    if (!submittedIds.has(prompt.id)) {
      return `${prompt.id} is governed by ${prompt.tool}; the studio cannot take the prompt of a tool away.`
    }
  }
  for (const entry of submitted) {
    const prompt = byId.get(entry.id)
    if (!prompt) {
      const tool = governor(entry.id)
      if (tool) {
        return `${entry.id} is governed by ${tool}; the studio cannot add a prompt of a tool.`
      }
      continue
    }
    if (!samePrompt(entry, prompt)) {
      return `${prompt.id} is governed by ${prompt.tool}; the studio cannot change the prompt of a tool.`
    }
  }
  return undefined
}
