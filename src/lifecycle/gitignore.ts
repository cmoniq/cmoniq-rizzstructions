/**
 * The `.gitignore` of the playbook of the machine.
 *
 * The store of the rizzplays is generated: the files in it are written by rizzstructions and are
 * no work of the developer. A playbook that is a git work tree ignores them, so that the work of
 * the developer stays clean and the generated files never reach a commit by accident.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

/** The entry that ignores the generated files. */
const GENERATED_ENTRY = ".generated/"

/**
 * Whether the folder lies in a git work tree.
 *
 * The work tree is found by walking up: a folder with a `.git` beside it is the root of a work
 * tree, and a folder with a `.git` file in it is a linked work tree of one.
 */
function isGitWorkTree(folder: string): boolean {
  let current = folder
  for (;;) {
    if (existsSync(join(current, ".git"))) return true
    const parent = dirname(current)
    if (parent === current) return false
    current = parent
  }
}

/**
 * Make the folder ignore the generated files, when it lies in a git work tree.
 *
 * The `.gitignore` of the folder is written when it is not there, and the entry is added when
 * it is missing. The answer says whether the folder ignores the generated files now.
 */
function ignoreGeneratedFiles(folder: string): boolean {
  if (!isGitWorkTree(folder)) return false
  const path = join(folder, ".gitignore")
  const text = existsSync(path) ? readFileSync(path, "utf8") : ""
  const lines = text.split("\n").map((line) => line.trim())
  if (lines.includes(GENERATED_ENTRY) || lines.includes(".generated")) return true
  const prefix = text.length > 0 && !text.endsWith("\n") ? "\n" : ""
  writeFileSync(path, `${text}${prefix}${GENERATED_ENTRY}\n`, "utf8")
  return true
}

/**
 * Make the folders of the machine ignore the generated files.
 *
 * The folders are the ones that hold the store of the rizzplays and the playbook of the
 * developer: a folder that lies in a git work tree gets the entry, a folder that lies in none
 * is left as it is. The answer says whether one of them ignores the generated files now.
 */
export function ignoreGeneratedFolders(folders: readonly string[]): boolean {
  return [...new Set(folders)].map(ignoreGeneratedFiles).some(Boolean)
}
