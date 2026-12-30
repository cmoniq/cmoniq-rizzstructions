/**
 * The lines with a certain text that a tool call added to the files of a git repository (`SRQ-RIZ-100`).
 *
 * The arguments of a call do not show what it wrote: a command can run a script that writes. So the
 * files are compared before and after the call, and git makes the comparison. Both sides are compared
 * with the commit that was checked out before the call: a line that the call wrote and committed at
 * once counts, and a command that only moves commits adds no line.
 */
import { execFile } from "node:child_process"
import { lstat, readFile } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"

const run = promisify(execFile)

/** A larger new file is data that nobody typed, and reading it takes longer than the moment has. */
const MAX_NEW_FILE_BYTES = 1_000_000

/** What git may print in one comparison. */
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024

/** The variables that lead git to another repository than the directory it is given. Git sets them for its hooks. */
export const REPOSITORY_VARIABLE = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX|CEILING_DIRECTORIES)$/

/** The changed lines alone, whatever the configuration of the developer says about a diff. */
const CHANGED_LINES = ["-U0", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--ignore-submodules=all"] as const

/**
 * How the reflog names a commit that brings new lines. Every other entry brings lines that exist
 * already: a fast-forward and a merge take over the commits of others, and a rebase makes older
 * commits once more.
 */
const BRINGS_NEW_LINES = /^(?:commit|cherry-pick|revert|am)\b/

/** A repository before a call. */
export interface Checkout {
  readonly root: string
  /** The texts that the lines are searched for. */
  readonly texts: readonly string[]
  /** The commit that was checked out; a new repository has none. */
  readonly head: string | undefined
  /** What the files are compared with, before the call and after it. */
  readonly base: string
  readonly lines: LineCount
}

/**
 * How many lines with one of the texts were added, less the ones that were removed.
 *
 * The key is the line without its indentation: a line that moves to another file, or that is only
 * indented anew, is no new line.
 */
type LineCount = ReadonlyMap<string, { readonly line: string; readonly count: number }>

async function git(root: string, args: readonly string[], signal: AbortSignal): Promise<string> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !REPOSITORY_VARIABLE.test(name)))
  // Without the option git writes the index, and a command of the agent would find it locked.
  const { stdout } = await run("git", ["-C", root, "--no-optional-locks", ...args], { env, signal, maxBuffer: MAX_OUTPUT_BYTES, encoding: "utf8" })
  return stdout
}

/** Counts lines; a line without one of the texts is left out. */
class LineCounter {
  readonly lines = new Map<string, { line: string; count: number }>()
  constructor(private readonly texts: readonly string[]) {}

  add(line: string, count: number): void {
    if (!this.texts.some((text) => line.includes(text))) return
    const words = line.trim()
    const known = this.lines.get(words)
    this.lines.set(words, { line: known === undefined || count > 0 ? line : known.line, count: (known?.count ?? 0) + count })
  }

  /** Every line of a diff stands behind a sign; the names of the files stand in front of the first hunk. */
  addDiff(diff: string): void {
    let inHunk = false
    for (const line of diff.split("\n")) {
      if (line.startsWith("diff --git ")) inHunk = false
      else if (line.startsWith("@@ ")) inHunk = true
      else if (inHunk && line.startsWith("+")) this.add(line.slice(1), 1)
      else if (inHunk && line.startsWith("-")) this.add(line.slice(1), -1)
    }
  }
}

/** What the working tree holds beyond the commit: the changed files, and the new ones that git does not ignore. */
async function countLines(root: string, base: string, texts: readonly string[], signal: AbortSignal): Promise<LineCount> {
  const [diff, newFiles] = await Promise.all([
    git(root, ["diff", ...CHANGED_LINES, base, "--"], signal),
    git(root, ["ls-files", "--others", "--exclude-standard", "-z"], signal),
  ])
  const counter = new LineCounter(texts)
  counter.addDiff(diff)
  for (const name of newFiles.split("\0").filter(Boolean)) {
    signal.throwIfAborted()
    const path = join(root, name)
    // A file can be gone since git named it, and a link can lead to a device that never ends.
    const info = await lstat(path).catch(() => undefined)
    if (!info?.isFile() || info.size > MAX_NEW_FILE_BYTES) continue
    const text = await readFile(path, "utf8").catch(() => "")
    for (const line of text.split("\n")) counter.add(line, 1)
  }
  return counter.lines
}

