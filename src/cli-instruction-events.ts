/**
 * The moments a conditional instruction can speak on.
 *
 * The moments are the events of the host: an instruction is asked for before a tool runs, after
 * it ran, or with the prompt of the user. The list lives beside the usage that names it, so that
 * the tree of the commands and the text of the usage name the same moments.
 */
import type { CliInstructionEvent } from "./conditional-instructions/cli-instruction.js"

/** The moments a conditional instruction can speak on. */
export const INSTRUCTION_EVENTS: readonly CliInstructionEvent[] = ["pre-tool", "post-tool", "prompt"]
