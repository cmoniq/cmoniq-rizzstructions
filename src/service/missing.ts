import type { TraceEntry } from "../core/types.js"
import { toolOfGovernedId } from "../rizzplays/governed-prompts.js"
import type { RefusedSkill } from "../skills/session.js"
import type { WrongHint } from "../targets/match-hints.js"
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

/** A refused instruction costs a session this one instruction: the report names the cause and the way out. */
function refusedText(id: string, owner: string, cause: string): ServiceMissing & { readonly id: string } {
  const tool = toolOfGovernedId(id)
  const detail =
    `REFUSED: the instruction "${id}" is left out of this session; every other instruction arrives.\n` +
    `  The cause was: ${cause}\n` +
    `  The way out: ${tool ? `update rizzstructions to the version that ${tool} needs; for a rizzdeck of your own: rizzler validate` : "rizzstructions validate"}`
  return { id, owner, reason: "text-refused", detail }
}

/** The report of a hint that cannot be used: nobody can say what it would have selected. */
function refusedHint({ id, cause }: WrongHint): ServiceMissing & { readonly id: string } {
  const detail =
    "REFUSED: a hint of the playbook cannot be used as it stands; every other hint still selects.\n" +
    `  The cause was: ${cause}\n` +
    "  The way out: rizzstructions validate"
  return { id, owner: "rizzstructions", reason: "hint-refused", detail }
}

/**
 * The instructions of one event that did not reach the agent, and the hints that cannot be used (SRQ-RIZ-037).
 *
 * The same gap shows in every event that needs the instruction, and a session hears of it once:
 * `reported` holds the ids it was told about.
 */
export function undeliveredInstructions(
  trace: readonly TraceEntry[],
  refusedSkills: readonly RefusedSkill[],
  wrongHints: readonly WrongHint[],
  reported: Set<string>,
): ServiceMissing[] {
  const undelivered = [
    ...wrongHints.map(refusedHint),
    ...refusedSkills.map(({ id, cause }) => refusedText(`skill:${id}`, "skills", cause)),
  ]
  for (const { action, reason = "", ruleId: id, owner } of trace) {
    if (action === "error") undelivered.push(refusedText(id, owner, reason))
    if (action === "skipped" && reason === "transcript-unavailable") {
      const detail = `the program cannot carry the instruction "${id}" into the transcript of the session`
      undelivered.push({ id, owner, reason: "transcript-unavailable", detail })
    }
  }
  return undelivered.filter(({ id }) => {
    const isNew = !reported.has(id)
    reported.add(id)
    return isNew
  })
}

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
