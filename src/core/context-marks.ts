import { randomBytes } from "node:crypto"

/**
 * The marks of the context: the lines that tell an agent what a piece of its context is.
 *
 * Every tool of the ecosystem writes the same marks, so that a reader of a context can tell
 * the sections apart and can name one of them by its id. The wording is the one of
 * SRQ-HRN-101.
 */

/** The prefix every mark of the context carries. */
export const MARK_PREFIX = "Informative note to all agents:"

/** The name of the tool that writes the marks. */
export const MARK_TOOL = "rizzstructions"

/** The number of hexadecimal digits the id of a mark carries. */
const MARK_ID_DIGITS = 12

/** A fresh id of a context section — no other mark carries it. */
export function newMarkId(): string {
  return `cmon-${MARK_TOOL}-${randomBytes(MARK_ID_DIGITS / 2).toString("hex")}`
}

/** The start anchor of a context section: it names the kind, the origin and the id of the section. */
export function startAnchorText(section: { kind: string; origin: string; id: string }): string {
  return `${MARK_PREFIX} section ${section.kind} ${section.origin} ${section.id}`
}

/** The end anchor of a context section: it names the id of the section it closes. */
export function endAnchorText(id: string): string {
  return `${MARK_PREFIX} end ${id}`
}

/** A context section that was read back from a text. */
export interface ParsedContextSection {
  /** The kind of the section. */
  readonly kind: string
  /** The id of the origin of the section. */
  readonly origin: string
  /** The id of the section. */
  readonly id: string
}

/** Compact SRQ-HRN-101 anchors. */
const COMPACT_START_ANCHOR = new RegExp(`^${MARK_PREFIX} section (\\S+) (\\S+) (\\S+)(?: in \\S+)?$`)
const COMPACT_END_ANCHOR = new RegExp(`^${MARK_PREFIX} end (\\S+)$`)

/** Legacy verbose SRQ-HRN-101 anchors (retained for backwards-compatible parsing and stripping). */
const LEGACY_START_ANCHOR = new RegExp(
  `${MARK_PREFIX} This is the start of a context section that holds the (\\S+) of (\\S+) within your context: (\\S+)\\.`,
)
const LEGACY_END_ANCHOR = new RegExp(
  `${MARK_PREFIX} This is the end of the context section (\\S+)\\.`,
)

/** Remove start/end context-section anchor lines for IDEs that do not route through squirrelevant. */
export function stripContextMarks(text: string): string {
  return text
    .split("\n")
    .filter(
      (line) =>
        !COMPACT_START_ANCHOR.test(line) &&
        !COMPACT_END_ANCHOR.test(line) &&
        !LEGACY_START_ANCHOR.test(line) &&
        !LEGACY_END_ANCHOR.test(line),
    )
    .join("\n")
    .trim()
}

/** The context sections a text carries, in the order they stand in it. */
export function parseContextSections(text: string): ParsedContextSection[] {
  const sections: ParsedContextSection[] = []
  for (const line of text.split("\n")) {
    const match = COMPACT_START_ANCHOR.exec(line) ?? LEGACY_START_ANCHOR.exec(line)
    if (!match) continue
    sections.push({ kind: match[1], origin: match[2], id: match[3] })
  }
  return sections
}
