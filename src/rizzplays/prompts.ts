/**
 * The prompts of a rizzplay, as normalized runtime catalogue entries and engine instructions.
 *
 * A rizzplay holds the prompts of a tool: its skills, its reminders and its conditional
 * instructions. They reach the sessions as prompts of the engine, under the owner of the tool,
 * so that the triggers, the windows and the studio treat them like any other prompt.
 */
import type { Rizzplay, RizzplayPrompt, RizzplaySkill } from "@cmoniq/cmoniq-rizzler"
import {
  PROMPT_CONDITIONS,
  refusalOfFollowUpCheck,
  refusalOfSituationCheck,
  refusalOfTriggers,
  refusalOfWindow,
} from "../core/prompt-conditions.js"
import {
  formsOrRefusal,
  resolvePromptForms,
  type FollowUpCheck,
  type PromptForms,
  type PromptTrigger,
  type PromptUntil,
  type SituationCheck,
} from "../core/prompt.js"
import { refusalOfSituation, waitForTriggers, type WaitingText } from "../core/situation.js"
import type { ConditionalInstruction, InstructionEvent } from "../core/types.js"

/** The events a prompt of a deck speaks on when the deck names none. */
const DEFAULT_EVENTS: readonly InstructionEvent[] = ["prompt", "compaction"]

/** Semantic lifetime assigned to each compiled rizzplay entry, independent of its rizzplay source. */
export type RizzplayEntryLifetime =
  | "always-on"
  | "while-eligible"
  | "sticky-reminder"
  | "idle-prunable-skill"
  | "momentary"

/** One compiled prompt of a rizzplay with its semantic metadata and check definitions. */
export interface CompiledRizzplayEntry {
  readonly kind: "skill" | "reminder" | "instruction"
  readonly lifetime: RizzplayEntryLifetime
  readonly instruction: ConditionalInstruction
  readonly followUpCheck?: FollowUpCheck
  readonly situationCheck?: SituationCheck
}

/**
 * The id of a prompt of a tool.
 *
 * The tool and the kind are part of the id: two tools may name a prompt the same way, and the
 * engine holds one prompt per id.
 */
function promptId(tool: string, kind: string, id: string): string {
  return `rizzplay:${tool}:${kind}:${id}`
}

function validFollowUpCheck(candidate: unknown): FollowUpCheck | undefined {
  if (candidate === undefined) return undefined
  return refusalOfFollowUpCheck(candidate, "") === undefined ? (candidate as FollowUpCheck) : undefined
}

function validSituationCheck(candidate: unknown, followUpCheck: FollowUpCheck | undefined): SituationCheck | undefined {
  if (candidate === undefined || followUpCheck === undefined) return undefined
  return refusalOfSituationCheck(candidate, followUpCheck, "") === undefined ? (candidate as SituationCheck) : undefined
}

/**
 * The forms of a prompt, or the refusal of a prompt with missing forms or an unsupported condition
 * (SRQ-RIZ-037, SRQ-RIZ-044).
 *
 * The compiler refuses such a deck. A hand-edited or newer-schema rizzplay can still arrive in the
 * store, so invalid entries fail individually as trace errors without breaking valid neighbours.
 */
function formsIn(
  prompt: WaitingText & {
    readonly trigger?: PromptTrigger
    readonly until?: PromptUntil
    readonly followUpCheck?: unknown
    readonly situationCheck?: unknown
  },
  id: string,
  fullId: string,
  forms: Partial<PromptForms> | undefined,
) {
  return formsOrRefusal(() => {
    const owner = `"${id}"`
    const refusal =
      refusalOfWindow(prompt, owner) ??
      refusalOfTriggers(prompt.triggers, owner, PROMPT_CONDITIONS) ??
      refusalOfSituation(prompt, owner) ??
      refusalOfFollowUpCheck(prompt.followUpCheck, owner) ??
      refusalOfSituationCheck(prompt.situationCheck, prompt.followUpCheck, owner)
    if (refusal) throw new Error(refusal)
    return resolvePromptForms(forms, fullId)
  })
}

/**
 * Whether a prompt is refused. A refused prompt keeps no window: a window that can never open
 * would hide the refusal, so the prompt is asked at every event and the trace names its refusal.
 */
function isRefused(speech: ReturnType<typeof formsIn>): boolean {
  return "render" in speech
}

/** What a waiting prompt keeps when it is refused: the events it is asked at, and no trigger. */
function withoutWindow(waiting: ReturnType<typeof waitForTriggers> | undefined) {
  if (!waiting) return {}
  const { trigger: _trigger, ...events } = waiting
  return events
}

