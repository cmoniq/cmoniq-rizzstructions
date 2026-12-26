/**
 * The part of reqcoon's report the chain propagation reads.
 *
 * The report is passed in as data (the object of `reqcoon report --json`, or its JSON text),
 * so the package stays free of a runtime dependency on reqcoon and no subprocess is spawned
 * per tool call.
 */

/** A file the report knows, with the hash reqcoon recorded for it. */
export interface ChainFileEntry {
  readonly path: string
  readonly exists?: boolean
  readonly sha256?: string
}

/** One requirement of the chain. */
export interface ChainSrq {
  readonly id: string
  readonly requirement?: string
  readonly alignmentState?: string
  /** The use cases the requirement serves. */
  readonly serves?: readonly string[]
  /** The requirement document itself. */
  readonly file?: string
  readonly impl?: readonly ChainFileEntry[]
  readonly tests?: readonly ChainFileEntry[]
  readonly docs?: readonly ChainFileEntry[]
}

/** One use case of the chain. */
export interface ChainUc {
  readonly id: string
  readonly title?: string
  readonly file?: string
  readonly prqs?: readonly string[]
  readonly epics?: readonly string[]
}

/** One epic of the chain. */
export interface ChainEpic {
  readonly id: string
  readonly title?: string
  readonly file?: string
  readonly ucs?: readonly ChainUc[]
}

/** The intent of the chain. */
export interface ChainPrq {
  readonly id: string
  readonly title?: string
  readonly file?: string
  readonly epics?: readonly ChainEpic[]
  readonly directUcs?: readonly ChainUc[]
}

/** reqcoon's reverse view: one implementation file and the requirements that claim it. */
export interface ChainReverseRow {
  readonly path: string
  readonly exists?: boolean
  readonly srqs?: readonly string[]
  readonly orphan?: boolean
}

/** One tracked project of the workspace. */
export interface ChainSystem {
  readonly id: string
  readonly name?: string
  /** `internal` projects report unlinked files; `external` ones never do. */
  readonly mode?: "internal" | "external"
  readonly rootDir?: string
  /** The manifest of the project — the file that holds the links of its requirements. */
  readonly manifestPath?: string
  readonly srqs?: readonly ChainSrq[]
  readonly prqs?: readonly ChainPrq[]
  readonly unattachedUcs?: readonly ChainUc[]
  readonly reverseImpl?: readonly ChainReverseRow[]
}

/** The part of reqcoon's workspace report this conditional instruction reads. */
export interface ChainReport {
  readonly workspaceRoot?: string
  readonly systems: readonly ChainSystem[]
}

export function normalizePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "")
}

export function isAbsolutePath(value: string): boolean {
  return value.startsWith("/") || /^[A-Za-z]:\//.test(value)
}

/** The path of `target` relative to `base`, or undefined when it lies outside of it. */
export function relativeTo(base: string, target: string): string | undefined {
  const b = normalizePath(base)
  const t = normalizePath(target)
  if (!b || t === b) return undefined
  return t.startsWith(`${b}/`) ? t.slice(b.length + 1) : undefined
}

/** Every directory of a path, from the file's own directory up to the root. */
export function ancestorDirs(rel: string): string[] {
  const parts = rel.split("/").slice(0, -1)
  const dirs: string[] = []
  for (let i = parts.length; i > 0; i -= 1) {
    dirs.push(parts.slice(0, i).join("/"))
  }
  return dirs
}

export function parseReport(report: ChainReport | string): ChainReport {
  if (typeof report !== "string") return report
  try {
    const parsed = JSON.parse(report) as ChainReport
    return parsed && Array.isArray(parsed.systems) ? parsed : { systems: [] }
  } catch {
    // A report that cannot be read is a report that knows nothing — never a guess.
    return { systems: [] }
  }
}
