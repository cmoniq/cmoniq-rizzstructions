/**
 * Reads the sections of a rule file, and finds the ones that the project handbook does not answer yet
 * (`SRQ-RIZ-101`).
 *
 * A section is the text from one Markdown heading to the next one of any level. A heading without a
 * text is no section, the text before the first heading belongs to the first heading, and headings
 * with the same name are one section.
 *
 * A heading that is overlooked hides its section, and the onboarding would look finished. So a doubt
 * is decided for the heading: a comment without an end, for example, hides nothing.
 */
import { toOneLine } from "./to-one-line.js"

/** The heading of a section; undefined for the one section of a file without a heading. */
export type SectionName = string | undefined

/** What a reader sees in a line: a text, a line of a code block, or nothing. */
type LineKind = "text" | "code" | "nothing"

/** A section with the lines that a reader sees in it, the heading included. */
export interface Section {
  readonly section: SectionName
  /** The lines outside of code blocks. */
  readonly text: readonly string[]
  /** The lines of the code blocks. */
  readonly code: readonly string[]
}

/** The lines from one heading to the next, the heading included. */
interface Piece {
  readonly section: SectionName
  readonly lines: string[]
  readonly text: string[]
  readonly code: string[]
  hasText: boolean
}

/** The start of a code block, also behind the sign of a list item; "```make``` builds it" is a text. */
const FENCE = /^\s*(?:(?:[-*+]|\d+[.)])\s+)*(`{3,}(?=[^`]*$)|~{3,})/
const COMMENT = /<!--.*?-->/g
const COMMENT_START = /^\s*<!--/
const COMMENT_END = "-->"
const SIGNED_HEADING = /^ {0,3}#{1,6}[ \t]+\S/
const UNDERLINE = /^ {0,3}(?:=+|-+)\s*$/
/** A line of signs alone: across the page, or below a heading. */
const LINE_OF_SIGNS = /^[\s*_=-]+$/
/** The start of an indented code line, a list item, a quotation, a table row or HTML; no line below makes it a heading. */
const NO_PARAGRAPH = /^(?: {4}|\t| {0,3}(?:[-*+]\s|\d+[.)]\s|[>|<]))/
const WORD = /[\p{L}\p{N}]/u

/** The name of a heading, without its signs and comments. */
function toName(heading: string): string {
  return toOneLine(heading.replace(COMMENT, " ")).replace(/^#{1,6} /, "").replace(/ #+$/, "")
}

/** The section that a reason names, in the form in which the sections of a file are named. */
export function toSectionName(written: SectionName): SectionName {
  return written === undefined ? undefined : toName(written)
}

/** The number of lines in the block of settings at the top of a file: `---`, a first key, and `---` again. */
function countFrontMatter(lines: readonly string[]): number {
  if (lines[0]!.trimEnd() !== "---" || !/^[\w-]+\s*:/.test(lines[1] ?? "")) return 0
  return lines.findIndex((line, index) => index > 0 && line.trimEnd() === "---") + 1
}

/** What a reader sees in each line of a rule file. */
export function readLineKinds(lines: readonly string[]): LineKind[] {
  const frontMatter = countFrontMatter(lines)
  const lastCommentEnd = lines.map((line) => line.includes(COMMENT_END)).lastIndexOf(true)
  let fence: string | undefined
  let inComment = false
  return lines.map((line, index) => {
    if (index < frontMatter) return "nothing"
    if (fence !== undefined) {
      const signs = line.trim()
      if (signs.length >= fence.length && signs === fence[0]!.repeat(signs.length)) fence = undefined
      return "code"
    }
    const seen = (inComment ? `<!--${line}` : line).replace(COMMENT, "")
    inComment = COMMENT_START.test(seen) && index < lastCommentEnd
    if (inComment || seen.trim() === "") return "nothing"
    fence = FENCE.exec(line)?.[1]
    return fence === undefined ? "text" : "code"
  })
}

/** The name of the heading in each line; two lines of text above an underline are a paragraph with a line across the page. */
function readHeadings(lines: readonly string[], kinds: readonly LineKind[]): SectionName[] {
  let startsParagraph = true
  return lines.map((line, index) => {
    const isText = kinds[index] === "text"
    const isUnderlined =
      startsParagraph && !NO_PARAGRAPH.test(line) && !LINE_OF_SIGNS.test(line) && kinds[index + 1] === "text" && UNDERLINE.test(lines[index + 1]!)
    const heading = isText && (SIGNED_HEADING.test(line) || isUnderlined) ? toName(line) : undefined
    startsParagraph = !isText || heading !== undefined || LINE_OF_SIGNS.test(line)
    return heading
  })
}

const startPiece = (section: SectionName): Piece => ({ section, lines: [], text: [], code: [], hasText: false })

function splitAtHeadings(text: string): Piece[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/)
  const kinds = readLineKinds(lines)
  const headings = readHeadings(lines, kinds)
  const pieces = [startPiece(headings.find((heading) => heading !== undefined))]
  lines.forEach((line, index) => {
    const heading = headings[index]
    if (heading !== undefined) pieces.push(startPiece(heading))
    const piece = pieces.at(-1)!
    piece.lines.push(line)
    if (kinds[index] === "text") piece.text.push(line.replace(COMMENT, ""))
    if (kinds[index] === "code") piece.code.push(line)
    if (heading === undefined && kinds[index] !== "nothing" && WORD.test(line)) piece.hasText = true
  })
  return pieces
}

/** The sections of a rule file in their order; headings with the same name are one section. */
export function listSections(text: string): Section[] {
  const pieces = splitAtHeadings(text)
  return [...new Set(pieces.map(({ section }) => section))].map((section) => {
    const own = pieces.filter((piece) => piece.section === section)
    return { section, text: own.flatMap((piece) => piece.text), code: own.flatMap((piece) => piece.code) }
  })
}

/**
 * The sections with a text for which there is neither a quote nor a reason.
 *
 * A quote answers every section in which its words stand, and it can begin in one section and end in
 * the next. A reason answers the section that it names.
 */
export function findOpenSections(text: string, quotes: readonly string[], reasons: readonly SectionName[]): SectionName[] {
  const pieces = splitAtHeadings(text)
  const words = pieces.map(({ lines }) => toOneLine(lines.join(" ")))
  const whole = words.join(" ")
  let end = 0
  const places = pieces.map(({ section }, index) => ({ section, start: end, end: (end += words[index]!.length + 1) }))

  const answered = new Set(reasons.map(toSectionName))
  for (const quote of quotes.map(toOneLine).filter((line) => line !== "")) {
    for (let at = whole.indexOf(quote); at >= 0; at = whole.indexOf(quote, at + 1)) {
      for (const place of places) if (at < place.end && at + quote.length > place.start) answered.add(place.section)
    }
  }
  return [...new Set(pieces.filter(({ section, hasText }) => hasText && !answered.has(section)).map(({ section }) => section))]
}
