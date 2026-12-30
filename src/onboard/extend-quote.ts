/**
 * Extends a quote that begins or ends inside a sentence or a table row of its file (`SRQ-RIZ-105`).
 *
 * An agent copies the line that holds the rule, and the condition of the rule can stand in the line
 * before: of "Without an accepted issue, your / PR will be closed automatically." the second line says
 * that every pull request is closed.
 */
import { findSentences, type Span } from "./find-sentences.js"
import { toOneLine } from "./to-one-line.js"

/** Every place at which a text holds the words of the quote; line breaks and indentation do not matter. */
function findPlaces(text: string, quote: string): Span[] {
  const words = toOneLine(quote)
  const line = text.replace(/\s+/g, " ")
  // Where each sign of the line stands in the text.
  const positions = [...text.matchAll(/\s+|\S/g)].map((sign) => sign.index)
  const places: Span[] = []
  for (let at = line.indexOf(words); words && at >= 0; at = line.indexOf(words, at + 1)) {
    places.push({ start: positions[at]!, end: positions[at + words.length - 1]! + 1 })
  }
  return places
}

/**
 * The quote with the missing beginning and the missing end of its sentences and table rows.
 *
 * The quote stays as it is when the text does not hold it, when it is whole at one of its places, and
 * when it is cut off in different sentences: nothing tells which of them the agent means.
 */
export function extendQuote(text: string, quote: string): string {
  const sentences = findSentences(text)
  let extended: string | undefined
  for (const { start, end } of findPlaces(text, quote)) {
    const touched = sentences.filter((sentence) => sentence.start < end && sentence.end > start)
    const before = text.slice(Math.min(start, touched[0]?.start ?? start), start)
    const after = text.slice(end, Math.max(end, touched.at(-1)?.end ?? end))
    const whole = before.replace(/\s+/g, " ") + quote + after.replace(/\s+/g, " ")
    if (extended !== undefined && extended !== whole) return quote
    extended = whole
  }
  return extended ?? quote
}