/** The commit that is checked out; undefined in a repository without a commit. */
async function readHead(root: string, signal: AbortSignal): Promise<string | undefined> {
  try {
    return (await git(root, ["rev-parse", "--verify", "--quiet", "HEAD"], signal)).trim()
  } catch (error) {
    if ((error as { code?: unknown }).code === 1) return undefined
    throw error
  }
}

/** The tree without a file. Its name depends on the hash that the repository uses. */
async function readEmptyTree(root: string, signal: AbortSignal): Promise<string> {
  return (await git(root, ["hash-object", "-t", "tree", "/dev/null"], signal)).trim()
}

/** The commits with new lines since HEAD was last at a commit; undefined when the reflog does not reach back to it. */
async function listOwnCommits(root: string, head: string | undefined, signal: AbortSignal): Promise<readonly string[] | undefined> {
  const entries = (await git(root, ["reflog", "show", "-z", "--format=%H %gs", "HEAD", "--"], signal)).split("\0").filter(Boolean)
  const movements = head === undefined ? entries.length : entries.findIndex((entry) => entry.startsWith(`${head} `))
  if (movements < 0) return undefined
  return entries.slice(0, movements).flatMap((entry) => {
    const [commit = "", ...message] = entry.split(" ")
    return BRINGS_NEW_LINES.test(message.join(" ")) ? [commit] : []
  })
}

/** The lines that came with commits which the call did not make: a pull, a merge or a switch of the branch brought them. */
async function countForeignLines({ root, head, base, texts }: Checkout, newHead: string, signal: AbortSignal): Promise<LineCount> {
  const own = await listOwnCommits(root, head, signal)
  // Without a reflog nobody can say who made the commits, and a rule too many is better than a lost one.
  if (own === undefined) return new Map()
  const [all, made] = await Promise.all([
    git(root, ["diff", ...CHANGED_LINES, base, newHead, "--"], signal),
    own.length > 0 ? git(root, ["log", "--no-walk", "--no-merges", "--format=", "-p", ...CHANGED_LINES, ...own, "--"], signal) : "",
  ])
  const broughtLines = new LineCounter(texts)
  broughtLines.addDiff(all)
  const madeLines = new LineCounter(texts)
  madeLines.addDiff(made)
  return subtract(broughtLines.lines, madeLines.lines)
}

/** The lines of which there are more than before. */
function subtract(now: LineCount, before: LineCount): LineCount {
  return new Map(
    [...now].flatMap(([words, { line, count }]) => {
      const more = count - (before.get(words)?.count ?? 0)
      return more > 0 ? [[words, { line, count: more }] as const] : []
    }),
  )
}

/** Reads a repository before a call, as far as the texts go. */
export async function readCheckout(root: string, texts: readonly string[], signal: AbortSignal): Promise<Checkout> {
  const head = await readHead(root, signal)
  const base = head ?? (await readEmptyTree(root, signal))
  return { root, texts, head, base, lines: await countLines(root, base, texts, signal) }
}

/** The lines with one of the texts that were added since the checkout was read. */
export async function readAddedLines(before: Checkout, signal: AbortSignal): Promise<readonly string[]> {
  let added = subtract(await countLines(before.root, before.base, before.texts, signal), before.lines)
  if (added.size === 0) return []
  const newHead = await readHead(before.root, signal)
  if (newHead !== undefined && newHead !== before.head) added = subtract(added, await countForeignLines(before, newHead, signal))
  return [...added.values()].map(({ line }) => line)
}
