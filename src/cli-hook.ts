import { readFlag } from "./cli-levels.js"
import { INSTRUCTION_EVENTS } from "./cli-instruction-events.js"
import { readStdinFacts } from "./cli-stdin-facts.js"
import { evaluateCliInstructions } from "./conditional-instructions/cli-instruction.js"
import { defaultConfigDir } from "./config-dir.js"
import { CLI_REFUSED } from "./logging/events.js"
import { printResult, reportRefusal } from "./logging/output.js"

/**
 * The `hook` command of rizzstructions: the instructions that apply to one moment of a session.
 *
 * The facts of the moment come from the flags of the caller or from the JSON payload that the
 * host pipes into the command. A payload that is not JSON is no reason to block a tool call:
 * the facts are empty, the evaluation finds nothing, and the exit code stays `0`.
 */

/** The `hook` command: the instructions that apply to one moment of a session. */
export async function runInstructionCommand(args: string[]): Promise<number> {
  const configDir = readFlag(args, "--config") ?? defaultConfigDir()
  const rawEvent = readFlag(args, "--event")
  const event = INSTRUCTION_EVENTS.find((name) => name === rawEvent)
  const asJson = args.includes("--json")

  if (!event) {
    reportRefusal(
      `REFUSED: the event of the moment was not read: --event needs one of the events of rizzstructions.\n` +
        `  The flag was: --event${rawEvent ? ` ${rawEvent}` : " (none)"}\n` +
        `  the events of rizzstructions: ${INSTRUCTION_EVENTS.join(", ")}\n` +
        "  The way out: rizzstructions hook --event <event>",
      CLI_REFUSED,
    )
    return 2
  }

  const facts = args.includes("--stdin") ? readStdinFacts() : {}
  // The flags win over the payload: a caller that knows the moment better than the host
  // says so.
  const tool = readFlag(args, "--tool") ?? facts.tool
  const path = readFlag(args, "--path") ?? facts.path
  const command = readFlag(args, "--command") ?? facts.command
  const output = facts.output
  const prompt = readFlag(args, "--prompt") ?? facts.prompt
  const repo = readFlag(args, "--repo")
  const cwd = readFlag(args, "--cwd") ?? facts.cwd

  const matches = evaluateCliInstructions({
    event,
    ...(tool ? { tool } : {}),
    ...(path ? { path } : {}),
    ...(command ? { command } : {}),
    ...(output !== undefined ? { output } : {}),
    ...(prompt ? { prompt } : {}),
    ...(repo ? { repo } : {}),
    ...(cwd ? { cwd } : {}),
    configDir,
  })

  if (asJson) {
    printResult(JSON.stringify({ event, matched: matches }, null, 2))
    return 0
  }
  if (matches.length > 0) printResult(matches.map((match) => match.text).join("\n\n"))
  return 0
}
