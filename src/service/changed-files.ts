import { existsSync, realpathSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path"
import { scoreDeterministicTargets } from "../classifier/identify.js"
import type { ExtractedTargetSignals, TargetIdentificationResult } from "../targets/types.js"
import { effectiveRepoForPath } from "./handbook-signals.js"

/**
 * The files a session changed, and the project they belong to.
 *
 * Which project is worked on is a fact of the changed files, whatever changed them: an edit names
 * its file itself, and what a shell command wrote is known from rattorney, which reads the command
 * and publishes the files with the contract of the session.
 */

/** Where a call runs: the paths of a change are relative to it, and it names the repository of the session. */
export interface CallPlace {
  readonly cwd?: string
  readonly repo?: string
}

/** The files one call changed. */
export interface FileChange {
  /** The files, in the order the call wrote them. */
  readonly paths: readonly string[]
  /** When the call changed them, in milliseconds since the epoch. */
  readonly at: number
}

/** The strings of a value that is a list. */
function stringsOf(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "") : []
}

/** The change the contract of the session names: the files the last changing call wrote. */
export function publishedChangeOf(contract: unknown): FileChange | undefined {
  const change = (contract as { lastWrite?: { at?: unknown; paths?: unknown } } | undefined)?.lastWrite
  if (typeof change?.at !== "string") return undefined
  const at = Date.parse(change.at)
  const paths = stringsOf(change.paths)
  return Number.isNaN(at) || paths.length === 0 ? undefined : { paths, at }
}

/**
 * Every file the session has changed, as the contract names them - in the order of their names.
 *
 * Without a contract nobody knows: a service that has just started again has not heard of the
 * changes the session made before.
 */
export function changedFilesOf(contract: unknown): readonly string[] | undefined {
  const paths = (contract as { paths?: unknown } | undefined)?.paths
  return Array.isArray(paths) ? stringsOf(paths) : undefined
}

/** Where a changed file really lies. */
interface RealPlace {
  /** The path behind the links; a folder ends in `/.`, so that it counts as its own folder. */
  readonly path: string
  /** The nearest folder of the path that is still there. */
  readonly folder: string
}

/**
 * Where a path really lies, or nothing when nobody knows the folder it is relative to.
 *
 * A link leads to the files behind it: the configuration of an agentic IDE may be a link into a
 * repository. A folder that is gone counts as the one above it, because a command may have
 * removed the folder it wrote to.
 */
function realPlaceOf(path: string, cwd: string | undefined): RealPlace | undefined {
  if (!isAbsolute(path) && !cwd) return undefined
  const gone: string[] = []
  let known = resolve(cwd ?? "/", path)
  while (!existsSync(known)) {
    gone.unshift(basename(known))
    known = dirname(known)
  }
  const real = realpathSync(known)
  const isFolder = statSync(real).isDirectory()
  const end = gone.length === 0 && isFolder ? "/." : ""
  return { path: join(real, ...gone) + end, folder: isFolder ? real : dirname(real) }
}

/** The path of a file behind its links; the path as it is written when nobody knows its folder. */
export function realPathOf(path: string, cwd: string | undefined): string {
  return realPlaceOf(path, cwd)?.path ?? path
}

/** Whether a folder lies in a git repository, however deep. */
function liesInRepository(folder: string): boolean {
  for (let current = folder; ; current = dirname(current)) {
    if (existsSync(join(current, ".git"))) return true
    if (dirname(current) === current) return false
  }
}

/** Whether a folder lies below the folder of the machine for temporary files. */
function isTemporary(folder: string): boolean {
  return [tmpdir(), "/tmp"].some((root) => {
    if (!existsSync(root)) return false
    const fromRoot = relative(realpathSync(root), folder)
    return !fromRoot.startsWith("..") && !isAbsolute(fromRoot)
  })
}

/**
 * What says something about a place: the repositories and the paths of the projects.
 *
 * A host is no part of a path. The registry also reads hosts out of the description of a project,
 * so a project that only mentions a repository would claim every file in the folder of that name -
 * and two such projects would cancel each other and the right one with them.
 */
function placeSignalsOf(signals: Map<string, ExtractedTargetSignals>): Map<string, ExtractedTargetSignals> {
  return new Map([...signals].map(([id, signal]) => [id, { ...signal, hosts: [] }]))
}

/**
 * The project of one changed file.
 *
 * The repository the file lies in decides, together with the path of the file. A file outside
 * every repository belongs to a project only when its path names one - wherever the session
 * runs - and a temporary file outside every repository belongs to none: the notes of an agent
 * and its copies of a project are not the work.
 */
function projectOfFile(
  path: string,
  place: CallPlace,
  signals: Map<string, ExtractedTargetSignals>,
): TargetIdentificationResult | undefined {
  const real = realPlaceOf(path, place.cwd)
  const inRepository = !real || liesInRepository(real.folder)
  if (real && !inRepository && isTemporary(real.folder)) return undefined
  const file = real?.path ?? path
  const repo = inRepository ? effectiveRepoForPath(file, place.cwd, place.repo, signals) : undefined
  return scoreDeterministicTargets({ paths: [file], ...(repo ? { repo } : {}) }, placeSignalsOf(signals)).winner
}

/**
 * The project of changed files, or nothing when none of them belongs to a project.
 *
 * The last file that belongs to a project decides, as if the files were edited one by one.
 */
export function projectOfFiles(
  paths: readonly string[],
  place: CallPlace,
  signals: Map<string, ExtractedTargetSignals>,
): TargetIdentificationResult | undefined {
  for (const path of [...paths].reverse()) {
    const project = projectOfFile(path, place, signals)
    if (project) return project
  }
  return undefined
}

/**
 * The changed files that belong to a project, resolved behind symlinks (keeping the link path too
 * when it differs so rules matching either path hear it). Files outside every project are left out.
 */
export function projectFilesOf(
  paths: readonly string[],
  place: CallPlace,
  signals: Map<string, ExtractedTargetSignals>,
): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  const add = (value: string): void => {
    if (value && !seen.has(value)) {
      seen.add(value)
      result.push(value)
    }
  }
  for (const path of paths) {
    if (!projectOfFile(path, place, signals)) continue
    add(realPathOf(path, place.cwd))
    add(path)
  }
  return result
}

/** The answer while a session has a focus and has changed no file of a project: none is worked on yet. */
export const NO_PROJECT_YET: TargetIdentificationResult = {
  target: "",
  handbooks: [],
  unmatched: true,
  layer: "deterministic",
  confidence: 1,
  reason: "the session has a focus and has changed no file of a project yet",
}
