/**
 * The skill folders of the IDEs: the places a native skill of the user may live.
 *
 * `--remove-native` may only delete a file that lies in one of these folders: the command
 * takes a skill of the user into the playbook, and it never deletes a file of the machine
 * that it did not write itself.
 */
import { existsSync, readdirSync, realpathSync, rmSync, rmdirSync } from "node:fs"
import { dirname } from "node:path"
import { AGENTIC_IDES, skillAreaDir, type AgenticIde } from "@cmoniq/cmoniq-ide-adapter"

/** The path as the disk knows it, or the path itself when nothing is there. */
function resolved(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** The IDE whose skill folder holds the file, or nothing when no folder does. */
export function ideOfSkillFile(path: string, env: NodeJS.ProcessEnv = process.env): AgenticIde | undefined {
  // A skill of an IDE lives in a folder of its own: <area>/<skill>/SKILL.md.
  const folder = dirname(dirname(resolved(path)))
  return AGENTIC_IDES.find((ide) => resolved(skillAreaDir(ide, env)) === folder)
}

/** The skill folders of the machine, one per IDE. */
export function ideSkillAreas(env: NodeJS.ProcessEnv = process.env): string[] {
  return AGENTIC_IDES.map((ide) => skillAreaDir(ide, env))
}

/**
 * Delete the native file and the folder of the skill when the folder is empty.
 *
 * The folder goes with the file: a folder that holds nothing is the trace of a skill that
 * is gone.
 */
export function removeNativeSkillFile(path: string): string {
  rmSync(path, { force: true })
  const folder = dirname(path)
  if (!existsSync(folder)) return path
  if (readdirSync(folder).length > 0) return path
  rmdirSync(folder)
  return path
}
