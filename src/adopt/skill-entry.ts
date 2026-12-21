/**
 * The entry of the registry that describes an adopted skill.
 *
 * The entry says how the skill is served: its priority against the other skills of the
 * session, the conditions under which it is needed and the two forms that the body of the
 * file does not answer.
 */
import { ADOPT_VALUE_FLAGS, tokenize } from "../cli-levels.js"
import { PROMPT_PRIORITIES } from "../core/prompt.js"
import {
  DEFAULT_SKILL_PRIORITY,
  type SkillPriority,
  type SkillRegistryEntry,
  type SkillTrigger,
} from "../skills/types.js"
import type { NativeSkill } from "./find-native-skill.js"

/** The entry of the registry, or the refusal that says why there is none. */
export type SkillEntryRead =
  | { readonly ok: true; readonly entry: SkillRegistryEntry; readonly brief: string }
  | { readonly ok: false; readonly error: string }

/** The fields of a trigger that hold a list of words. */
const TRIGGER_WORD_FIELDS: readonly string[] = ["tools", "pathContains"]

/** The fields of a trigger that hold a pattern. */
const TRIGGER_PATTERN_FIELDS: readonly string[] = ["commandMatches", "outputMatches", "promptMatches"]

/** Every field a trigger may carry: the registry knows no other one. */
const TRIGGER_FIELDS: readonly string[] = [...TRIGGER_WORD_FIELDS, ...TRIGGER_PATTERN_FIELDS]

/** A trigger the registry accepts: the way out of a broken trigger names one. */
const TRIGGER_EXAMPLE = '{"promptMatches": "..."}'

/** The nearest match of a trigger that is no trigger: an example the registry accepts. */
const EXAMPLE_LINE = `a trigger the registry accepts: ${TRIGGER_EXAMPLE} or [{"tools": ["edit"]}]`

/**
 * The entry of an adopted skill, read from the command line and from the file.
 *
 * The brief comes from `--brief` or from the description of the file. The nudge comes from
 * `--nudge` or from the brief: the registry holds no skill without all three forms
 * (SRQ-RIZ-044), and the description of a skill is its nudge.
 */
export function readSkillEntry(id: string, native: NativeSkill, args: readonly string[]): SkillEntryRead {
  const briefFlag = readFlagValue(args, "--brief", id, native.path)
  if (!briefFlag.ok) return briefFlag
  const brief = (briefFlag.value ?? native.description).trim()
  if (!brief) {
    return { ok: false, error: missingFormRefusal("brief", brief, "--brief", id, native.path) }
  }
  const nudgeFlag = readFlagValue(args, "--nudge", id, native.path)
  if (!nudgeFlag.ok) return nudgeFlag
  const nudge = (nudgeFlag.value ?? brief).trim()
  if (!nudge) {
    return { ok: false, error: missingFormRefusal("nudge", nudge, "--nudge", id, native.path) }
  }
  const priority = readPriority(args, id, native.path)
  if (!priority.ok) return priority
  const triggers = readTriggers(args, id, native.path)
  if (!triggers.ok) return triggers
  return {
    ok: true,
    brief,
    entry: {
      brief,
      nudge,
      priority: priority.priority,
      ...(triggers.triggers ? { triggers: triggers.triggers } : {}),
    },
  }
}

/**
 * The priority of the skill: the flag, or the middle of the road.
 *
 * The flag is refused when it names no priority of a skill: a priority the budget does not
 * know would pace the skill against nothing.
 */
function readPriority(
  args: readonly string[],
  id: string,
  path: string,
): { ok: true; priority: SkillPriority } | { ok: false; error: string } {
  const flag = readFlagValue(args, "--priority", id, path)
  if (!flag.ok) return flag
  const raw = flag.value
  if (raw === undefined) return { ok: true, priority: DEFAULT_SKILL_PRIORITY }
  const priority = PROMPT_PRIORITIES.find((name) => name === raw)
  if (!priority) {
    return {
      ok: false,
      error:
        `REFUSED: the skill was not taken: its priority is not a priority of a skill.\n` +
        `  The priority was: ${quoted(raw)}\n` +
        `  the priorities of a skill: ${PROMPT_PRIORITIES.join(", ")}\n` +
        `  The way out: ${adoptCommand(path)} --priority <priority>.`,
    }
  }
  return { ok: true, priority }
}

/**
 * The conditions under which the skill is needed: the flag, parsed as JSON.
 *
 * A trigger that the registry would not accept is refused with the value that was read:
 * the reader has to see what the command line said to fix it.
 */
function readTriggers(
  args: readonly string[],
  id: string,
  path: string,
): { ok: true; triggers?: SkillTrigger[] } | { ok: false; error: string } {
  const flag = readFlagValue(args, "--trigger", id, path)
  if (!flag.ok) return flag
  const raw = flag.value
  if (raw === undefined) return { ok: true }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (err) {
    return {
      ok: false,
      error: triggerRefusal(
        "its trigger is not JSON.",
        id,
        raw,
        path,
        EXAMPLE_LINE,
        err instanceof Error ? err.message : String(err),
      ),
    }
  }
  const list = Array.isArray(parsed) ? parsed : [parsed]
  if (list.length === 0) {
    return { ok: false, error: triggerRefusal("its trigger is an empty list.", id, raw, path, EXAMPLE_LINE) }
  }
  const triggers: SkillTrigger[] = []
  for (const item of list) {
    if (!isFieldMap(item)) {
      const verdict = Array.isArray(parsed)
        ? "one of the triggers in its list is not an object."
        : "its trigger is neither an object nor a list of objects."
      return { ok: false, error: triggerRefusal(verdict, id, raw, path, EXAMPLE_LINE) }
    }
    const trouble = triggerTrouble(item)
    if (trouble !== undefined) {
      return {
        ok: false,
        error: triggerRefusal(
          "its trigger is not a trigger of a skill.",
          id,
          raw,
          path,
          `the fields of a trigger: ${fieldsOfTrigger()}`,
          trouble,
        ),
      }
    }
    triggers.push(toSkillTrigger(item))
  }
  return { ok: true, triggers }
}

