/**
 * The open steps of the rules that would have shown up at many of the last commits and for whose place
 * the project handbook holds no reason (`SRQ-RIZ-106`).
 *
 * A rule belongs to a step of the work. A rule about running a command is often put at the folder in which
 * the command works, and then it shows up at every change there. The commits only choose the rules about
 * which the check asks: they do not show the step of a rule, nor whether the project needs the rule.
 */
import { readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { toPattern } from "../core/names-path.js"
import { normalizeTargetScopes } from "../targets/registry.js"
import type { InstructionExample, TargetInstructionSpec } from "../targets/types.js"
import type { OpenStep } from "./check-onboarding.js"
import { explainWriting, shorten } from "./check-rule-files.js"
import type { ProjectHandbook } from "./find-handbooks.js"
import { findOpenSections } from "./find-open-sections.js"
import { nameIn, type MatchingHandbooks } from "./list-rule-files.js"
import { readAddedLines, readCommits, type AddedLine, type Commit } from "./read-commits.js"
import { arrivesFor } from "./try-instruction.js"

/** Every fifth commit of the last hundred. In a young project the same number is a larger share. */
const ASKED_FROM = 20
const SHOWN_COMMITS = 3
/** Enough signs of a commit id for a large repository. */
const SHOWN_ID_LENGTH = 12

/** "a, b and c" */
const LIST = new Intl.ListFormat("en-GB")

/** A rule in the words of its file, with the path or the text at which it shows up. */
interface PlacedRule {
  readonly handbook: ProjectHandbook
  readonly id: string
  readonly file: string
  readonly quote: string
  readonly place: InstructionExample
}

/** The rules that show up at a path or at a text, and whose place has no reason. No commit records a command. */
function listRulesWithoutReason({ registry, found }: MatchingHandbooks, projectDir: string): PlacedRule[] {
  const toRule = (handbook: ProjectHandbook, spec: TargetInstructionSpec): PlacedRule[] => {
    const { id, quotedFrom: file, example: place, reason, forms } = spec
    if (file === undefined || place === undefined || place.command !== undefined || reason !== undefined) return []
    // A rule that is switched off, or that belongs to another system, shows up nowhere.
    return arrivesFor(spec, place, projectDir) ? [{ handbook, id, file, quote: forms.full, place }] : []
  }
  return found.flatMap((handbook) =>
    normalizeTargetScopes(registry.targets![handbook.id]!).develop.conditionalInstructions.flatMap((spec) => toRule(handbook, spec)),
  )
}

/** The commits at which a rule would have shown up, each with the first file there. */
function findMatchingCommits({ path, text }: InstructionExample, commits: readonly Commit[], lines: readonly AddedLine[]): Map<string, string> {
  const files = new Map<string, string>()
  if (text !== undefined) {
    for (const { commit, file, line } of lines) if (!files.has(commit) && line.includes(text)) files.set(commit, file)
  } else if (path !== undefined) {
    const pattern = toPattern(path)
    for (const commit of commits) {
      const file = commit.files.find((name) => pattern.test(name))
      if (file !== undefined) files.set(commit.id, file)
    }
  }
  return files
}

/** The sections that hold the rule; the file alone when it has no heading, or no longer holds the rule. */
function nameSource({ handbook, file, quote }: PlacedRule): string {
  const path = join(handbook.dir, file)
  const text = statSync(path, { throwIfNoEntry: false })?.isFile() ? readFileSync(path, "utf8") : ""
  const others = findOpenSections(text, [quote], [])
  const sections = findOpenSections(text, [], []).filter((section) => !others.includes(section)).flatMap((section) => section ?? [])
  if (sections.length === 0) return `"${file}"`
  return `the section${sections.length > 1 ? "s" : ""} ${LIST.format(sections.map((section) => `"${section}"`))} of "${file}"`
}

/** What the agent has to find out, and how each of the two answers is written down. */
function explainAnswer(id: string, playbook: string): string {
  return (
    "a rule belongs to one step of the work, such as running a command, changing one kind of file or writing one text, and the commits do not show that step. " +
    "Read the section again and name the step of the rule. " +
    'If only some of the changes at the present place are that step, put the rule into "ruleFiles" with the "command", the "path" or the "text" of the step, in place of the conditional instruction. ' +
    'If every change at the present place is that step, add "reason": "<why every change there needs the rule>" to the rule. ' +
    "Keep the rule in both cases: the number of commits does not say whether the project needs the rule. " +
    `To save the answer, ${explainWriting(id, playbook)}`
  )
}

/** Every rule without a reason that would have shown up at many of the last commits. */
export function findOpenCommitSteps(
  projectDir: string,
  playbook: string,
  handbooks: MatchingHandbooks,
  repoRoot: string | null,
): Omit<OpenStep, "next">[] {
  if (repoRoot === null) return []
  const rules = listRulesWithoutReason(handbooks, projectDir)
  const commits = rules.length > 0 ? readCommits(projectDir) : []
  if (commits.length < ASKED_FROM) return []
  const lines = readAddedLines(projectDir, rules.flatMap(({ place }) => place.text ?? []))

  return rules.flatMap((rule) => {
    const { handbook, id, quote, place } = rule
    const matching = [...findMatchingCommits(place, commits, lines)]
    if (matching.length < ASKED_FROM) return []
    const shown = matching.slice(0, SHOWN_COMMITS).map(([commit, file]) => `"${nameIn(handbook, join(repoRoot, file))}" (${commit.slice(0, SHOWN_ID_LENGTH)})`)
    return [{
      step: "commits" as const,
      summary:
        `The rule "${shorten(quote)}" would have shown up at ${matching.length} of the last ${commits.length} commits, for example at ${LIST.format(shown)}. ` +
        `The rule comes from ${nameSource(rule)}, and the conditional instruction "${id}" shows it at ${place.text !== undefined ? `the text "${place.text}"` : `"${place.path}"`}.`,
      cause: explainAnswer(handbook.id, playbook),
    }]
  })
}
