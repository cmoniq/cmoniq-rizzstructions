import {
  PROMPT_CONDITIONS,
  refusalOfFollowUpCheck,
  refusalOfSituationCheck,
  refusalOfTriggers,
} from "../core/prompt-conditions.js"
import { formsOrRefusal, resolvePromptForms, type PromptPriority } from "../core/prompt.js"
import { refusalOfSituation, waitForTriggers } from "../core/situation.js"
import type { ConditionalInstruction, InstructionEvent } from "../core/types.js"
import type { GeneralReminderSpec, TargetRegistry } from "./types.js"

/** The owner of the prompts of the general layer. */
export const REMINDER_OWNER = "rizzstructions"

/** The events of a reminder that belongs to every session. */
export const SESSION_EVENTS: readonly InstructionEvent[] = ["prompt", "tool.after", "compaction"]

/** The priority of the general reminders: they hold in every session. */
export const REMINDER_PRIORITY: PromptPriority = "high"

/**
 * The reminders of the registry that hold in every session.
 *
 * Every enabled reminder is returned, the incomplete ones too: the engine refuses them by name
 * instead of nobody hearing of the gap.
 */
export function activeGeneralReminders(registry: TargetRegistry): GeneralReminderSpec[] {
  return (registry.general?.reminders ?? []).filter((reminder) => reminder.enabled !== false)
}

/** Why a reminder is refused because of its situation, or nothing when it can reach a session (SRQ-RIZ-044). */
export function refusalOfReminderSituation(reminder: GeneralReminderSpec): string | undefined {
  const owner = `the reminder "${reminder.title}"`
  if (reminder.situation === undefined && reminder.triggers !== undefined) {
    return `The entry of ${owner} names triggers and no situation, so it would come with the first message. Add the situation, or remove the triggers.`
  }
  return (
    refusalOfTriggers(reminder.triggers, owner, PROMPT_CONDITIONS) ??
    refusalOfSituation(reminder, owner) ??
    refusalOfFollowUpCheck(reminder.followUpCheck, owner) ??
    refusalOfSituationCheck(reminder.situationCheck, reminder.followUpCheck, owner)
  )
}

/**
 * The text of a reminder: its title and the text of the form, indented under the title.
 */
export function formatReminder(title: string, text: string): string {
  const body = text.trim().split("\n").map((line) => `  ${line}`).join("\n")
  return `● ${title}\n${body}`
}

/**
 * The prompts of the general reminders.
 *
 * Every reminder is a prompt of its own, with its three forms and its priority. A reminder without
 * a situation holds in every session, whatever the focus names; a reminder with a situation waits
 * for its triggers or for a focus that names it, and stays once its situation begins.
 */
export function compileGeneralReminderPrompts(
  registry: TargetRegistry,
  opts?: { owner?: string; priority?: PromptPriority },
): ConditionalInstruction[] {
  const owner = opts?.owner ?? REMINDER_OWNER
  return activeGeneralReminders(registry).map((reminder) => ({
    id: `reminder:${reminder.id}`,
    owner,
    scope: "general",
    label: reminder.title,
    ...(reminder.situation === undefined
      ? {
          purpose: "An instruction that holds in every session.",
          on: SESSION_EVENTS,
        }
      : {
          purpose: `An instruction that is needed when ${reminder.situation}.`,
          ...waitForTriggers(`reminder:${reminder.id}`, reminder.triggers ?? [], `Follow the reminder "${reminder.title}".`),
        }),
    ...formsOrRefusal(() => {
      const refusal = refusalOfReminderSituation(reminder)
      if (refusal) throw new Error(refusal)
      const forms = resolvePromptForms(reminder.forms, `reminder:${reminder.id}`)
      return {
        full: formatReminder(reminder.title, forms.full),
        brief: formatReminder(reminder.title, forms.brief),
        nudge: formatReminder(reminder.title, forms.nudge),
      }
    }),
    priority: reminder.priority ?? opts?.priority ?? REMINDER_PRIORITY,
  }))
}
