/**
 * Takes the rules of a project over into its handbook: the entries of `ruleFiles` that
 * `rizzstructions targets set` receives (`SRQ-RIZ-089`, `SRQ-RIZ-100`, `SRQ-RIZ-104`, `SRQ-RIZ-105`, `SRQ-RIZ-107`).
 *
 * An entry with a quote becomes a conditional instruction; a quote that is cut off grows to its whole
 * sentences, and a reason beside it says why every change at the place needs the rule. An entry with a
 * reason alone says why no rule was taken from a section or a folder of rule files, or why no rule belongs
 * to a path or a command, and it stays as it is. Every fault is named in one refusal, so that one more call
 * is enough to correct all of them.
 */
import { extendQuote } from "../onboard/extend-quote.js"
import { buildRuleInstruction, type QuotedRule } from "../targets/build-rule-instruction.js"
import type { PlaceReason, RuleFileReason, TargetInstructionSpec, TargetSpec } from "../targets/types.js"
import { readRuleFile } from "./read-rule-file.js"

const RULE_SHAPE = '{ "file": "AGENTS.md", "quote": "<the rule, word for word>", "path": "<file or folder>" }'
const REASON_SHAPE = '{ "file": "CONTRIBUTING.md", "section": "<the heading>", "reason": "<why none of its rules belongs to a command, a path or a text>" }'
const PLACE_REASON_SHAPE = '{ "path": "<file or folder>", "reason": "<why no rule belongs there>" }'
/** The places a rule can have. An entry names exactly one of them. */
const PLACES = ["command", "path", "text"] as const
const FIELDS: readonly string[] = ["file", "quote", ...PLACES, "section", "reason"]

type Entry = Readonly<Record<string, string>>

/** The path of a rule file as the list of the onboarding names it: relative to the project, with `/`. */
function toProjectPath(written: string): string {
  return written.trim().replaceAll("\\", "/").replace(/^(?:\.\/)+/, "")
}

/** What is wrong with a path that has to lie inside of the project, or nothing. */
function faultOfPath(written: string): string | undefined {
  const path = toProjectPath(written)
  return /^[./]*$/.test(path) || /^(?:\/|[a-z]:|\.\.\/)/i.test(path)
    ? `"${written}" is no file or folder inside of the project; write the path relative to the project directory`
    : undefined
}

/** What is wrong with a reason that names no rule file, or nothing. */
function faultOfPlaceReason({ command, path, text }: Record<string, unknown>): string | undefined {
  if (text !== undefined) return "it holds a reason for a text; write the reason for the section, the path or the command"
  if (command !== undefined && path !== undefined) return "it names a command and a path; write one entry for each place"
  if (command === undefined && path === undefined) return "its reason names no file, no path and no command"
  return path !== undefined ? faultOfPath(path as string) : undefined
}

/** What is wrong with the fields of an entry, or nothing. */
function faultOfFields(raw: unknown): string | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "it is not an object"
  const entry = raw as Record<string, unknown>
  const unknown = Object.keys(entry).filter((name) => !FIELDS.includes(name))
  if (unknown.length > 0) return `it has the unknown field(s) ${unknown.join(", ")}; the fields are ${FIELDS.join(", ")}`
  const wrong = Object.keys(entry).filter((name) => typeof entry[name] !== "string" || !(entry[name] as string).trim())
  if (wrong.length > 0) return `its ${wrong.join(" and its ")} must be a text that is not empty`
  if (entry.file === undefined) {
    return entry.reason !== undefined && entry.quote === undefined && entry.section === undefined ? faultOfPlaceReason(entry) : "it names no file"
  }
  const fault = faultOfPath(entry.file as string)
  if (fault) return fault
  if (entry.quote === undefined && entry.reason === undefined) return "it holds neither a quote nor a reason"
  if (entry.quote === undefined) {
    const others = PLACES.filter((name) => entry[name] !== undefined)
    return others.length > 0 ? `it holds a reason together with ${others.join(" and ")}; write one entry for each of them` : undefined
  }
  if (entry.section !== undefined) return "it names a section for a quote; leave the section out, because the check finds the quote in the file"
  const places = PLACES.filter((name) => entry[name] !== undefined)
  if (places.length === 0) return "its quote has no place; name the command, the path or the written text at which the rule matters"
  if (places.length === 1) return undefined
  const named = `it names a ${places.join(" and a ")}`
  return places.includes("text") && places.includes("path")
    ? `${named}; write only the path when the text is forbidden only there, and otherwise one entry for each place`
    : `${named}; write one entry for each place`
}

