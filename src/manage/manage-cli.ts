/**
 * The commands that work on the resources of the registry.
 *
 * Every command of this group reads the registry of a config dir, changes it and writes it
 * back through the shared save path, so that the command line and the studio share one
 * validation and one write.
 */
import { CLI_REFUSED } from "../logging/events.js"
import { reportRefusal } from "../logging/output.js"
import { runDomainCommand } from "./domains.js"
import { runReminderCommand } from "./reminders.js"
import { runSkillCommand } from "./skills.js"
import { runTargetsCommand } from "./targets.js"
import { runValidateCommand } from "./validate.js"

/** The commands that work on the registry. */
export async function runManageCommand(command: string, args: readonly string[]): Promise<number> {
  switch (command) {
    case "validate":
      return runValidateCommand(args)
    case "reminder":
      return runReminderCommand(args)
    case "domain":
      return runDomainCommand(args)
    case "skill":
      return runSkillCommand(args)
    case "targets":
      return runTargetsCommand(args)
    default:
      reportRefusal(
        `REFUSED: the command "${command}" was not run: rizzstructions has no command by that name.\n` +
          `  The word was: ${command}\n` +
          "  commands of this level: targets, validate, reminder, domain, skill\n" +
          "  The way out: rizzstructions <command>",
        CLI_REFUSED,
      )
      return 2
  }
}
