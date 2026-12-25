import { focusAllowsScope } from "../core/focus.js"
import { formsOrRefusal, resolvePromptForms, type PromptPriority } from "../core/prompt.js"
import type { ConditionalInstruction } from "../core/types.js"
import type { GeneralReminderSpec, TargetRegistry } from "./types.js"

/** The owner of the prompts of the general layer. */
export const REMINDER_OWNER = "rizzstructions"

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
 * Every reminder is a prompt of its own: it has its three forms, its priority and its cadence, so
 * that the attention budget can share it with the other prompts of the session.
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
    purpose: "An instruction that holds in every session.",
    on: ["prompt", "tool.after", "compaction"],
    ...formsOrRefusal(() => {
      const forms = resolvePromptForms(reminder.forms, `reminder:${reminder.id}`)
      return {
        full: formatReminder(reminder.title, forms.full),
        brief: formatReminder(reminder.title, forms.brief),
        nudge: formatReminder(reminder.title, forms.nudge),
      }
    }),
    when: (ctx) => focusAllowsScope(ctx, `reminder:${reminder.id}`),
    priority: reminder.priority ?? opts?.priority ?? REMINDER_PRIORITY,
    cadence: { kind: "budgeted" },
  }))
}