function toReason({ file, section, command, path, reason: written }: Entry): RuleFileReason | PlaceReason {
  const reason = written!.trim()
  if (command !== undefined) return { command: command.trim(), reason }
  if (path !== undefined) return { path: toProjectPath(path), reason }
  return { file: toProjectPath(file!), ...(section !== undefined ? { section: section.trim() } : {}), reason }
}

function toRule({ file: written, quote, command, path, text }: Entry, spec: TargetSpec): QuotedRule {
  const file = toProjectPath(written!)
  const stands = { file, quote: extendQuote(readRuleFile(spec, file) ?? "", quote!.trim()) }
  if (text !== undefined) return { ...stands, text }
  return command !== undefined ? { ...stands, command: command.trim() } : { ...stands, path: path!.trim() }
}

/** Adds the conditional instructions to the list that counts: the one of `develop`, when that scope has its own. */
function addInstructions(spec: TargetSpec, instructions: readonly TargetInstructionSpec[]): TargetSpec {
  const develop = spec.scopes?.develop
  if (!develop?.conditionalInstructions) {
    return { ...spec, conditionalInstructions: [...(spec.conditionalInstructions ?? []), ...instructions] }
  }
  const conditionalInstructions = [...develop.conditionalInstructions, ...instructions]
  return { ...spec, scopes: { ...spec.scopes, develop: { ...develop, conditionalInstructions } } }
}

/** The handbook with its rules taken over, or the refusal that names every entry that cannot be used. */
export function takeOverRules(
  id: string,
  spec: TargetSpec,
  ruleFiles: unknown,
): { readonly ok: true; readonly spec: TargetSpec } | { readonly ok: false; readonly error: string } {
  if (ruleFiles === undefined) return { ok: true, spec }
  const entries: readonly unknown[] = Array.isArray(ruleFiles) ? ruleFiles : [ruleFiles]
  const current = spec.scopes?.develop?.conditionalInstructions ?? spec.conditionalInstructions ?? []
  const takenIds = new Set(current.map((instruction) => instruction.id))
  const instructions: TargetInstructionSpec[] = []
  const reasons: (RuleFileReason | PlaceReason)[] = []
  const faults: string[] = []
  entries.forEach((raw, index) => {
    const refuse = (fault: string) => faults.push(`entry ${index + 1}: ${fault}`)
    const fault = faultOfFields(raw)
    if (fault) return void refuse(fault)
    const entry = raw as Entry
    if (entry.quote === undefined) return void reasons.push(toReason(entry))
    const built = buildRuleInstruction(toRule(entry, spec), takenIds)
    if ("fault" in built) return void refuse(built.fault)
    takenIds.add(built.instruction.id)
    instructions.push({ ...built.instruction, ...(entry.reason !== undefined ? { reason: entry.reason.trim() } : {}) })
  })
  if (faults.length > 0) {
    return {
      ok: false,
      error:
        `REFUSED: the project handbook "${id}" was not written: ${faults.length} of ${entries.length} entries in "ruleFiles" cannot be used.\n` +
        faults.map((fault) => `  ${fault}\n`).join("") +
        `  The way out: correct the entries and run rizzstructions targets set ${id} --stdin with the whole document again.\n` +
        `    A rule at a file or a folder: ${RULE_SHAPE}\n` +
        `    A rule at a command: the same with "command" in place of "path"\n` +
        `    A rule about a text that must not be written: the same with "text" in place of "path"\n` +
        `    A rule that every change at its place needs: the same with one more field "reason": "<why>"\n` +
        `    A section without such a rule: ${REASON_SHAPE}\n` +
        `    A folder, or a file without a heading: the same without "section"\n` +
        `    A file or a folder where no rule belongs: ${PLACE_REASON_SHAPE}\n` +
        `    A command where no rule belongs: the same with "command" in place of "path"`,
    }
  }
  const taken = instructions.length > 0 ? addInstructions(spec, instructions) : spec
  return { ok: true, spec: reasons.length > 0 ? { ...taken, ruleFiles: reasons } : taken }
}
