import { statSync } from "node:fs"

/**
 * The facts about a file of the history.
 *
 * The store and the archive both ask the same two questions about a file — when did it
 * change last, and how big is it — so the answers live in one place.
 */

/** The moment a file changed last, or nothing when the file is gone. */
export function mtimeOf(path: string): number | undefined {
  try {
    return statSync(path).mtimeMs
  } catch {
    return undefined
  }
}

/** The size of a file, or zero when the file is gone. */
export function sizeOf(path: string): number {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}
