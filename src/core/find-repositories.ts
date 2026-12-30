import { readdirSync } from "node:fs"
import { homedir } from "node:os"
import { isAbsolute, resolve } from "node:path"
import { findGitRoot } from "./find-project-root.js"

/** What stands between two words of a shell command, and of a script that the command holds. */
const BETWEEN_WORDS = /(?<!\\)[\s"'`;|&<>(){}=,]+/

/** A home directory at the start of a path, as a shell reads it. */
const HOME = /^(?:~|\$HOME)(?=\/|$)/

/** On Windows such a word names a computer of the network, and looking for it can take seconds. */
const NETWORK_PATH = /^[\\/]{2}/

/** No system opens a longer path, and a file that a command holds as one word is much longer. */
const MAX_PATH_LENGTH = 4096

/** The words of a command. A quoted part is taken whole as well: a folder can have a blank in its name. */
function wordsOf(command: string): string[] {
  return [...command.split(BETWEEN_WORDS), ...command.split(/["']/)]
    .map((word) => word.replaceAll("\\ ", " "))
    .filter((word) => word !== "" && word.length <= MAX_PATH_LENGTH && !NETWORK_PATH.test(word))
}

/** How a relative path into a folder, or out of it, can begin. */
function beginningsIn(dir: string): ReadonlySet<string> {
  try {
    return new Set([".", "..", ...readdirSync(dir)])
  } catch {
    return new Set()
  }
}

/**
 * The git repositories that a tool call can write to.
 *
 * It is the repository in which the call runs, the one of its file, and every one with a path that
 * the command names: `cd ../shop && sed -i …` writes to another repository than the one it starts in.
 */
export function findRepositories(call: { readonly dir?: string; readonly path?: string; readonly command?: string }): readonly string[] {
  const { dir = "", path = "", command = "" } = call
  // A script in a command holds thousands of words, and almost none of them begins like a path.
  const beginnings = beginningsIn(dir)
  const places = [path, ...wordsOf(command)]
    .map((word) => word.replace(HOME, homedir()))
    .filter((word) => isAbsolute(word) || beginnings.has(word.split(/[\\/]/, 1)[0]!))
  const roots = [dir, ...new Set(places)].filter(Boolean).map((place) => findGitRoot(resolve(dir, place)))
  return [...new Set(roots.filter((root) => root !== undefined))]
}
