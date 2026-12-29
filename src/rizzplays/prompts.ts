/**
 * The prompts of a rizzplay, as the prompts of a session.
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
import { formsOrRefusal, validatePromptForms, type PromptForms, type PromptTrigger, type PromptUntil } from "../core/prompt.js"
import { refusalOfSituation, waitForTriggers, type WaitingText } from "../core/situation.js"
import type { ConditionalInstruction, InstructionEvent } from "../core/types.js"

/** The events a prompt of a deck speaks on when the deck names none. */
const DEFAULT_EVENTS: readonly InstructionEvent[] = ["prompt", "compaction"]

/**
 * The id of a prompt of a tool.
 *
 * The tool and the kind are part of the id: two tools may name a prompt the same way, and the
 * engine holds one prompt per id.
 */
function promptId(tool: string, kind: string, id: string): string {
  return `rizzplay:${tool}:${kind}:${id}`
}

/** Whether the three forms of a prompt are there. */
function hasForms(forms: PromptForms): boolean {
  return validatePromptForms(forms).length === 0
}

/**
 * The forms of a prompt, or the refusal of a prompt whose window or situation can never be matched
 * (SRQ-RIZ-044).
 *
 * The compiler refuses such a deck. The rizzplay of a newer tool can still name a condition that
 * this version of rizzstructions does not know yet.
 */
function formsIn(
  prompt: WaitingText & {
    readonly trigger?: PromptTrigger
    readonly until?: PromptUntil
    readonly followUpCheck?: unknown
    readonly situationCheck?: unknown
  },
  id: string,
  forms: PromptForms,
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
    return forms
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

/**
 * The prompt of a reminder or of a conditional instruction of a deck.
 *
 * A prompt whose forms are incomplete cannot be delivered: the engine refuses such a prompt,
 * and a broken rizzplay must not break the session of a user.
 *
 * The `when` of the deck is not read: the rizzplay was compiled against it, and a prompt whose
 * condition does not hold is not in the rizzplay at all.
 *
 * The conditions of the trigger are alternatives: the window of the prompt opens when one of
 * them answers to the work - a close of rattorney through its tool and the same close through
 * its command line are two ways of one work.
 *
 * A reminder with a situation waits for it, like a skill with triggers, and a focus can name it.
 */
function deckPrompt(prompt: RizzplayPrompt, tool: string, kind: string): ConditionalInstruction | undefined {
  if (!hasForms(prompt.forms)) return undefined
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
    prompt.forms,
  )
  return {
    id: promptId(tool, kind, prompt.id),
    owner: tool,
    governedBy: tool,
    scope: `tool:${tool}`,
    label: prompt.title,
    ...(prompt.purpose !== undefined ? { purpose: prompt.purpose } : {}),
    on: prompt.on ?? DEFAULT_EVENTS,
    ...speech,
    priority: prompt.priority,
    ...(isRefused(speech)
      ? withoutWindow(waiting)
      : { ...(trigger !== undefined ? { trigger } : {}), ...(prompt.until !== undefined ? { until: prompt.until } : {}), ...waiting }),
  }
}

/**
 * The prompt of a skill of a deck.
 *
 * A skill that is always needed speaks like a reminder. A skill that waits for its triggers
 * opens its window when one of them answers to the work or when the focus names the skill, so it
 * speaks on the events that carry the work of the session.
 *
 * The priority of the deck is the priority of the prompt: the engine has no priority that
 * changes with the work, so the priority of the compilation of the deck holds.
 */
function skillPrompt(skill: RizzplaySkill, tool: string): ConditionalInstruction | undefined {
  if (!hasForms(skill.forms)) return undefined
  const triggered = !skill.always && skill.triggers.length > 0
  const ability = `skill:${skill.id}`
  const waiting = triggered ? waitForTriggers(ability, skill.triggers, `Follow the skill "${skill.title}" of ${tool}.`) : undefined
  const speech = formsIn(
    { trigger: waiting?.trigger, followUpCheck: skill.followUpCheck, situationCheck: skill.situationCheck },
    skill.id,
    skill.forms,
  )
  return {
    id: promptId(tool, "skill", skill.id),
    owner: tool,
    governedBy: tool,
    scope: `tool:${tool}`,
    ability,
    label: skill.title,
    purpose: skill.description,
    on: DEFAULT_EVENTS,
    ...speech,
    priority: skill.priority,
    ...(isRefused(speech) ? withoutWindow(waiting) : waiting),
  }
}

/**
 * The prompts of a rizzplay, as the prompts of the engine.
 *
 * The prompts of a tool keep the shape of the reminders of the registry: the owner of the tool,
 * the scope of the tool, and the mark that says which tool governs them.
 */
export function compileRizzplayPrompts(rizzplay: Rizzplay, tool: string): ConditionalInstruction[] {
  const prompts: ConditionalInstruction[] = []
  for (const skill of rizzplay.skills) {
    const prompt = skillPrompt(skill, tool)
    if (prompt) prompts.push(prompt)
  }
  for (const reminder of rizzplay.reminders) {
    const prompt = deckPrompt(reminder, tool, "reminder")
    if (prompt) prompts.push(prompt)
  }
  for (const instruction of rizzplay.conditionalInstructions) {
    const prompt = deckPrompt(instruction, tool, "instruction")
    if (prompt) prompts.push(prompt)
  }
  return prompts
}
