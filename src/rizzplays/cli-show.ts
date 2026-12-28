/**
 * The command that prints the stored rizzplay of a tool.
 *
 * A tool whose deck reads the surface has one rizzplay per surface, and the caller names the
 * one it wants. A tool whose deck reads nothing of the target has one rizzplay that serves
 * every surface.
 */
import { readFlag } from "../cli-levels.js"
import { CLI_REFUSED, RIZZPLAYS_SHOWN } from "../logging/events.js"
import { printResult, reportNote, reportRefusal } from "../logging/output.js"
import {
  filesOfTool,
  pickSurface,
  readStoredRizzplay,
  rizzplayStoreDir,
  surfacesOf,
  toolNames,
  type RizzplaySurface,
} from "./store.js"

/** The surfaces a caller may name on the command line. */
const NAMED_SURFACES: readonly ("tools+cli" | "cli")[] = ["tools+cli", "cli"]

/** The word of the command line that is not a flag and not the value of a flag. */
function positionalOf(args: readonly string[]): string | undefined {
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index]!
    if (word.startsWith("-")) {
      if (word === "--surface") index += 1
      continue
    }
    return word
  }
  return undefined
}

/**
 * The `rizzplays show` command.
 *
 * The answer is the exit code: 0 when the rizzplay was printed, 1 when the tool has none, 2
 * when the command line named a surface that does not exist.
 */
export function runRizzplaysShow(args: readonly string[], env: NodeJS.ProcessEnv): number {
  const asJson = args.includes("--json")
  const tool = positionalOf(args)
  if (tool === undefined) {
    reportRefusal(
      `REFUSED: the command needs the name of a tool.\n  The tools with a rizzplay: ${toolNames(env).join(", ") || "none"}.\n  Show one of them: rizzstructions rizzplays show <tool>`,
      CLI_REFUSED,
    )
    return 2
  }

  const named = readFlag(args, "--surface")
  if (named !== undefined && !NAMED_SURFACES.includes(named as "tools+cli" | "cli")) {
    reportRefusal(
      `REFUSED: the rizzplay was not shown: the surface does not exist.\n` +
        `  The surface was: "${named}"\n` +
        `  the surfaces are: ${NAMED_SURFACES.join(", ")}\n` +
        `  Show the rizzplay of a surface: rizzstructions rizzplays show ${tool} --surface ${NAMED_SURFACES[0]}`,
      CLI_REFUSED,
    )
    return 2
  }

  const files = filesOfTool(env, tool)
  if (files.length === 0) {
    reportRefusal(
      `REFUSED: no rizzplay of the tool "${tool}" in ${rizzplayStoreDir(env)}.\n  The tools with a rizzplay: ${toolNames(env).join(", ") || "none"}.\n  Compile them: rizzstructions rizzplays list`,
      CLI_REFUSED,
    )
    return 1
  }

  const chosen = named === undefined ? files[0]! : pickSurface(files, named as RizzplaySurface)
  if (chosen === undefined) {
    const surfaces = surfacesOf(files)
    reportRefusal(
      `REFUSED: the tool "${tool}" has no rizzplay for the surface "${named}".\n  The surfaces it has: ${surfaces.join(", ")}.\n  Show one of them: rizzstructions rizzplays show ${tool} --surface ${surfaces[0]}`,
      CLI_REFUSED,
    )
    return 1
  }

  const stored = readStoredRizzplay(chosen)
  if (!stored) {
    reportRefusal(`REFUSED: the rizzplay ${chosen} cannot be read.\n  Compile it again: rizzstructions rizzplays list`, CLI_REFUSED)
    return 1
  }

  reportNote(`${stored.tool} (${stored.surface}): ${chosen}`, RIZZPLAYS_SHOWN, {
    tool: stored.tool,
    surface: stored.surface,
    file: chosen,
  })
  if (asJson) {
    printResult(
      JSON.stringify(
        {
          command: "rizzplays show",
          ok: true,
          tool: stored.tool,
          surface: stored.surface,
          file: chosen,
          compiledAt: stored.compiledAt,
          rizzplay: stored.rizzplay,
        },
        null,
        2,
      ),
    )
    return 0
  }
  printResult(`${stored.tool} (${stored.surface}) — ${chosen}`)
  printResult(`skills (${stored.rizzplay.skills.length}):`)
  for (const skill of stored.rizzplay.skills) printResult(`  ${skill.id} — ${skill.title}`)
  printResult(`reminders (${stored.rizzplay.reminders.length}):`)
  for (const reminder of stored.rizzplay.reminders) printResult(`  ${reminder.id} — ${reminder.title}`)
  printResult(`conditional instructions (${stored.rizzplay.conditionalInstructions.length}):`)
  for (const instruction of stored.rizzplay.conditionalInstructions) {
    printResult(`  ${instruction.id} — ${instruction.title}`)
  }
  return 0
}
