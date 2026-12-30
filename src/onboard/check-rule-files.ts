/**
 * The open steps of the rules that a project already has: a section of a rule file without an answer
 * (`SRQ-RIZ-101`), and a quote that its file does not hold (`SRQ-RIZ-098`).
 *
 * The check cannot see that a quote leaves out a second rule of its section, or that a reason is not
 * true. It holds what a program can compare: the words of the quote with the words of the file.
 */
import { readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import type { OpenStep } from "./check-onboarding.js"
import { findOpenSections } from "./find-open-sections.js"
import { listTakenRules, nameIn, type MatchingHandbooks, type RuleFile } from "./list-rule-files.js"
import { toOneLine } from "./to-one-line.js"

/** How much of a quote a summary shows; the project handbook holds the whole text. */
const SHOWN_LENGTH = 100

export function shorten(text: string): string {
  const line = toOneLine(text)
  return line.length > SHOWN_LENGTH ? `${line.slice(0, SHOWN_LENGTH)}…` : line
}

/** How an agent writes an answer into the project handbook. */
export function explainWriting(id: string, playbook: string): string {
  return `give the whole document to rizzstructions targets set ${id} --stdin, which replaces the handbook; the present one is under "${id}" in ${playbook}`
}

/** Every section without a quote or a reason, and every quote that does not occur in its file. */
export function findOpenRuleSteps(
  projectDir: string,
  playbook: string,
  handbooks: MatchingHandbooks,
  ruleFiles: readonly RuleFile[],
  /** Only git can tell which lines an agent wrote, so a text is no place for a rule without it (`SRQ-RIZ-100`). */
  isGitRepo: boolean,
): Omit<OpenStep, "next">[] {
  const text = isGitRepo ? { place: ' or with "text" for a rule about a text that must not be written', places: "a path, a command or a text" } : { place: "", places: "a path or a command" }
  // The last one belongs to the innermost project, which is the one that is checked.
  const handbook = handbooks.found.at(-1)!
  const withoutAnswer = ruleFiles
    .filter(({ reasons }) => reasons.every(({ folder }) => folder === undefined))
    .flatMap(({ file, rules, reasons }) => {
      const path = join(projectDir, file)
      const name = nameIn(handbook, path)
      const open = findOpenSections(readFileSync(path, "utf8"), rules.map(({ quote }) => quote), reasons.map(({ section }) => section))
      return open.map((section) => ({
        step: "section" as const,
        summary: `${section === undefined ? `The rule file "${name}"` : `The section "${section}" of "${name}"`} has neither a quote nor a reason.`,
        cause:
          `the project handbook "${handbook.id}" holds no answer for this text; read the text and add to "ruleFiles" { "file": …, "quote": "<the rule, word for word>", "path": "<file or folder>" } ` +
          `for each rule that an agent can break at one path, the same with "command" for a rule at a command${text.place}, ` +
          `or { "file": …, "section": "<the heading>", "reason": "<why none of its rules belongs to ${text.places}>" }, ` +
          `without "section" for a file without a heading; ${explainWriting(handbook.id, playbook)}`,
      }))
    })
  const notInFile = listTakenRules(handbooks).flatMap((rule) => {
    const path = join(rule.handbook.dir, rule.file)
    const exists = statSync(path, { throwIfNoEntry: false })?.isFile() === true
    if (exists && toOneLine(readFileSync(path, "utf8")).includes(toOneLine(rule.quote))) return []
    return [{
      step: "quote" as const,
      summary: `The quote "${shorten(rule.quote)}" does not occur in "${rule.file}".`,
      cause: exists
        ? `the conditional instruction "${rule.id}" quotes the rule in other words than the file; copy the rule word for word from ${path}, or leave it out when the file no longer holds it; ${explainWriting(rule.handbook.id, playbook)}`
        : `${rule.handbook.dir} has no file "${rule.file}", and the conditional instruction "${rule.id}" quotes a rule from it; name the file that holds the rule now, or leave the rule out; ${explainWriting(rule.handbook.id, playbook)}`,
    }]
  })
  return [...withoutAnswer, ...notInFile]
}
