/**
 * The switch of the project handbook.
 *
 * The delivery owns the side effects it needs - the rules on the disk, the status it publishes -
 * and hands them over here. Every path that moves the session to another project handbook goes
 * through `activateFittingSet`.
 */

import type { StepLog } from "../logging/output.js"
import { handbookNames } from "./join.js"

/** The state of the session that the switch looks at. */
export interface SwitchState {
  /** The project handbooks that are loaded. */
  readonly handbooks: readonly string[]
}

/** What the switch needs from the delivery. */
export interface SwitchDeps {
  /** Loads the scope of the project handbooks into the session. */
  readonly loadSet: (sessionID: string, handbooks: readonly string[]) => Promise<void>
  /** Publishes what the delivery injected into the session. */
  readonly publishInjection?: (
    sessionID: string,
    source: string,
    id: string,
    text: string,
    detail?: string,
  ) => void
  /** Writes the events of the steps of the delivery into the log of the program. */
  readonly log: StepLog
}

/**
 * The work moved to another project handbook: the project handbook that fits takes over the session (SRQ-RIZ-015).
 *
 * The line that says it travels back to the caller: the caller puts it into the turn.
 */
export async function activateFittingSet(
  sessionID: string,
  current: SwitchState,
  suggested: readonly string[],
  deps: SwitchDeps,
): Promise<string> {
  const from = current.handbooks.join(",")
  await deps.loadSet(sessionID, suggested)
  const line = `The work moved to ${handbookNames(suggested)} work: the ${handbookNames(suggested)} project handbook${suggested.length > 1 ? "s" : ""} ${suggested.length > 1 ? "are" : "is"} loaded.`
  deps.publishInjection?.(sessionID, "project-handbooks", "switched", line, suggested.join(", "))
  deps.log.info("the work moved to another project handbook", {
    event: "rizzstructions.set.switched",
    session_id: sessionID,
    from,
    to: suggested.join(","),
  })
  return line
}
