/**
 * Validation of conditional instructions and playbook-internal path rules (`SRQ-RIZ-047`, `SRQ-RIZ-077`).
 *
 * Extracted from `registry-validation.ts` to keep each registry validator small and focused.
 */
import {
  PROMPT_CONDITIONS,
  refusalOfFollowUpCheck,
  refusalOfSituationCheck,
  refusalOfWindow,
} from "../core/prompt-conditions.js"
import { validatePromptForms } from "../core/prompt.js"
import type { TargetSpec } from "./types.js"

/** The priorities a prompt may carry. */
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
  const misplaced = PROMPT_CONDITIONS.filter((key) => raw[key] !== undefined)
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

/** The fields of an example; together they describe one call with its command, its path and the text it writes. */
const EXAMPLE_FIELDS = ["command", "path", "text"]

function validateInstructionExample(example: unknown, ownerLabel: string): string | undefined {
  if (example === undefined) return undefined
  const shape = 'write { "command": "<command>" }, { "path": "<path>" } or { "text": "<written text>" }.'
  if (!example || typeof example !== "object" || Array.isArray(example)) {
    return `The example of conditional instruction "${ownerLabel}" must be an object; ${shape}`
  }
  const entries = Object.entries(example)
  const unknown = entries.filter(([name]) => !EXAMPLE_FIELDS.includes(name)).map(([name]) => name)
  if (unknown.length > 0) {
    return `The example of conditional instruction "${ownerLabel}" has the unknown field(s) ${unknown.join(", ")}; ${shape}`
  }
  if (entries.length === 0 || entries.some(([, value]) => typeof value !== "string" || !value.trim())) {
    return `The example of conditional instruction "${ownerLabel}" names no command, no path and no text; ${shape}`
  }
  return undefined
}

/**
 * Check the sections of rule files from which a project handbook takes no rule (`SRQ-RIZ-089`), and the
 * files, folders and commands to which no rule belongs (`SRQ-RIZ-104`).
 *
 * A quote does not stand here: `targets set` turns it into a conditional instruction, and in the
 * registry it would never arrive.
 */
export function validateRuleFiles(ruleFiles: unknown, id: string): string | undefined {
  if (ruleFiles === undefined) return undefined
  const isText = (value: unknown) => typeof value === "string" && value.trim() !== ""
  const isReason = (entry: unknown) => {
    const { reason, ...source } = (entry ?? {}) as Record<string, unknown>
    const names = Object.keys(source).sort().join(" ")
    return ["file", "file section", "path", "command"].includes(names) && [reason, ...Object.values(source)].every(isText)
  }
  if (Array.isArray(ruleFiles) && ruleFiles.every(isReason)) return undefined
  return (
    `The ruleFiles of the project handbook "${id}" must be a list of { "file": "<file or folder>", "section": "<the heading, for a file that has one>", "reason": "<why no rule was taken>" }, ` +
    `or of { "path": "<file or folder>", "reason": "<why no rule belongs there>" } and the same with "command" in place of "path". ` +
    `A rule with a quote goes through rizzstructions targets set ${id} --stdin, which builds the conditional instruction.`
  )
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
      return `Invalid priority "${instruction.priority}" on conditional instruction "${ownerLabel}". Valid priorities: ${[...VALID_PRIORITIES].join(", ")}.`
    }
    if (instruction.trigger !== undefined) {
      const triggerError = validateInstructionTrigger(instruction.trigger, ownerLabel)
      if (triggerError) return triggerError
    }
    const windowError = refusalOfWindow(instruction, `the conditional instruction "${ownerLabel}"`)
    if (windowError) return windowError
    const followUpError =
      refusalOfFollowUpCheck(instruction.followUpCheck, `the conditional instruction "${ownerLabel}"`) ??
      refusalOfSituationCheck(instruction.situationCheck, instruction.followUpCheck, `the conditional instruction "${ownerLabel}"`)
    if (followUpError) return followUpError
    const exampleError = validateInstructionExample(instruction.example, ownerLabel)
    if (exampleError) return exampleError
    if (instruction.quotedFrom !== undefined && (typeof instruction.quotedFrom !== "string" || !instruction.quotedFrom.trim())) {
      return `The quotedFrom of conditional instruction "${ownerLabel}" must be the path of the file from which the forms are quoted.`
    }
    if (instruction.reason !== undefined && (typeof instruction.reason !== "string" || !instruction.reason.trim())) {
      return `The reason of conditional instruction "${ownerLabel}" must be a text that says why every change at its place needs the rule.`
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
