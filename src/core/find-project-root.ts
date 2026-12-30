import { existsSync } from "node:fs"
import { dirname, isAbsolute, join } from "node:path"

/** The nearest folder with a `.git`, from a folder upwards; a linked worktree holds a file `.git`. */
export function findGitRoot(folder: string): string | undefined {
  for (let current = folder; ; current = dirname(current)) {
    if (existsSync(join(current, ".git"))) return current
    if (dirname(current) === current) return undefined
  }
}

/**
 * The root of the project in which a tool call happens; undefined outside of a git repository.
 *
 * The directory of the session decides. The path of the call decides when the session runs outside
 * of a repository, for example in the folder that holds several projects.
 */
export function findProjectRoot(cwd: string | undefined, path: string | undefined): string | undefined {
  const root = cwd && isAbsolute(cwd) ? findGitRoot(cwd) : undefined
  return root ?? (path && isAbsolute(path) ? findGitRoot(dirname(path)) : undefined)
}