/**
 * The value of a flag of the command line, or the refusal that the flag carries none.
 *
 * A flag without a value is refused: the reader wrote the flag, and a default in its
 * place would hide what was written.
 */
function readFlagValue(
  args: readonly string[],
  name: string,
  id: string,
  path: string,
): { ok: true; value: string | undefined } | { ok: false; error: string } {
  const tokens = tokenize(args, ADOPT_VALUE_FLAGS)
  const at = tokens.findIndex((token) => token.kind === "flag" && token.text === name)
  if (at < 0) return { ok: true, value: undefined }
  const value = tokens[at + 1]
  if (!value || value.kind !== "value") {
    return {
      ok: false,
      error:
        `REFUSED: the skill was not taken: the flag ${name} carries no value.\n` +
        `  The skill was: ${quoted(id)}\n` +
        `  the skill file was: ${quoted(path)}\n` +
        `  The way out: ${adoptCommand(path)} ${name} <value>.`,
    }
  }
  return { ok: true, value: value.text }
}

/**
 * The trouble with a trigger, or the note that the registry accepts it.
 *
 * A trigger names the conditions under which a skill is needed: the fields it may carry
 * and their kinds are the ones of the registry, so a trigger with another field is not a
 * trigger of a skill.
 */
function triggerTrouble(trigger: Record<string, unknown>): string | undefined {
  for (const field of Object.keys(trigger)) {
    if (!TRIGGER_FIELDS.includes(field)) return `the field "${field}" is not a field of a trigger`
  }
  for (const field of TRIGGER_WORD_FIELDS) {
    const value = trigger[field]
    if (value !== undefined && !isWordList(value)) {
      return `the field "${field}" is not a list of words`
    }
  }
  for (const field of TRIGGER_PATTERN_FIELDS) {
    const value = trigger[field]
    if (value !== undefined && typeof value !== "string") {
      return `the field "${field}" is not a pattern`
    }
  }
  return undefined
}

/** The trigger the fields describe: the words and the patterns the registry knows. */
function toSkillTrigger(trigger: Record<string, unknown>): SkillTrigger {
  const tools = trigger["tools"]
  const pathContains = trigger["pathContains"]
  const commandMatches = trigger["commandMatches"]
  const outputMatches = trigger["outputMatches"]
  const promptMatches = trigger["promptMatches"]
  return {
    ...(isWordList(tools) ? { tools } : {}),
    ...(isWordList(pathContains) ? { pathContains } : {}),
    ...(typeof commandMatches === "string" ? { commandMatches } : {}),
    ...(typeof outputMatches === "string" ? { outputMatches } : {}),
    ...(typeof promptMatches === "string" ? { promptMatches } : {}),
  }
}

/** The refusal of a trigger that the registry would not accept, with the value that broke it. */
function triggerRefusal(
  verdict: string,
  id: string,
  raw: string,
  path: string,
  nearest: string,
  cause?: string,
): string {
  return (
    `REFUSED: the skill was not taken: ${verdict}\n` +
    `  The skill was: ${quoted(id)}\n` +
    `  The trigger was: ${quoted(raw)}\n` +
    (cause === undefined ? "" : `  The cause was: ${cause}\n`) +
    `  ${nearest}\n` +
    `  The way out: ${adoptCommand(path)} --trigger '${TRIGGER_EXAMPLE}'.`
  )
}

/** The refusal of a skill that has no brief or no nudge: the form the registry needs. */
function missingFormRefusal(
  form: string,
  value: string,
  flag: string,
  id: string,
  path: string,
): string {
  return (
    `REFUSED: the skill was not taken: it has no ${form}.\n` +
    `  The skill was: ${quoted(id)}\n` +
    `  The ${form} was: ${quoted(value)}\n` +
    `  the skill file was: ${quoted(path)}\n` +
    `  The way out: ${adoptCommand(path)} ${flag} "<the ${form} of the skill>".`
  )
}

/** The fields of a trigger and what they hold: the nearest match of a broken trigger. */
function fieldsOfTrigger(): string {
  return `${TRIGGER_WORD_FIELDS.join(", ")} (lists of words), ${TRIGGER_PATTERN_FIELDS.join(", ")} (patterns)`
}

/**
 * The command that adopts the skill again, with the file that was read.
 *
 * The way out names the file the command really has, so that the reader can run it as it
 * is written.
 */
function adoptCommand(path: string): string {
  return `rizzstructions adopt ${quoted(path)}`
}

/** The value as the reader gave it, in quotes so that spaces and quotes stay readable. */
function quoted(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`
}

/** Whether the value is an object with named fields. */
function isFieldMap(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Whether the value is a list of words. */
function isWordList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((word) => typeof word === "string")
}
