/**
 * Validation of conditional instructions and playbook-internal path rules (`SRQ-RIZ-047`, `SRQ-RIZ-077`).
 *
 * Extracted from `registry-validation.ts` to keep each registry validator small and focused.
 */
import { validatePromptForms } from "../core/prompt.js"
import type { TargetSpec } from "./types.js"

/** The priorities a prompt may carry: the names the attention budget knows. */
export const VALID_PRIORITIES = new Set(["critical", "high", "normal", "low"])

/** Canonical built-in instruction events spoken by the rizzstructions engine. */
const VALID_INSTRUCTION_EVENTS = new Set([
  "session.created",
  "prompt",
  "context",
  "compaction",
  "compaction.before",
  "tool.before",
  "tool.after",
  "turn.ended",
  "idle",
  "session.deleted",
])

/** Common CLI-moment aliases mistakenly written in `on` instead of canonical engine events. */
const NON_CANONICAL_EVENT_HINTS: Readonly<Record<string, string>> = {
  "pre-tool": "tool.before",
  "post-tool": "tool.after",
  "session-created": "session.created",
  "session-deleted": "session.deleted",
  "compaction-before": "compaction.before",
}

/** Predicate keys that belong inside `trigger.when`, never directly on `trigger`. */
const TRIGGER_CONDITION_KEYS = [
  "tools",
  "pathContains",
  "commandMatches",
  "outputMatches",
  "promptMatches",
  "contractPhases",
] as const

/** Playbook-internal file paths that live in rizzstructions config, not the user's repository. */
const PLAYBOOK_INTERNAL_PATH_PATTERN =
  /(?:^|[\s`"'(])((?:targets|domains|general)\/[a-z0-9][a-z0-9._-]*\/(?:AGENTS|USE)\.md|(?:~|\$HOME)?\/?\.config\/rizzstructions\/[^\s`"')]+)/i

/** Reject playbook-internal paths inside prompt text so agents never search the repo for config files. */
export function validateNoPlaybookPaths(text: string | undefined, fieldLabel: string): string | undefined {
  if (typeof text !== "string") return undefined
  const match = PLAYBOOK_INTERNAL_PATH_PATTERN.exec(text)
  if (!match) return undefined
  return (
    `${fieldLabel} must not reference playbook-internal path "${match[1]}"; ` +
    "write self-contained imperatives instead (rizzstructions delivers handbook rules directly)."
  )
}

/** Check full/brief/nudge forms of a reminder or conditional instruction for playbook-internal paths. */
export function validateFormPlaybookPaths(
  forms: { readonly full?: string; readonly brief?: string; readonly nudge?: string } | undefined,
  ownerLabel: string,
): string | undefined {
  if (!forms) return undefined
  return (
    validateNoPlaybookPaths(forms.full, `full form of ${ownerLabel}`) ??
    validateNoPlaybookPaths(forms.brief, `brief form of ${ownerLabel}`) ??
    validateNoPlaybookPaths(forms.nudge, `nudge form of ${ownerLabel}`)
  )
}

function validateInstructionEvents(on: unknown, ownerLabel: string): string | undefined {
  const list = typeof on === "string" ? [on] : Array.isArray(on) ? on : undefined
  if (!list || list.length === 0) {
    return `Conditional instruction "${ownerLabel}" must define "on" as a non-empty event name or array of event names (e.g. "prompt", "tool.before", "tool.after").`
  }
  for (const ev of list) {
    if (typeof ev !== "string" || !ev.trim()) {
      return `Conditional instruction "${ownerLabel}" has an empty or non-string "on" event.`
    }
    const hint = NON_CANONICAL_EVENT_HINTS[ev]
    if (hint) {
      return `Conditional instruction "${ownerLabel}" uses non-canonical event "${ev}"; use "${hint}" instead.`
    }
    if (!VALID_INSTRUCTION_EVENTS.has(ev)) {
      return `Conditional instruction "${ownerLabel}" uses unknown event "${ev}". Valid events: ${[...VALID_INSTRUCTION_EVENTS].join(", ")}.`
    }
  }
  return undefined
}

function validateInstructionTrigger(trigger: unknown, ownerLabel: string): string | undefined {
  if (!trigger || typeof trigger !== "object" || Array.isArray(trigger)) {
    return `The trigger of conditional instruction "${ownerLabel}" must be an object with { when, followUpAction }.`
  }
  const raw = trigger as Record<string, unknown>
  if (typeof raw.followUpAction !== "string" || !raw.followUpAction.trim()) {
    return `The trigger of conditional instruction "${ownerLabel}" requires a follow-up action.`
  }
  const misplaced = TRIGGER_CONDITION_KEYS.filter((key) => raw[key] !== undefined)
  if (misplaced.length > 0) {
    return (
      `The trigger of conditional instruction "${ownerLabel}" puts ${misplaced.join(", ")} directly on trigger; ` +
      'nest match predicates inside trigger.when (e.g. { "when": { "tools": [...], "pathContains": [...] }, "followUpAction": "..." }).'
    )
  }
  if (!raw.when || typeof raw.when !== "object" || Array.isArray(raw.when)) {
    return `The trigger of conditional instruction "${ownerLabel}" requires a "trigger.when" condition object.`
  }
  return undefined
}

/** Check the conditional instructions of one scope (`general`, `<target>`, `<target>:<scope>`, or `<domain>`). */
export function validateInstructions(
  instructions: TargetSpec["conditionalInstructions"],
  idPrefix: string,
): string | undefined {
  for (const instruction of instructions ?? []) {
    if (!instruction.id?.trim() || !instruction.label?.trim()) {
      return `Conditional instruction on target "${idPrefix}" requires both id and label.`
    }
    const ownerLabel = `${idPrefix}:${instruction.id}`
    const eventError = validateInstructionEvents(instruction.on, ownerLabel)
    if (eventError) return eventError
    if (instruction.priority !== undefined && !VALID_PRIORITIES.has(instruction.priority)) {
      return `Invalid priority "${instruction.priority}" on conditional instruction "${ownerLabel}".`
    }
    if (instruction.cadence?.kind === "every-n" && !(Number(instruction.cadence.n) > 0)) {
      return `The every-n cadence of conditional instruction "${ownerLabel}" needs an interval above zero.`
    }
    if (instruction.trigger !== undefined) {
      const triggerError = validateInstructionTrigger(instruction.trigger, ownerLabel)
      if (triggerError) return triggerError
    }
    if (instruction.enabled !== false) {
      const missing = validatePromptForms(instruction.forms)
      if (missing.length > 0) {
        return `Enabled conditional instruction "${ownerLabel}" is missing required form(s): ${missing.join(", ")}.`
      }
      const pathError = validateFormPlaybookPaths(instruction.forms, `conditional instruction "${ownerLabel}"`)
      if (pathError) return pathError
    }
  }
  return undefined
}
