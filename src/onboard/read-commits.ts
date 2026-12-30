/**
 * Reads the last commits of a project with git: the files that each commit adds or changes, and the lines
 * with certain texts that it adds (`SRQ-RIZ-106`).
 *
 * A path begins at the root of the repository, because the reminder of a rule compares its place with the
 * same text.
 */
import { spawnSync } from "node:child_process"
import { COMMITS_NOT_READ } from "../logging/events.js"
import { reportWarning } from "../logging/output.js"
import { REPOSITORY_VARIABLE } from "../service/added-lines.js"

/** The present work of a project shows in them, and git reads them in less than half a second. */
const MAX_COMMITS = 100
/** In a repository with a million commits git would search for minutes for a folder that seldom changes. */
const GIT_TIME_MS = 5000
/** Six times what the largest measured project prints; a project that commits its built files can print more. */
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024

/** The settings of the developer that would change the answer; and a clone without its texts must not load them now. */
const SETTINGS = ["log.showRoot=true", "log.showSignature=false", "diff.relative=false", "core.quotePath=false", "protocol.allow=never"]
/** Every commit counts that changes a file in the folder, also one on a branch of which a merge took nothing over. */
const LAST_COMMITS = [`-${MAX_COMMITS}`, "--no-merges", "--full-history", "--format=%x00%H", "--no-renames", "--ignore-submodules=all"]
const NAMES = ["--name-status", "-z"]
const LINES = ["-p", "-U0", "--no-prefix", "--no-color", "--no-textconv"]
const DELETED = "D"

/** A commit with the files that it adds or changes. */
export interface Commit {
  readonly id: string
  readonly files: readonly string[]
}

/** A line that a commit adds to a file. */
export interface AddedLine {
  readonly commit: string
  readonly file: string
  readonly line: string
}

/** What git answers about the last commits that change a file in the folder; the empty text after a warning. */
function readLog(projectDir: string, what: string, options: readonly string[]): string {
  // A new repository has no HEAD yet: git leaves the name out and answers with nothing.
  const args = ["-C", projectDir, ...SETTINGS.flatMap((setting) => ["-c", setting]), "log", ...LAST_COMMITS, ...options, "--ignore-missing", "HEAD", "--", "."]
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !REPOSITORY_VARIABLE.test(name)))
  const { status, stdout, stderr, error } = spawnSync("git", args, { env, encoding: "utf8", timeout: GIT_TIME_MS, maxBuffer: MAX_OUTPUT_BYTES })
  if (status === 0) return stdout
  reportWarning(
    `WARNING: git could not read ${what}, so the check does not ask about ${options === LINES ? "the place of a rule at a text" : "the place of a rule"}.\n` +
      `  The answer of git: ${error?.message ?? stderr.trim()}\n` +
      "  The way out: every other step of the check holds; correct what git names and run the check again.",
    COMMITS_NOT_READ,
    { projectDir },
  )
  return ""
}

/** The last commits, the newest one first. */
export function readCommits(projectDir: string): Commit[] {
  const answer = readLog(projectDir, `the last ${MAX_COMMITS} commits of ${projectDir}`, NAMES)
  // "\0<id>\0\n<status>\0<file>\0<status>\0<file>\0", and the next commit begins with one more "\0"
  return `\0${answer}`.split("\0\0").slice(1).map((commit) => {
    const [id = "", ...entries] = commit.split("\0")
    return { id, files: entries.filter((_, index) => index % 2 === 1 && entries[index - 1]!.trim() !== DELETED) }
  })
}

/** The lines with one of the texts that the last commits add, the newest commit first. */
export function readAddedLines(projectDir: string, texts: readonly string[]): AddedLine[] {
  if (texts.length === 0) return []
  const answer = readLog(projectDir, `the lines that the last ${MAX_COMMITS} commits of ${projectDir} add`, LINES)
  const added: AddedLine[] = []
  let commit = ""
  let file = ""
  let inHunk = false
  for (const line of answer.split("\n")) {
    if (line.startsWith("\0")) commit = line.slice(1)
    // In a hunk every line stands behind a sign, so only the head of the next file can begin like this.
    else if (line.startsWith("diff --git ")) inHunk = false
    else if (line.startsWith("@@ ")) inHunk = true
    // Behind a name with a space git writes a tab.
    else if (!inHunk && line.startsWith("+++ ")) file = line.slice(4).replace(/\t$/, "")
    else if (line.startsWith("+") && texts.some((text) => line.includes(text, 1))) added.push({ commit, file, line: line.slice(1) })
  }
  return added
}
