/**
 * The scan for projects below a directory that is none itself (`SRQ-RIZ-092`).
 *
 * It reads only the signs on the disk, so it works without any other tool.
 */
import { existsSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { IGNORED_DIRS, KNOWN_MANIFESTS } from "./inspect.js"

/** How many levels below the directory the scan looks. */
const PROJECT_SEARCH_DEPTH = 2

/** Whether the directory itself shows a sign of a project: a `.git` entry or a manifest file. */
export function showsProject(dir: string): boolean {
  return existsSync(join(dir, ".git")) || KNOWN_MANIFESTS.some((name) => existsSync(join(dir, name)))
}

/** The subdirectories that are not hidden and hold no dependencies or build results; none when unreadable. */
function listVisibleSubdirectories(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && !IGNORED_DIRS.has(entry.name))
      .map((entry) => join(dir, entry.name))
      .sort()
  } catch {
    return []
  }
}

/** The directories up to two levels below that show a sign of a project, in the order of their paths. */
export function findPossibleProjects(dir: string, levels = PROJECT_SEARCH_DEPTH): string[] {
  if (levels === 0) return []
  return listVisibleSubdirectories(dir).flatMap((below) => [
    ...(showsProject(below) ? [below] : []),
    ...findPossibleProjects(below, levels - 1),
  ])
}
