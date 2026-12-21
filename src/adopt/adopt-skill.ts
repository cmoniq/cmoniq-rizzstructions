/**
 * The `adopt` command: a native skill file becomes a skill of the playbook.
 *
 * The command reads the file, writes its body into the folder of the scope the skill belongs
 * to, writes the entry of the registry and the id of the skill into that scope, and saves the
 * registry through the path of the studio (SRQ-RIZ-070). With `--remove-native` it deletes
 * the file it took - but only when that file lies in the skill folder of an IDE.
 */
import { join } from "node:path"
import { ADOPT_VALUE_FLAGS, readFlag, tokenize } from "../cli-levels.js"
import { defaultConfigDir } from "../config-dir.js"
import { CLI_REFUSED } from "../logging/events.js"
import { printResult, reportRefusal } from "../logging/output.js"
import { printJson, readRegistryOf, saveRegistry } from "../manage/manage-io.js"
import { writeStudioSkillFiles } from "../ui/skills.js"
import { findNativeSkill } from "./find-native-skill.js"
import { ideOfSkillFile, ideSkillAreas, removeNativeSkillFile } from "./ide-skill-areas.js"
import { readSkillEntry } from "./skill-entry.js"
import { readScope, registryWithSkill, scopeName, skillIdTaken } from "./skill-scope.js"

/** The name a skill id may carry: it becomes the name of a folder in the playbook. */
const PLAIN_ID = /^[a-z0-9][a-z0-9._-]*$/i

/** The `adopt` command: take a native skill file into the playbook. */
export async function runAdoptCommand(args: readonly string[]): Promise<number> {
  const configDir = readFlag(args, "--config") ?? defaultConfigDir()
  const argument = readArgument(args)
  if (!argument) {
    reportRefusal(
      "REFUSED: rizzstructions adopt was not run: it needs the path of a skill file.\n" +
        "  The way out: rizzstructions adopt <path-to-SKILL.md>",
      CLI_REFUSED,
    )
    return 2
  }

  const found = findNativeSkill(argument)
  if (!found.ok) {
    reportRefusal(found.error, CLI_REFUSED)
    return 2
  }
  const native = found.skill
  const id = native.name
  if (!id) {
    reportRefusal(
      `REFUSED: the skill file was not taken: it has no name in its front matter.\n` +
        `  The skill file was: ${native.path}\n` +
        "  The way out: give the skill file a name in its front matter: the name is the id of the skill in the playbook.",
      CLI_REFUSED,
    )
    return 2
  }
  if (!PLAIN_ID.test(id)) {
    reportRefusal(
      `REFUSED: the skill file was not taken: its name is not a plain skill id.\n` +
        `  The name was: "${id}"\n` +
        `  the skill file was: ${native.path}\n` +
        "  The way out: use letters, digits, dashes and dots in the name of the skill file.",
      CLI_REFUSED,
    )
    return 2
  }

  const read = readRegistryOf(configDir)
  if (!read.ok) {
    reportRefusal(read.error, CLI_REFUSED)
    return 1
  }
  const registry = read.registry

  if (skillIdTaken(registry, configDir, id)) {
    reportRefusal(
      `REFUSED: the skill was not taken: it is already in the playbook.\n` +
        `  The skill was: "${id}"\n` +
        "  The way out: remove the skill from the playbook first, and adopt it again.",
      CLI_REFUSED,
    )
    return 1
  }

  const scope = readScope(args, registry)
  if (!scope.ok) {
    reportRefusal(scope.error, CLI_REFUSED)
    return 2
  }

  const entry = readSkillEntry(id, native, args)
  if (!entry.ok) {
    reportRefusal(entry.error, CLI_REFUSED)
    return 2
  }

  // The removal is checked before anything is written: a file outside the skill folder of an
  // IDE is never deleted, and the playbook keeps no trace of a refused adoption.
  const removeNative = args.includes("--remove-native")
  if (removeNative && !ideOfSkillFile(native.path)) {
    reportRefusal(
      `REFUSED: --remove-native may only delete a file in the skill folder of an IDE.\n` +
        `  The file was: ${native.path}\n` +
        `  the skill folders of the IDEs are: ${ideSkillAreas().join(", ")}\n` +
        "  The way out: take the flag away, and keep the file of the IDE.",
      CLI_REFUSED,
    )
    return 2
  }

  const files = writeStudioSkillFiles(configDir, [
    { id, scope: scope.scope, description: entry.brief, content: native.content },
  ])
  const saved = saveRegistry(configDir, registryWithSkill(registry, scope.scope, id, entry.entry))
  if (!saved.ok) {
    // A refused save leaves no body behind: a body without an entry would make every later
    // adoption of the same skill refuse it as taken.
    for (const written of files.written) removeNativeSkillFile(join(configDir, written))
    return 1
  }

  const removedNative = removeNative ? removeNativeSkillFile(native.path) : null
  const answer = {
    ok: true,
    id,
    scope: scopeName(scope.scope),
    file: files.written[0] ?? "",
    removedNative,
  }
  if (args.includes("--json")) {
    printJson(answer)
    return 0
  }
  printResult(`The skill "${id}" is adopted into the ${answer.scope}.`)
  printResult(`  wrote ${answer.file}`)
  if (removedNative) printResult(`  removed ${removedNative}`)
  return 0
}

/** The path of the skill file: the first word of the command line that is no flag. */
function readArgument(args: readonly string[]): string | undefined {
  return tokenize(args, ADOPT_VALUE_FLAGS).find((token) => token.kind === "word")?.text
}
