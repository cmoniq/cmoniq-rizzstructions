/**
 * The commands of the rizzplays.
 *
 * Both commands answer with a JSON document on the standard output and keep their notes on the
 * error output, so that an agent reads the machine-readable answer and the human-readable
 * notes stay on the side.
 */
import { CLI_REFUSED } from "../logging/events.js"
import { reportRefusal } from "../logging/output.js"
import { runRizzplaysList } from "./cli-list.js"
import { runRizzplaysShow } from "./cli-show.js"

/**
 * Run a command of the rizzplays.
 *
 * The answer is the exit code: 0 when the command did what it was asked, 1 when a tool could
 * not write its rizzplay or has no rizzplay, 2 when the command line named nothing that exists.
 */
export async function runRizzplaysCommand(
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  const command = args[0]
  if (command === "list") return runRizzplaysList(args.slice(1), env)
  if (command === "show") return runRizzplaysShow(args.slice(1), env)
  reportRefusal(
    `REFUSED: the command was not run: rizzstructions rizzplays has no command by that name.\n` +
      `  The word was: "${command ?? ""}"\n` +
      "  commands of this level: list, show\n" +
      "  List the rizzplays: rizzstructions rizzplays list",
    CLI_REFUSED,
  )
  return 2
}
