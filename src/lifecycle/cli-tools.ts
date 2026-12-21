/**
 * The command line of the governance of the skills of a tool: `adopt <tool>` and `unadopt <tool>`.
 *
 * Both commands answer with a JSON document on the standard output and keep their notes on the
 * error output, so that an agent reads the machine-readable answer and the human-readable notes
 * stay on the side.
 */
import { existsSync } from "node:fs"
import { ADOPT_VALUE_FLAGS, readFlag, tokenize } from "../cli-levels.js"
import { CLI_REFUSED, TOOLS_ADOPTED, TOOLS_UNADOPTED } from "../logging/events.js"
import { printResult, reportNote, reportRefusal } from "../logging/output.js"
import { adoptTool } from "./adopt-tool.js"
import { idesOfSelection, parseIdeSelection } from "./ide-selection.js"
import { installedIdes } from "./standalone-skills.js"
import { unadoptTool } from "./unadopt-tool.js"

/** The flags of the unadoption that take a value. */
const UNADOPT_VALUE_FLAGS = ["--ide"]

/**
 * The word of the command line that names the thing the command works on.
 *
 * The value of a flag belongs to the flag: it is never mistaken for the subject of the command.
 */
function subjectOf(args: readonly string[], valueFlags: readonly string[]): string | undefined {
  return tokenize(args, valueFlags).find((token) => token.kind === "word")?.text
}

/**
 * Whether the word names a tool of the registry and not a skill file.
 *
 * A path is a path: it holds a separator or it is there on the disk. Every other word names a
 * tool of the registry of the machine.
 */
function namesATool(argument: string): boolean {
  if (argument.includes("/") || argument.includes("\\")) return false
  return !existsSync(argument)
}

/**
 * The `adopt` command: a native skill file or a tool.
 *
 * A word that names a file is the file of a skill that joins the playbook; a word that names no
 * file is the name of a tool whose skills rizzstructions takes over.
 */
export async function runAdoptDispatch(
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  const argument = subjectOf(args, ADOPT_VALUE_FLAGS)
  if (argument === undefined) {
    reportRefusal(
      "REFUSED: rizzstructions adopt was not run: it needs the path of a skill file or the name of a tool.\n" +
        "  The way out: rizzstructions adopt <path-to-SKILL.md>, or rizzstructions adopt <tool>",
      CLI_REFUSED,
    )
    return 2
  }
  if (namesATool(argument)) return runAdoptToolCommand(args, env)
  const { runAdoptCommand } = await import("../adopt/adopt-skill.js")
  return runAdoptCommand(args)
}

/**
 * The `adopt <tool>` command: rizzstructions takes the skills of a tool over.
 *
 * The answer is the exit code: 0 when the tool was adopted, 1 when the command refused.
 */
async function runAdoptToolCommand(
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  const json = args.includes("--json")
  const tool = subjectOf(args, ADOPT_VALUE_FLAGS)
  if (tool === undefined) {
    reportRefusal(
      "REFUSED: rizzstructions adopt was not run: it needs the name of a tool.\n" +
        "  The way out: rizzstructions adopt <tool>",
      CLI_REFUSED,
    )
    return 2
  }

  const outcome = await adoptTool(tool, env)
  if (!outcome.ok) {
    reportRefusal(`REFUSED: ${outcome.message}\n  The way out: ${outcome.wayOut}`, CLI_REFUSED)
    if (json) {
      printResult(JSON.stringify({ command: "adopt", ok: false, tool, message: outcome.message }, null, 2))
    }
    return 1
  }

  const result = outcome.result
  reportNote(`the skills of the tool "${tool}" are governed by rizzstructions`, TOOLS_ADOPTED, {
    tool,
    deck: result.deck,
    removed: result.removed.length,
  })
  for (const path of result.removed) reportNote(`  removed ${path}`, TOOLS_ADOPTED, { tool, path })
  for (const path of result.kept) {
    reportNote(`  kept ${path}: it is not the skill file of an IDE`, TOOLS_ADOPTED, { tool, path })
  }
  if (json) {
    printResult(
      JSON.stringify(
        {
          command: "adopt",
          ok: true,
          tool: result.tool,
          deck: result.deck,
          rizzplay: result.rizzplay,
          rizzplays: result.rizzplays,
          removed: result.removed,
          kept: result.kept,
          ignored: result.ignored,
        },
        null,
        2,
      ),
    )
    return 0
  }
  printResult(`the skills of the tool "${tool}" are governed by rizzstructions now.`)
  printResult(`  rizzdeck: ${result.deck}`)
  printResult(`  rizzplay: ${result.rizzplay}`)
  for (const path of result.rizzplays) {
    if (path === result.rizzplay) continue
    printResult(`  rizzplay of the other surface: ${path}`)
  }
  for (const path of result.removed) printResult(`  removed ${path}`)
  for (const path of result.kept) printResult(`  kept ${path}: it is not the skill file of an IDE`)
  return 0
}

/**
 * The `unadopt <tool>` command: the tool writes its skills itself again.
 *
 * The answer is the exit code: 0 when the tool was unadopted, 1 when the command refused.
 */
export function runUnadoptToolCommand(args: readonly string[], env: NodeJS.ProcessEnv = process.env): number {
  const json = args.includes("--json")
  const tool = subjectOf(args, UNADOPT_VALUE_FLAGS)
  if (tool === undefined) {
    reportRefusal(
      "REFUSED: rizzstructions unadopt was not run: it needs the name of a tool.\n" +
        "  The way out: rizzstructions unadopt <tool>",
      CLI_REFUSED,
    )
    return 2
  }

  const selection = parseIdeSelection(readFlag(args, "--ide"))
  if ("error" in selection) {
    reportRefusal(
      `REFUSED: ${selection.error}\n  The way out: rizzstructions unadopt ${tool} --ide <ide>`,
      CLI_REFUSED,
    )
    if (json) {
      printResult(JSON.stringify({ command: "unadopt", ok: false, tool, message: selection.error }, null, 2))
    }
    return 1
  }
  const ides = idesOfSelection(selection, installedIdes(env))

  const outcome = unadoptTool(tool, ides, env)
  if (!outcome.ok) {
    reportRefusal(`REFUSED: ${outcome.message}\n  The way out: ${outcome.wayOut}`, CLI_REFUSED)
    if (json) {
      printResult(JSON.stringify({ command: "unadopt", ok: false, tool, message: outcome.message }, null, 2))
    }
    return 1
  }

  const result = outcome.result
  reportNote(`the tool "${tool}" writes its skills itself again`, TOOLS_UNADOPTED, {
    tool,
    ides: result.ides.join(","),
    written: result.written.length,
  })
  for (const path of result.written) reportNote(`  wrote ${path}`, TOOLS_UNADOPTED, { tool, path })
  for (const path of result.removed) reportNote(`  removed ${path}`, TOOLS_UNADOPTED, { tool, path })
  if (json) {
    printResult(
      JSON.stringify(
        {
          command: "unadopt",
          ok: true,
          tool: result.tool,
          ides: result.ides,
          written: result.written,
          removed: result.removed,
        },
        null,
        2,
      ),
    )
    return 0
  }
  printResult(`the tool "${tool}" writes its skills itself again.`)
  printResult(`  ides: ${result.ides.length > 0 ? result.ides.join(", ") : "none"}`)
  for (const path of result.written) printResult(`  wrote ${path}`)
  for (const path of result.removed) printResult(`  removed ${path}`)
  return 0
}
