/**
 * Finds the possible places of a rule: the files, the folders and the commands at which a rule of the
 * project may belong (`SRQ-RIZ-104`).
 *
 * No program can tell how many rules a section holds. It can read which files and folders the section
 * names, and it knows the commands with which work leaves a project. Whether a rule belongs to one of
 * them is for the agent to decide.
 */
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs"
import { join, posix } from "node:path"
import { listSections, type Section, type SectionName } from "./find-open-sections.js"
import { toOneLine } from "./to-one-line.js"

/** A section of a rule file; the path of the file is relative to the project directory. */
export interface SectionOfFile {
  readonly file: string
  readonly section: SectionName
}

/** A file or a folder, relative to the project directory and with a slash at the end of a folder, or a command. */
export type PossiblePlace = { readonly sections: readonly SectionOfFile[] } & (
  | { readonly path: string; readonly command?: undefined }
  | { readonly command: string; readonly path?: undefined }
)

/** A section together with what stands in it. */
type ReadSection = Section & SectionOfFile

const CODE_MARK = /`+([^`]+)`+/g
/** `docs` alone can also be the name of a branch, a script or a package. */
const PATH_SIGN = /[/.]/
/** What stands for a part of a path that changes: `*`, `{a,b}`, `<name>`, `$NAME`. */
const WILDCARD = /[*?{}<>$]/

const GIT_COMMANDS = ["git commit", "git push"] as const
/** The hosts with a command line of their own, and what shows that a repository lies there. */
const HOSTS = [
  { inUrl: "github", inRepository: ".github/", commands: ["gh pr create", "gh issue create"] },
  { inUrl: "gitlab", inRepository: ".gitlab-ci.yml", commands: ["glab mr create", "glab issue create"] },
] as const
/** Git answers at once; only a drive that hangs takes longer. */
const GIT_TIME_MS = 5000

function readSections(projectDir: string, ruleFiles: readonly string[]): ReadSection[] {
  return ruleFiles.flatMap((file) => listSections(readFileSync(join(projectDir, file), "utf8")).map((section) => ({ ...section, file })))
}

/** The part of a path before its first wildcard: `src/**\/*.ts` names the folder `src`. */
function cutAtWildcard(path: string): string {
  const names = path.split("/")
  const open = names.findIndex((name) => WILDCARD.test(name))
  if (open < 0) return path
  // `bin/run <name>` is a command, and `bin` is a path inside of it.
  return /\s/.test(path) ? "" : names.slice(0, open).join("/")
}

/** The file or the folder at a path inside of the project; undefined when there is none. */
function findPath(projectDir: string, written: string): string | undefined {
  const path = posix.normalize(written).replace(/\/+$/, "")
  if (path === "." || path === "" || path === ".." || path.startsWith("../")) return undefined
  try {
    const found = statSync(join(projectDir, path), { throwIfNoEntry: false })
    return found && (found.isDirectory() ? `${path}/` : path)
  } catch {
    // A text that no file system takes as a path, or a folder that cannot be read.
    return undefined
  }
}

/** The files and folders that a section names, each alone in code marks. */
function listNamedPaths(projectDir: string, { file, text }: ReadSection): string[] {
  const marked = text.flatMap((line) => [...line.matchAll(CODE_MARK)].map((match) => match[1]!.trim()))
  return marked.filter((word) => PATH_SIGN.test(word)).map(cutAtWildcard).filter(Boolean).flatMap((path) =>
    findPath(projectDir, posix.join(posix.dirname(file), path)) ?? findPath(projectDir, posix.join(".", path)) ?? [],
  )
}

function readRemoteUrls(repoRoot: string): string[] {
  const { status, stdout } = spawnSync("git", ["-C", repoRoot, "remote", "-v"], { encoding: "utf8", timeout: GIT_TIME_MS })
  // "<name>\t<url> (fetch)"
  return status === 0 ? stdout.split("\n").flatMap((line) => line.split("\t")[1] ?? []) : []
}

function listCommands(repoRoot: string): string[] {
  const urls = readRemoteUrls(repoRoot).map((url) => url.toLowerCase())
  const hosts = HOSTS.filter(({ inUrl, inRepository }) => urls.some((url) => url.includes(inUrl)) || existsSync(join(repoRoot, inRepository)))
  return [...GIT_COMMANDS, ...hosts.flatMap(({ commands }) => commands)]
}

const toSectionOfFile = ({ file, section }: ReadSection): SectionOfFile => ({ file, section })

/** The possible places of a rule: the files and folders in the order in which the rule files name them, then the commands. */
export function findPossiblePlaces(projectDir: string, ruleFiles: readonly string[], repoRoot: string | null): PossiblePlace[] {
  if (ruleFiles.length === 0) return []
  const sections = readSections(projectDir, ruleFiles)
  // `CLAUDE.md` can be a link to `AGENTS.md`, and then both names are the rule file.
  const own = new Set(ruleFiles.map((file) => realpathSync(join(projectDir, file))))
  const byPath = new Map<string, SectionOfFile[]>()
  for (const section of sections) {
    for (const path of new Set(listNamedPaths(projectDir, section))) {
      if (!own.has(realpathSync(join(projectDir, path)))) byPath.set(path, [...(byPath.get(path) ?? []), toSectionOfFile(section)])
    }
  }
  const commands = repoRoot === null ? [] : listCommands(repoRoot)
  return [
    ...[...byPath].map(([path, naming]) => ({ path, sections: naming })),
    ...commands.map((command) => ({
      command,
      sections: sections.filter(({ text, code }) => toOneLine([...text, ...code].join(" ")).includes(command)).map(toSectionOfFile),
    })),
  ]
}
