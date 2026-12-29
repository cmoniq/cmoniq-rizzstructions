import { existsSync, readFileSync, statSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { nearestGitRepoHint } from "../service/handbook-signals.js"
import { resolveScopes } from "../targets/scopes.js"
import type { TargetRegistry } from "../targets/types.js"

/** A project handbook with the folder of its project; the handbook names files relative to that folder. */
export interface ProjectHandbook {
  readonly id: string
  readonly dir: string
}

/** The ids of the project handbooks that a session finds when it starts in the directory. */
export function findHandbookIds(registry: TargetRegistry, configDir: string, dir: string): string[] {
  const { handbooks } = resolveScopes(registry, configDir, { text: "", paths: [dir], repo: nearestGitRepoHint(dir) })
  return handbooks.map(({ id }) => id)
}

/** A linked worktree is a second checkout of a project; it can lie inside of the first one. */
function isLinkedWorktree(dir: string): boolean {
  const entry = join(dir, ".git")
  if (statSync(entry, { throwIfNoEntry: false })?.isFile() !== true) return false
  const gitDir = /^gitdir: (.+)$/m.exec(readFileSync(entry, "utf8"))?.[1]
  return gitDir !== undefined && existsSync(join(resolve(dir, gitDir), "commondir"))
}

/**
 * The project handbooks that a session finds when it starts in the directory: the one of the
 * repository first, the one of a project inside of it last.
 *
 * A handbook also holds for the folders below its project, so its folder is the topmost one in which
 * a session still finds the handbook.
 */
export function findHandbooks(registry: TargetRegistry, configDir: string, dir: string): ProjectHandbook[] {
  const ids = findHandbookIds(registry, configDir, dir)
  const topmost = new Map(ids.map((id) => [id, dir]))
  let folder = dir
  let still = ids
  while (still.length > 0 && !isLinkedWorktree(folder) && dirname(folder) !== folder) {
    folder = dirname(folder)
    const known = findHandbookIds(registry, configDir, folder)
    still = still.filter((id) => known.includes(id))
    for (const id of still) topmost.set(id, folder)
  }
  return ids.map((id) => ({ id, dir: topmost.get(id)! }))
}
