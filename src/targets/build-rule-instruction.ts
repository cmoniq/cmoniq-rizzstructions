/**
 * Builds the conditional instruction of a rule that a project already has (`SRQ-RIZ-089`, `SRQ-RIZ-100`).
 *
 * The agent reads the rule files and decides which rule matters where. It names the file, the rule
 * word for word and one place; the trigger, the example and the three forms follow from that.
 */
import type { PromptCondition } from "../core/prompt.js"
import { commandsRunBy, executedCommandsOf } from "@cmoniq/cmoniq-ide-adapter"
import type { TargetInstructionSpec } from "./types.js"

/** The place at which a rule matters, as a person writes it: a command, a file or folder, or a text that is written. */
export type RulePlace =
  | { readonly command: string; readonly path?: undefined; readonly text?: undefined }
  | { readonly path: string; readonly command?: undefined; readonly text?: undefined }
  | { readonly text: string; readonly command?: undefined; readonly path?: undefined }

/** A rule as it stands in a file of the project. */
export type QuotedRule = { readonly file: string; readonly quote: string } & RulePlace

/** What a place opens with, or why no moment of the work can be recognised by it. */
type FoundPlace = { readonly condition: PromptCondition; readonly place: RulePlace } | { readonly fault: string }

/** Dots that belong to a command itself, such as `./...` of Go or a range `main...HEAD` of git. */
const OWN_DOTS = String.raw`(?<=\/)\.{3}(?!\/)|(?<=\w)\.{3}(?=\w)`
/** A place for the reader to fill in ends the part of a command that can be matched; a quote around it goes with it. */
const GAP = new RegExp(String.raw`(?:(?:\s+|=)["'][^"']*|\s*)(?:[<[{$]|…|(?!${OWN_DOTS})\.{3}).*$`)
/** Options may stand between the words of a command: `git -C docs commit`, `npm install -D vite`. */
const BETWEEN_WORDS = String.raw`\s+(?:-\S+(?:\s+[^-\s]\S*)?\s+)*`
/** Signs that no file name holds; brackets do occur, for example in `app/[slug]/page.tsx`. */
const NOT_IN_A_PATH = /[*?<>]/
/** A home directory is written in many ways, and a tool call names it in full. */
const HOME = /^(?:~|\$HOME|\$\{HOME\})\//

const escapePattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

function findCommand(written: string): FoundPlace {
  const gap = GAP.exec(written)
  const command = (gap ? written.slice(0, gap.index) : written).trim()
  // One command can have two readings (`npx cf deploy`), so the programs count, not the lines.
  const programs = commandsRunBy(command).filter((run) => run.program !== undefined)
  if (programs.length !== 1) {
    return {
      fault: programs.length === 0
        ? `"${written}" names no command; write the command as it is typed, up to the first value that changes`
        : `"${written}" holds ${programs.length} commands; write one entry for each command that needs the rule`,
    }
  }
  // In `git tag v<version>` the gap leaves the last word open.
  const lastWordOpen = gap !== null && !/^\s/.test(gap[0])
  const pattern = executedCommandsOf(command)[0]!.split(/\s+/).map(escapePattern).join(BETWEEN_WORDS)
  return {
    condition: { commandMatches: `(?<![\\w-])${pattern}${lastWordOpen ? "" : "(?!\\S)"}` },
    place: { command },
  }
}

function findPath(written: string): FoundPlace {
  const path = written.replaceAll("\\", "/").replace(/^(?:\.\/)+/, "")
  if (/^[./]*$/.test(path)) {
    return { fault: `"${written}" is no part of the project; a rule that holds everywhere stays in its file` }
  }
  if (NOT_IN_A_PATH.test(path)) {
    return { fault: `"${written}" holds a wildcard or a gap; write the folder or the part that the paths have in common` }
  }
  return { condition: { namesPath: [path.replace(HOME, "")] }, place: { path } }
}

/** The text stays as it is written: a space at its start can tell ` as any` from `has any`. */
function findText(text: string): FoundPlace {
  if (/[\r\n]/.test(text)) {
    return { fault: `the text ${JSON.stringify(text)} holds a line break; write a part of it that stands in one line` }
  }
  return { condition: { addsText: text }, place: { text } }
}

function findPlace(place: RulePlace): FoundPlace {
  if (place.command !== undefined) return findCommand(place.command)
  return place.path !== undefined ? findPath(place.path) : findText(place.text)
}

/** How the instruction speaks about its place, and the moment at which it speaks. */
function describePlace({ command, path, text }: RulePlace, file: string) {
  if (text !== undefined) {
    return {
      on: ["tool.after"] as const,
      label: `Rule of ${file} on the text "${text}"`,
      followUpAction: `You have just written "${text}" into a file. Check it against this rule of \`${file}\`.`,
    }
  }
  return {
    on: ["tool.before"] as const,
    label: `Rule of ${file} ${command !== undefined ? `at ${command}` : `for ${path}`}`,
    followUpAction: `Follow this rule of \`${file}\`.`,
  }
}

const toSlug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")

/** Of two conditional instructions with one id only one would arrive, and two places can give one slug. */
function toFreeId(place: string, taken: ReadonlySet<string>): string {
  // A path in another script has no letters for the slug.
  const id = ["rule", toSlug(place)].filter(Boolean).join("-")
  let free = id
  for (let count = 2; taken.has(free); count += 1) free = `${id}-${count}`
  return free
}

/**
 * The conditional instruction that shows the quote at its place, or the fault of the place.
 *
 * All three forms are the quote: a shortened rule can say the opposite of the rule.
 */
export function buildRuleInstruction(
  rule: QuotedRule,
  takenIds: ReadonlySet<string>,
): { readonly instruction: TargetInstructionSpec } | { readonly fault: string } {
  const found = findPlace(rule)
  if ("fault" in found) return found
  const { place } = found
  const { on, label, followUpAction } = describePlace(place, rule.file)
  return {
    instruction: {
      id: toFreeId(Object.values(place)[0], takenIds),
      label,
      quotedFrom: rule.file,
      on,
      priority: "normal",
      trigger: { when: found.condition, followUpAction },
      example: place,
      until: "step-end",
      forms: { full: rule.quote, brief: rule.quote, nudge: rule.quote },
    },
  }
}
