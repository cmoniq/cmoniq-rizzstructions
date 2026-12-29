/** The text in one line: line breaks and indentation differ between two copies of a text, the words do not. */
export function toOneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}
