/** The verified pairings of a Cmoniq tool, seen from that tool. */

/** A cooperation that the brand file of the tool `from` names, with its gain. */
export interface VerifiedPairing {
  readonly from: string
  readonly to: string
  readonly gain: string
}

/** The pairing of a tool with one other tool. */
export interface ToolPairing {
  /** The other tool. */
  readonly tool: string
  /** Which of the two tools names the other: this tool ("to"), the other tool ("from") or both. */
  readonly direction: "to" | "from" | "both"
  readonly gains: readonly { readonly from: string; readonly gain: string }[]
}

/** The pairings of a tool, one per other tool; the gain that the tool itself names comes first. */
export function pairingsOf(tool: string, list: readonly VerifiedPairing[]): ToolPairing[] {
  const others = new Set(list.flatMap(({ from, to }) => (from === tool ? [to] : to === tool ? [from] : [])))
  return [...others].sort().map((other) => {
    const own = list.filter(({ from, to }) => from === tool && to === other)
    const theirs = list.filter(({ from, to }) => from === other && to === tool)
    return {
      tool: other,
      direction: own.length && theirs.length ? "both" : own.length ? "to" : "from",
      gains: [...own, ...theirs].map(({ from, gain }) => ({ from, gain })),
    }
  })
}
