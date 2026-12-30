/**
 * The open steps of the possible places of a rule: every file, folder and command for which the project
 * handbook holds neither a quote nor a reason (`SRQ-RIZ-104`).
 *
 * One quote answers a whole section, and a section can hold several rules. A place that the section
 * names and at which no rule shows up is the sign that a rule may be left.
 */
import { join, relative } from "node:path"
import { normalizeTargetScopes } from "../targets/registry.js"
import type { InstructionExample, TargetInstructionSpec } from "../targets/types.js"
import type { OpenStep } from "./check-onboarding.js"
import { explainWriting } from "./check-rule-files.js"
import { toSectionName } from "./find-open-sections.js"
import { findPossiblePlaces, type PossiblePlace, type SectionOfFile } from "./find-possible-places.js"
import { nameIn, type MatchingHandbooks, type RuleFile } from "./list-rule-files.js"
import { toOneLine } from "./to-one-line.js"
import { arrivesFor } from "./try-instruction.js"

/** "a, b and c" */
const LIST = new Intl.ListFormat("en-GB")

/** The conditional instructions that show a rule in the words of its file. */
function listQuotes({ registry, found }: MatchingHandbooks): TargetInstructionSpec[] {
  return found.flatMap(({ id }) =>
    normalizeTargetScopes(registry.targets![id]!).develop.conditionalInstructions.filter(({ quotedFrom }) => quotedFrom !== undefined),
  )
}

/**
 * What an agent does at the place: it runs the command, edits the file, or adds a file to the folder.
 *
 * The folder stands for every file in it, because a rule at a folder does not depend on the name of the file.
 */
function toExample({ command, path }: PossiblePlace): InstructionExample {
  return command !== undefined ? { command } : { path }
}

/** Whether a project handbook says why no rule belongs to the place. */
function hasOwnReason(place: PossiblePlace, projectDir: string, { registry, found }: MatchingHandbooks): boolean {
  return found.some(({ id, dir }) =>
    (registry.targets![id]!.ruleFiles ?? []).some((entry) => {
      if ("file" in entry) return false
      return place.command !== undefined
        ? entry.command !== undefined && toOneLine(entry.command) === place.command
        : entry.path !== undefined && relative(join(dir, entry.path), join(projectDir, place.path)) === ""
    }),
  )
}

/** Whether a project handbook says why it takes no rule from this section, or from the rule files of its folder. */
function hasSectionReason({ file, section }: SectionOfFile, ruleFiles: readonly RuleFile[]): boolean {
  return ruleFiles.some((ruleFile) =>
    ruleFile.file === file && ruleFile.reasons.some(({ folder, section: named }) => folder !== undefined || toSectionName(named) === section),
  )
}

/** Which sections name the place, and what to read again before the answer. */
function explainSections(sections: readonly SectionOfFile[], what: string, nameFile: (file: string) => string): string {
  if (sections.length === 0) return `no section names ${what};`
  const names = sections.map(({ file, section }) => (section === undefined ? `the rule file "${nameFile(file)}"` : `the section "${section}" of "${nameFile(file)}"`))
  if (sections.length > 1) return `${LIST.format(names)} name ${what}; read these sections again and`
  return `${names[0]} names ${what}; read the ${sections[0]!.section === undefined ? "rule file" : "section"} again and`
}

/** Every possible place of a rule at which no quote shows up and for which there is no reason. */
export function findOpenPlaceSteps(
  projectDir: string,
  playbook: string,
  handbooks: MatchingHandbooks,
  ruleFiles: readonly RuleFile[],
  repoRoot: string | null,
): Omit<OpenStep, "next">[] {
  // The last one belongs to the innermost project, which is the one that is checked.
  const handbook = handbooks.found.at(-1)!
  const quotes = listQuotes(handbooks)
  const isAnswered = (place: PossiblePlace) =>
    // No section has to name a command, so the reasons of the sections say nothing about it.
    (place.path !== undefined && place.sections.every((section) => hasSectionReason(section, ruleFiles))) ||
    hasOwnReason(place, projectDir, handbooks) ||
    quotes.some((quote) => arrivesFor(quote, toExample(place), projectDir))
  const nameFile = (file: string) => nameIn(handbook, join(projectDir, file))

  return findPossiblePlaces(projectDir, ruleFiles.map(({ file }) => file), repoRoot).filter((place) => !isAnswered(place)).map((place) => {
    const isFolder = place.path?.endsWith("/")
    const [field, name] = place.command !== undefined ? ["command", place.command] : ["path", nameFile(place.path) + (isFolder ? "/" : "")]
    const what = `this ${place.command !== undefined ? "command" : isFolder ? "folder" : "file"}`
    return {
      step: "place",
      summary: `No rule shows up at ${place.command !== undefined ? "the command " : ""}"${name}".`,
      cause:
        `${explainSections(place.sections, what, nameFile)} add to "ruleFiles" the rule that belongs there, with "${field}": "${name}", ` +
        `or { "${field}": "${name}", "reason": "<why no rule belongs there>" }; ${explainWriting(handbook.id, playbook)}`,
    }
  })
}