function deckPromptEntry(
  prompt: RizzplayPrompt,
  tool: string,
  kind: "reminder" | "instruction",
  source?: string,
): CompiledRizzplayEntry {
  const fullId = promptId(tool, kind, prompt.id)
  const trigger: PromptTrigger | undefined = prompt.trigger
    ? {
        when: prompt.trigger.when,
        ...(prompt.trigger.any !== undefined ? { any: prompt.trigger.any } : {}),
        followUpAction: prompt.trigger.followUpAction,
      }
    : undefined
  const waiting =
    prompt.situation === undefined
      ? undefined
      : waitForTriggers(`${kind}:${prompt.id}`, prompt.triggers ?? [], `Follow the ${kind} "${prompt.title}" of ${tool}.`)
  const speech = formsIn(
    {
      trigger,
      until: prompt.until,
      situation: prompt.situation,
      triggers: prompt.triggers,
      followUpCheck: prompt.followUpCheck,
      situationCheck: prompt.situationCheck,
    },
    prompt.id,
    fullId,
    prompt.forms,
  )
  const lifetime: RizzplayEntryLifetime =
    kind === "reminder"
      ? prompt.situation !== undefined
        ? "sticky-reminder"
        : trigger !== undefined
          ? "momentary"
          : "always-on"
      : trigger !== undefined
        ? "momentary"
        : "while-eligible"
  const followUpCheck = validFollowUpCheck(prompt.followUpCheck)
  const situationCheck = validSituationCheck(prompt.situationCheck, followUpCheck)

  return {
    kind,
    lifetime,
    ...(followUpCheck ? { followUpCheck } : {}),
    ...(situationCheck ? { situationCheck } : {}),
    instruction: {
      id: fullId,
      owner: tool,
      governedBy: tool,
      scope: `tool:${tool}`,
      label: prompt.title,
      ...(prompt.purpose !== undefined ? { purpose: prompt.purpose } : {}),
      ...(source ? { source } : {}),
      on: prompt.on ?? DEFAULT_EVENTS,
      ...speech,
      priority: prompt.priority,
      ...(isRefused(speech)
        ? withoutWindow(waiting)
        : {
            ...(trigger !== undefined ? { trigger } : {}),
            ...(prompt.until !== undefined ? { until: prompt.until } : {}),
            ...waiting,
          }),
    },
  }
}

function skillPromptEntry(skill: RizzplaySkill, tool: string, source?: string): CompiledRizzplayEntry {
  const fullId = promptId(tool, "skill", skill.id)
  const triggered = !skill.always && skill.triggers.length > 0
  const ability = `skill:${skill.id}`
  const waiting = triggered ? waitForTriggers(ability, skill.triggers, `Follow the skill "${skill.title}" of ${tool}.`) : undefined
  const speech = formsIn(
    { trigger: waiting?.trigger, followUpCheck: skill.followUpCheck, situationCheck: skill.situationCheck },
    skill.id,
    fullId,
    skill.forms,
  )
  const followUpCheck = validFollowUpCheck(skill.followUpCheck)
  const situationCheck = validSituationCheck(skill.situationCheck, followUpCheck)

  return {
    kind: "skill",
    lifetime: triggered ? "idle-prunable-skill" : "always-on",
    ...(followUpCheck ? { followUpCheck } : {}),
    ...(situationCheck ? { situationCheck } : {}),
    instruction: {
      id: fullId,
      owner: tool,
      governedBy: tool,
      scope: `tool:${tool}`,
      ability,
      label: skill.title,
      purpose: skill.description,
      ...(source ? { source } : {}),
      on: DEFAULT_EVENTS,
      ...speech,
      priority: skill.priority,
      ...(isRefused(speech) ? withoutWindow(waiting) : waiting),
    },
  }
}

/**
 * Compile every skill, reminder, and conditional instruction of a rizzplay into normalized entries
 * preserving wire id, owner, governor, file reference, check metadata, and explicit semantic lifetime.
 */
export function compileRizzplayEntries(
  rizzplay: Rizzplay,
  tool: string,
  options: { readonly source?: string } = {},
): CompiledRizzplayEntry[] {
  const entries: CompiledRizzplayEntry[] = []
  for (const skill of rizzplay.skills) {
    entries.push(skillPromptEntry(skill, tool, options.source))
  }
  for (const reminder of rizzplay.reminders) {
    entries.push(deckPromptEntry(reminder, tool, "reminder", options.source))
  }
  for (const instruction of rizzplay.conditionalInstructions) {
    entries.push(deckPromptEntry(instruction, tool, "instruction", options.source))
  }
  return entries
}

/**
 * The prompts of a rizzplay, as the prompts of the engine.
 *
 * The prompts of a tool keep the shape of the reminders of the registry: the owner of the tool,
 * the scope of the tool, and the mark that says which tool governs them.
 */
export function compileRizzplayPrompts(rizzplay: Rizzplay, tool: string): ConditionalInstruction[] {
  return compileRizzplayEntries(rizzplay, tool).map(({ instruction }) => instruction)
}
