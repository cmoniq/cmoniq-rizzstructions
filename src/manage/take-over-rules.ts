/**
 * Takes the rules of a project over into its handbook: the entries of `ruleFiles` that
 * `rizzstructions targets set` receives (`SRQ-RIZ-089`).
 *
 * An entry with a quote becomes a conditional instruction. An entry with a reason says why no rule
 * was taken from a section or a folder, and it stays as it is. Every fault is named in one refusal, so
 * that one more call is enough to correct all of them.
 */
import { buildRuleInstruction, type QuotedRule } from "../targets/build-rule-instruction.js"
import type { RuleFileReason, TargetInstructionSpec, TargetSpec } from "../targets/types.js"

const RULE_SHAPE = '{ "file": "AGENTS.md", "quote": "<the rule, word for word>", "path": "<file or folder>" }'
const REASON_SHAPE = '{ "file": "CONTRIBUTING.md", "section": "<the heading>", "reason": "<why none of its rules belongs to a command or a path>" }'
const FIELDS: readonly string[] = ["file", "quote", "command", "path", "section", "reason"]

type Entry = Readonly<Record<string, string>>

/** The path of a rule file as the list of the onboarding names it: relative to the project, with `/`. */
function toProjectPath(written: string): string {
  return written.trim().replaceAll("\\", "/").replace(/^(?:\.\/)+/, "")
}

/** What is wrong with the fields of an entry, or nothing. */
function faultOfFields(raw: unknown): string | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "it is not an object"
  const entry = raw as Record<string, unknown>
  const unknown = Object.keys(entry).filter((name) => !FIELDS.includes(name))
  if (unknown.length > 0) return `it has the unknown field(s) ${unknown.join(", ")}; the fields are ${FIELDS.join(", ")}`
  const wrong = Object.keys(entry).filter((name) => typeof entry[name] !== "string" || !(entry[name] as string).trim())
  if (wrong.length > 0) return `its ${wrong.join(" and its ")} must be a text that is not empty`
  if (entry.file === undefined) return "it names no file"
  const file = toProjectPath(entry.file as string)
  if (/^[./]*$/.test(file) || /^(?:\/|[a-z]:|\.\.\/)/i.test(file)) {
    return `"${entry.file}" is no file or folder inside of the project; write the path relative to the project directory`
  }
  if (entry.quote === undefined && entry.reason === undefined) return "it holds neither a quote nor a reason"
  if (entry.reason !== undefined) {
    const others = ["quote", "command", "path"].filter((name) => entry[name] !== undefined)
    return others.length > 0 ? `it holds a reason together with ${others.join(" and ")}; write one entry for each of them` : undefined
  }
  if (entry.section !== undefined) return "it names a section for a quote; leave the section out, because the check finds the quote in the file"
  if (entry.command !== undefined && entry.path !== undefined) return "it names a command and a path; write one entry for each place"
  if (entry.command === undefined && entry.path === undefined) return "its quote has no place; name the command or the path at which the rule matters"
  return undefined
}

function toReason({ file, section, reason }: Entry): RuleFileReason {
  return { file: toProjectPath(file!), ...(section !== undefined ? { section: section.trim() } : {}), reason: reason!.trim() }
}

function toRule({ file, quote, command, path }: Entry): QuotedRule {
  const stands = { file: toProjectPath(file!), quote: quote!.trim() }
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
  const reasons: RuleFileReason[] = []
  const faults: string[] = []
  entries.forEach((raw, index) => {
    const refuse = (fault: string) => faults.push(`entry ${index + 1}: ${fault}`)
    const fault = faultOfFields(raw)
    if (fault) return void refuse(fault)
    const entry = raw as Entry
    if (entry.reason !== undefined) return void reasons.push(toReason(entry))
    const built = buildRuleInstruction(toRule(entry), takenIds)
    if ("fault" in built) return void refuse(built.fault)
    takenIds.add(built.instruction.id)
    instructions.push(built.instruction)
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
        `    A section without such a rule: ${REASON_SHAPE}\n` +
        `    A folder, or a file without a heading: the same without "section"`,
    }
  }
  const taken = instructions.length > 0 ? addInstructions(spec, instructions) : spec
  return { ok: true, spec: reasons.length > 0 ? { ...taken, ruleFiles: reasons } : taken }
}
