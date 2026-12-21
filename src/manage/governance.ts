/**
 * The refusal of a command that names a prompt of a rizzplay.
 *
 * The prompts of a rizzplay belong to the tool that governs them: the next compilation of the
 * deck writes them again, so an edit of them would be an edit that is lost without a word.
 *
 * Every command that changes a reminder, a skill, a target or a domain asks this module
 * first. The refusal names the way out - the configuration of the tool, or the hand back of
 * the tool - so that the user is not left with a door that does not exist.
 */
import { CLI_REFUSED } from "../logging/events.js"
import { reportRefusal } from "../logging/output.js"
import { governorOfId } from "../rizzplays/governed-prompts.js"
import { printJson } from "./manage-io.js"

/** The refusal of a command that names a prompt of a rizzplay. */
interface GovernedRefusal {
  /** The reason of the refusal. */
  readonly reason: string
  /** The tool that governs the prompt. */
  readonly governedBy: string
}

/**
 * The refusal of a governed id, or nothing when the id belongs to the user.
 *
 * The namespace of the rizzplays belongs to the tools: an id of that namespace is the prompt
 * of a tool, and the tool that has a rizzplay governs it.
 */
function governedRefusal(id: string, env: NodeJS.ProcessEnv = process.env): GovernedRefusal | undefined {
  const governedBy = governorOfId(id, env)
  if (!governedBy) return undefined
  return {
    reason:
      `${id} is governed by ${governedBy}; change it with the configuration of ${governedBy} ` +
      `(e.g. \`${governedBy} config feature ...\`) or hand it back with \`rizzstructions unadopt ${governedBy}\``,
    governedBy,
  }
}

/**
 * Refuse a command that names a governed prompt.
 *
 * The verdict goes to the error output and the document to the standard output: a caller
 * that asked for JSON gets a document it can read. The exit code of the refusal is 1.
 *
 * @returns the exit code of the refusal, or 0 when the id belongs to the user.
 */
export function refuseGovernedId(id: string, asJson: boolean, env: NodeJS.ProcessEnv = process.env): number {
  const refusal = governedRefusal(id, env)
  if (!refusal) return 0
  reportRefusal(`REFUSED: ${refusal.reason}`, CLI_REFUSED, { governedBy: refusal.governedBy })
  if (asJson) printJson({ ok: false, reason: refusal.reason, governedBy: refusal.governedBy })
  return 1
}
