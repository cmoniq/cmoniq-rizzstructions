/**
 * The native skills of a tool: the files the tool wrote into the skill folders of the IDEs.
 *
 * A tool that delivers its own skills records the exact paths it wrote in `nativeSkills`. The
 * adoption of a tool deletes those files - and only those: a path that names something else is
 * not the tool's to delete, so it is kept and reported.
 */
import { basename } from "node:path"
import { ideOfSkillFile, removeNativeSkillFile } from "../adopt/ide-skill-areas.js"

/** The name of the file a skill lives in. */
const SKILL_FILE_NAME = "SKILL.md"

/** What the removal of the native skills of a tool did. */
export interface NativeSkillRemoval {
  /** The files that were deleted. */
  readonly removed: readonly string[]
  /** The files that were kept: they are not the skill file of an IDE. */
  readonly kept: readonly string[]
}

/**
 * Whether the path is the `SKILL.md` of a skill in the skill folder of an IDE.
 *
 * The file of a skill of an IDE lives in a folder of its own: `<area>/<skill>/SKILL.md`. A file
 * that lies elsewhere is not the file of an IDE, whatever its name is.
 */
function isNativeSkillOfIde(path: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (basename(path) !== SKILL_FILE_NAME) return false
  return ideOfSkillFile(path, env) !== undefined
}

/**
 * Delete the native skills a tool recorded.
 *
 * The file goes, and the folder of the skill goes with it when it holds nothing else: a folder
 * that holds nothing is the trace of a skill that is gone.
 */
export function removeNativeSkills(
  paths: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): NativeSkillRemoval {
  const removed: string[] = []
  const kept: string[] = []
  for (const path of paths) {
    if (!isNativeSkillOfIde(path, env)) {
      kept.push(path)
      continue
    }
    removeNativeSkillFile(path)
    removed.push(path)
  }
  return { removed, kept }
}
