/**
 * Finds the sentences and the table rows of a rule file (`SRQ-RIZ-105`).
 *
 * A sentence ends at `.`, `!` or `?`, at the same sign of another script, or at the end of its
 * paragraph, list item or heading. A line break ends no sentence. A line of a code block is one
 * sentence.
 *
 * Half a rule can say the opposite of the rule, and a sentence too many only takes room. So a doubt is
 * decided for the longer text: a dot after a number, for example, ends no sentence.
 */
import { readLineKinds } from "./find-open-sections.js"

/** A part of a text: its first position, and the position behind its last sign. */
export interface Span {
  readonly start: number
  readonly end: number
}

/** A paragraph, a list item, a heading, a table row or a line of code. */
interface Block {
  readonly start: number
  end: number
  /** How many quotations the block stands in. */
  readonly depth: number
  /** A table row and a line of code are never split. */
  readonly isWhole: boolean
}

/** The indentation of a line with the signs of the quotations in which it stands. */
const QUOTATION = /^\s*(?:>\s?)*/
const HEADING = /^#{1,6}\s+/
/** The sign of a list item, with the box of a task. */
const ITEM = /^(?:[-*+•]|(\d+)[.)])\s+(?:\[[ xX]\]\s+)?/
/** How much further than the text around it a line of indented code begins. */
const CODE_INDENTATION = 4
/** A line that holds no text: signs, such as a line across the page, the kind of a callout, or tags. */
const NO_TEXT = /^(?:[\s>|:*_=+-]|\[!\w+\]|<\/?[a-z][\w-]*(?:\s[^<>]*)?\/?>)*$/i
/** The line below the head of a table. */
const TABLE_RULER = /^(?=.*\|)(?=.*-)[\s>|:-]+$/

/** A word that ends with a dot inside of a sentence: a single letter as in "e.g.", an abbreviation, or a number as in "3. März". */
const SHORT_WORD = new RegExp(
  [
    String.raw`(?<![\p{L}\p{N}])(?:\p{L}|etc|vs|cf|incl|excl|approx|resp|esp|ca|bzw|ggf|evtl|inkl|exkl|usw|vgl|bspw|ex|ej|np|itd|itp|tzn)\.`,
    String.raw`(?<![\p{L}\p{N}])(?:no|nr|fig)\.(?=\s+\d)`,
    String.raw`(?<![^\s\p{Ps}\p{Pi}"'*_])\d{1,4}\.`,
  ].join("|"),
  "giu",
)
/** What closes a bold text, a quotation or a bracket behind the sign of a sentence. */
const CLOSING = String.raw`[\p{Pe}\p{Pf}\p{Pi}"'*_~]*`
/** The end of a sentence. After dots, a small letter goes on with it; Chinese and Japanese put no space behind the sign. */
const SENTENCE_END = new RegExp(
  [
    String.raw`(?<!\p{STerm})\.+${CLOSING}(?=\s+[^\s\p{Ll}])`,
    String.raw`(?<!\p{STerm})\.*[^.\P{STerm}]\p{STerm}*${CLOSING}(?=\s)`,
    String.raw`[。！？｡．]+[\p{Pe}\p{Pf}]*`,
  ].join("|"),
  "gu",
)

/** The blocks of a text in their order. */
function listBlocks(text: string): Block[] {
  const lines = text.split("\n")
  // A code block can stand in a quotation.
  const kinds = readLineKinds(lines.map((line) => line.replace(QUOTATION, "")))
  const blocks: Block[] = []
  /** The paragraph or the list item that the next line can continue. */
  let open: Block | undefined
  let inTable = false
  /** The column at which the text of the last list item begins; 0 outside of a list. */
  let textColumn = 0
  let inNumberedList = false
  let position = 0
  for (const [index, line] of lines.entries()) {
    const kind = kinds[index]
    const [quotation] = QUOTATION.exec(line)!
    const rest = line.slice(quotation.length)
    const start = position + quotation.length
    const end = position + line.length
    const depth = quotation.split(">").length - 1
    const column = /^\s*/.exec(line)![0].replaceAll("\t", " ".repeat(CODE_INDENTATION)).length
    position = end + 1

    inTable = kind === "text" && rest.includes("|") && (inTable || rest.startsWith("|") || TABLE_RULER.test(lines[index + 1] ?? ""))
    if (kind === "nothing" || (kind === "text" && NO_TEXT.test(line))) {
      open = undefined
      continue
    }
    if (kind === "code" || inTable || (!open && column >= textColumn + CODE_INDENTATION)) {
      open = undefined
      blocks.push({ start, end, depth, isWhole: true })
      continue
    }
    const heading = HEADING.exec(rest)
    const sign = ITEM.exec(rest)
    // In a wrapped text, a line can begin with the number that ends a sentence.
    const item: RegExpExecArray | null = sign?.[1] === undefined || sign[1] === "1" || !open || inNumberedList ? sign : null
    if (open && !heading && !item && depth <= open.depth) {
      open.end = end
      continue
    }
    if (item) {
      textColumn = column + item[0].length
      inNumberedList ||= item[1] !== undefined
    } else if (heading || column === 0) {
      textColumn = 0
      inNumberedList = false
    }
    const block: Block = { start: start + ((heading ?? item)?.[0].length ?? 0), end, depth, isWhole: false }
    blocks.push(block)
    open = heading ? undefined : block
  }
  return blocks
}

/** The text without the signs that end no sentence; every position stays. */
function hideOtherSigns(text: string): string {
  const cover = (sign: string) => (found: string) => sign.repeat(found.length)
  return text
    .replace(/\n\s*(?:>\s?)*/g, cover(" "))
    .replace(/`[^`]*`/g, cover("X"))
    .replace(SHORT_WORD, (word) => word.replace(".", ","))
}

function splitBlock(text: string, { start, end, isWhole }: Block): Span[] {
  const shown = hideOtherSigns(text.slice(start, end))
  const cuts = isWhole ? [] : [...shown.matchAll(SENTENCE_END)].map((found) => found.index + found[0].length)
  return [0, ...cuts].flatMap((from, index) => {
    const part = shown.slice(from, cuts[index] ?? shown.length)
    const words = part.trim()
    const first = start + from + part.indexOf(words)
    return words === "" ? [] : [{ start: first, end: first + words.length }]
  })
}

/** The sentences and the table rows of a text in their order. */
export function findSentences(text: string): Span[] {
  return listBlocks(text).flatMap((block) => splitBlock(text, block))
}
