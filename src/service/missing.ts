import type { ServiceMissing } from "./protocol.js"

/**
 * What the agent and the developer hear when the service cannot be reached.
 *
 * The text is the same for every program: the service is what is missing, and the instructions
 * that depend on the state of the session cannot be delivered without it.
 */
export const MISSING_SERVICE_DETAIL =
  "The rizzstructions service of this machine is not reachable. The conditional instructions of the registry " +
  "were used; the instructions that depend on the state of the session (the request contract, the project handbook) " +
  "are missing until the service answers."

/** The text of the missing instructions: what the agent does not get, and why. */
export function renderMissingReports(missing: readonly ServiceMissing[]): string {
  return missing
    .map((report) => `<rizzstructions missing="${report.reason}">\n${report.detail}\n</rizzstructions>`)
    .join("\n\n")
}

/** The one line the developer reads: what is missing and why. */
export function renderMissingSummary(missing: readonly ServiceMissing[]): string {
  const reasons = [...new Set(missing.map((report) => report.reason))].join(", ")
  return `rizzstructions: ${missing.length} instruction(s) are missing (${reasons}). The agent was told what they are.`
}
