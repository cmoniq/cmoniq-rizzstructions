/**
 * Finds the rule files of a directory: the files in which a project states rules for agents or
 * contributors (`SRQ-RIZ-097`).
 *
 * In a git repository git lists the files, so an ignored file does not count. Elsewhere the folders
 * are read one by one, the nearest first.
 */
import { spawnSync } from "node:child_process"
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync, type Dirent } from "node:fs"
import { dirname, join } from "node:path"

/** The names of agent instructions and contribution guides, exact in upper and lower case. */
const RULE_FILE_NAMES: ReadonlySet<string> = new Set([
  "AGENTS.md",
  "CLAUDE.md",
  "GEMINI.md",
  ".cursorrules",
  "CONTRIBUTING.md",
])
/** Rule files that only their folder tells apart from other files. */
const RULE_FILE_PLACE = /(?:^|\/)(?:\.github\/copilot-instructions\.md|\.cursor\/rules\/(?:.+\/)?[^/]+\.mdc?)$/
/** Folders with the code of others, whose rules do not hold for the project. */
const DEPENDENCY_FOLDERS: ReadonlySet<string> = new Set([
  "node_modules",
  "bower_components",
  "vendor",
  "third_party",
  "site-packages",
  ".venv",
  "venv",
  "Pods",
])
/** A large repository takes a tenth of a second; a home directory with a network drive would take minutes. */
const SEARCH_TIME_MS = 5000
/** The list of a repository with half a million files fits. */
const GIT_OUTPUT_LIMIT = 256 * 1024 * 1024
/** The mode with which git lists another repository inside of the repository. */
const SUBMODULE_MODE = "160000"

/** What one step of the search finds: files, and folders in which the search goes on. */
interface Listing {
  readonly files: readonly string[]
  readonly folders: readonly string[]
}

/** The rule files, and the time after which the search stopped when it could not read every folder. */
export interface FoundRuleFiles {
  /** Paths relative to the directory, with `/`; the files at the top come first. */
  readonly files: readonly string[]
  readonly stoppedAfterMs?: number
}

function listWithGit(dir: string, end: number): Listing | undefined {
  const run = (...options: string[]) =>
    spawnSync("git", ["-C", dir, "ls-files", "-z", ...options], {
      encoding: "utf8",
      maxBuffer: GIT_OUTPUT_LIMIT,
      timeout: Math.max(1, Math.ceil(end - performance.now())),
    })
  const tracked = run("--stage")
  const untracked = run("--others", "--exclude-standard")
  if (tracked.status !== 0 || untracked.status !== 0) return undefined
  // "<mode> <object> <stage>\t<path>"
  const entries = tracked.stdout.split("\0").filter(Boolean).map((line) => ({
    mode: line.slice(0, SUBMODULE_MODE.length),
    path: line.slice(line.indexOf("\t") + 1),
  }))
  const others = untracked.stdout.split("\0").filter(Boolean)
  // Git names nothing: the directory is empty, or a repository above ignores it as a whole.
  if (entries.length === 0 && others.length === 0) return undefined
  return {
    files: [...entries.filter(({ mode }) => mode !== SUBMODULE_MODE).map(({ path }) => path), ...others],
    folders: [
      ...entries.filter(({ mode }) => mode === SUBMODULE_MODE).map(({ path }) => path),
      ...others.filter((path) => path.endsWith("/")).map((path) => path.slice(0, -1)),
    ],
  }
}

function listFolder(dir: string): Listing {
  let entries: Dirent[]
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    // A folder that cannot be read holds no rule that an agent could follow; the search goes on.
    return { files: [], folders: [] }
  }
  return {
    files: entries.filter((entry) => !entry.isDirectory()).map((entry) => entry.name),
    folders: entries.filter((entry) => entry.isDirectory() && entry.name !== ".git").map((entry) => entry.name),
  }
}

const isDependency = (path: string) => path.split("/").some((name) => DEPENDENCY_FOLDERS.has(name))
const isRuleFile = (path: string) => RULE_FILE_NAMES.has(path.slice(path.lastIndexOf("/") + 1)) || RULE_FILE_PLACE.test(path)

/** Every file with the name of a rule file, whatever it holds. */
function findByName(projectDir: string, timeLimitMs: number): FoundRuleFiles {
  const end = performance.now() + timeLimitMs
  const files = new Set<string>()
  const folders = [""]
  // The list grows while the loop reads it: every folder adds its subfolders at the end.
  for (const folder of folders) {
    if (performance.now() >= end) return { files: [...files], stoppedAfterMs: timeLimitMs }
    const dir = join(projectDir, folder)
    const inside = (path: string) => (folder ? `${folder}/${path}` : path)
    const askGit = folder === "" || existsSync(join(dir, ".git"))
    const listing = (askGit ? listWithGit(dir, end) : undefined) ?? listFolder(dir)
    for (const path of listing.files.map(inside)) if (isRuleFile(path) && !isDependency(path)) files.add(path)
    folders.push(...listing.folders.map(inside).filter((path) => !isDependency(path)))
  }
  return { files: [...files] }
}

/** Whether the file says nothing itself: it is empty or only imports other rule files, as in `@AGENTS.md`. */
function onlyImports(projectDir: string, file: string, ruleFiles: ReadonlySet<string>): boolean {
  const statements = readFileSync(join(projectDir, file), "utf8")
    .replace(/<!--[\s\S]*?-->/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
  return statements.every((line) => {
    const imported = /^@(\S+)$/.exec(line)?.[1]
    return imported !== undefined && ruleFiles.has(join(dirname(file), imported).replaceAll("\\", "/"))
  })
}

const depthOf = (path: string) => path.split("/").length

/** The rule files of the directory and its subdirectories. */
export function findRuleFiles(projectDir: string, timeLimitMs = SEARCH_TIME_MS): FoundRuleFiles {
  const { files, stoppedAfterMs } = findByName(projectDir, timeLimitMs)
  const existing = files.filter((file) => statSync(join(projectDir, file), { throwIfNoEntry: false })?.isFile())
  // `CLAUDE.md` is often a link to `AGENTS.md`: the text counts once, under the name of the file itself.
  const isLink = (file: string) => lstatSync(join(projectDir, file)).isSymbolicLink()
  const byText = new Map<string, string>()
  for (const file of [...existing.filter((path) => !isLink(path)), ...existing.filter(isLink)]) {
    const text = realpathSync(join(projectDir, file))
    if (!byText.has(text)) byText.set(text, file)
  }
  const single = new Set(byText.values())
  return {
    files: [...single]
      .filter((file) => !onlyImports(projectDir, file, single))
      .sort((left, right) => depthOf(left) - depthOf(right) || left.localeCompare(right, "en")),
    ...(stoppedAfterMs !== undefined ? { stoppedAfterMs } : {}),
  }
}
