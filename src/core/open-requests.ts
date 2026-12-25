/** What a trigger reads of an open request of the contract state. */
interface OpenRequest {
  readonly meaning?: unknown
  readonly expectedResult?: unknown
}

/**
 * The agent's reading of every open request, one text per request.
 *
 * The agent records what a message asks for before it starts to work, so the reading names the
 * kind of the work far more often than the words of the message do: "continue" says nothing about
 * the work, the reading of it does. The text holds what the agent will do and the result it
 * expects. A session without a request contract has no reading.
 */
export function openRequestTexts(contract: unknown): readonly string[] {
  const requests = (contract as { activeRequests?: unknown } | undefined)?.activeRequests
  if (!Array.isArray(requests)) return []
  return (requests as (OpenRequest | null)[])
    .map((request) =>
      [request?.meaning, request?.expectedResult].filter((text): text is string => typeof text === "string").join(" "),
    )
    .filter((text) => text.length > 0)
}
