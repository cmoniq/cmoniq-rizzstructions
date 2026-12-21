/**
 * The index of a project: which requirement claims which file.
 *
 * Reqcoon's report knows the links of every requirement of a project. This module turns that
 * report into the index the reminder asks with: every known file of the project, the
 * requirements that claim it, and the kinds of link that reach it.
 */

import {
  ancestorDirs,
  isAbsolutePath,
  normalizePath,
  relativeTo,
  type ChainEpic,
  type ChainPrq,
  type ChainSrq,
  type ChainSystem,
  type ChainUc,
} from "./chain-report.js"

/** One artefact of the chain, named in the conditional instruction. */
export interface ChainArtefactRef {
  readonly id: string
  readonly title?: string
  readonly file?: string
}

/** The requirement chain a touched file belongs to. */
export interface ChainLink {
  readonly system: string
  readonly srq: ChainSrq
  readonly ucs: readonly ChainArtefactRef[]
  readonly epics: readonly ChainArtefactRef[]
  readonly prqs: readonly ChainArtefactRef[]
  readonly tests: readonly string[]
  readonly docs: readonly string[]
}

/**
 * The kind of link that reaches a file.
 *
 * `impl`, `requirement` and `ancestor` carry the requirement itself: an edit of such a file
 * changes what the requirement demands. `test` and `doc` are the evidence of a requirement:
 * they move with the chain, but an edit of them does not move it.
 */
export type ChainClaimKind = "impl" | "requirement" | "ancestor" | "test" | "doc"

/** The claim kinds that carry the requirement itself. */
export const CARRIES_THE_REQUIREMENT = new Set<ChainClaimKind>(["impl", "requirement", "ancestor"])

/** One requirement that claims a file, and the kinds of link that reach it. */
export interface ChainClaim {
  readonly srq: ChainSrq
  /** The kinds of link that reach the file — one file can be the implementation of one requirement and a test of another. */
  readonly kinds: Set<ChainClaimKind>
}

export interface SystemIndex {
  readonly system: ChainSystem
  readonly id: string
  readonly name: string
  readonly mode: "internal" | "external"
  readonly rootDir?: string
  /** Every known file of the project and the requirements that claim it. */
  readonly byFile: Map<string, ChainClaim[]>
  readonly knownFiles: Set<string>
  /** Directories the report knows — the tracked surface of the project. */
  readonly knownDirs: Set<string>
  readonly orphanFiles: Set<string>
  readonly ucs: Map<string, ChainUc>
  readonly epics: Map<string, ChainEpic>
  readonly prqs: Map<string, ChainPrq>
}

function addKnownFile(index: SystemIndex, path: string | undefined): void {
  if (!path) return
  const rel = normalizePath(path)
  if (!rel) return
  index.knownFiles.add(rel)
  for (const dir of ancestorDirs(rel)) index.knownDirs.add(dir)
}

/**
 * Record that a requirement claims a file.
 *
 * The kind of the link matters: the same file can be the implementation of one requirement
 * and the test of another, and only the implementation carries the requirement itself.
 */
function addClaim(
  index: SystemIndex,
  path: string | undefined,
  srq: ChainSrq,
  kind: ChainClaimKind,
): void {
  if (!path) return
  const rel = normalizePath(path)
  if (!rel) return
  addKnownFile(index, rel)
  const claims = index.byFile.get(rel) ?? []
  // The same requirement can reach a file twice (its own document is also a linked doc).
  const claim = claims.find((c) => c.srq.id === srq.id)
  if (claim) claim.kinds.add(kind)
  else claims.push({ srq, kinds: new Set([kind]) })
  index.byFile.set(rel, claims)
}

export function indexSystem(system: ChainSystem): SystemIndex {
  const index: SystemIndex = {
    system,
    id: system.id,
    name: system.name ?? system.id,
    mode: system.mode === "external" ? "external" : "internal",
    rootDir: system.rootDir,
    byFile: new Map(),
    knownFiles: new Set(),
    knownDirs: new Set(),
    orphanFiles: new Set(),
    ucs: new Map(),
    epics: new Map(),
    prqs: new Map(),
  }

  for (const prq of system.prqs ?? []) {
    index.prqs.set(prq.id, prq)
    addKnownFile(index, prq.file)
    for (const epic of prq.epics ?? []) {
      index.epics.set(epic.id, epic)
      addKnownFile(index, epic.file)
      for (const uc of epic.ucs ?? []) {
        index.ucs.set(uc.id, uc)
        addKnownFile(index, uc.file)
      }
    }
    for (const uc of prq.directUcs ?? []) {
      index.ucs.set(uc.id, uc)
      addKnownFile(index, uc.file)
    }
  }
  for (const uc of system.unattachedUcs ?? []) {
    index.ucs.set(uc.id, uc)
    addKnownFile(index, uc.file)
  }

  for (const srq of system.srqs ?? []) {
    addClaim(index, srq.file, srq, "requirement")
    for (const entry of srq.impl ?? []) addClaim(index, entry.path, srq, "impl")
    for (const entry of srq.tests ?? []) addClaim(index, entry.path, srq, "test")
    for (const entry of srq.docs ?? []) addClaim(index, entry.path, srq, "doc")

    // A requirement also owns the documents of its ancestors: editing the use case or the
    // epic moves the requirement with it.
    for (const ucId of srq.serves ?? []) {
      const uc = index.ucs.get(ucId)
      if (!uc) continue
      addClaim(index, uc.file, srq, "ancestor")
      for (const epicId of uc.epics ?? []) {
        const epic = index.epics.get(epicId)
        if (!epic) continue
        addClaim(index, epic.file, srq, "ancestor")
        for (const prq of system.prqs ?? []) {
          if ((prq.epics ?? []).some((e) => e.id === epic.id)) {
            addClaim(index, prq.file, srq, "ancestor")
          }
        }
      }
      for (const prqId of uc.prqs ?? []) {
        const prq = index.prqs.get(prqId)
        if (prq) addClaim(index, prq.file, srq, "ancestor")
      }
    }
  }

  for (const row of system.reverseImpl ?? []) {
    const rel = normalizePath(row.path)
    if (!rel) continue
    addKnownFile(index, rel)
    if (row.orphan) index.orphanFiles.add(rel)
  }

  return index
}

/**
 * The paths a touched file can have inside a project: relative to the project root, or
 * relative to the workspace root when the project lives inside the workspace.
 */
function candidateRelatives(
  file: string,
  index: SystemIndex,
  workspaceRoot: string | undefined,
): string[] {
  const candidates: string[] = []
  if (isAbsolutePath(file)) {
    if (index.rootDir) {
      const rel = relativeTo(index.rootDir, file)
      if (rel) candidates.push(rel)
    }
    if (workspaceRoot && index.rootDir) {
      const fromWorkspace = relativeTo(workspaceRoot, file)
      const prefix = relativeTo(workspaceRoot, index.rootDir)
      if (fromWorkspace && prefix) candidates.push(normalizePath(`${prefix}/${fromWorkspace}`))
    }
  } else {
    candidates.push(file)
    if (workspaceRoot && index.rootDir) {
      const prefix = relativeTo(workspaceRoot, index.rootDir)
      if (prefix) candidates.push(normalizePath(`${prefix}/${file}`))
    }
  }
  return [...new Set(candidates.filter((c) => c.length > 0))]
}

export interface ResolvedFile {
  /** The path of the file inside the project, when the project knows it. */
  readonly known?: string
  /** Every path the file can have inside the project. */
  readonly candidates: readonly string[]
}

export function resolveInSystem(
  file: string,
  index: SystemIndex,
  workspaceRoot: string | undefined,
): ResolvedFile | undefined {
  const candidates = candidateRelatives(file, index, workspaceRoot)
  if (candidates.length === 0) return undefined

  for (const candidate of candidates) {
    if (index.knownFiles.has(candidate)) return { known: candidate, candidates }
  }

  // An unknown file can only be reported by a project that owns the directory it sits in.
  if (!index.rootDir) return undefined
  if (isAbsolutePath(file) && !relativeTo(index.rootDir, file)) {
    const fromWorkspace = workspaceRoot ? relativeTo(workspaceRoot, file) : undefined
    const prefix = workspaceRoot ? relativeTo(workspaceRoot, index.rootDir) : undefined
    if (!fromWorkspace || !prefix) return undefined
    return { candidates }
  }
  return { candidates }
}

/** Whether the file sits in a directory the report knows — the tracked surface of the project. */
export function isInTrackedSurface(index: SystemIndex, rel: string): boolean {
  const dir = rel.split("/").slice(0, -1).join("/")
  for (const known of index.knownDirs) {
    if (dir === known) return true
    if (dir.startsWith(`${known}/`)) return true
  }
  return false
}

/**
 * The manifest of a project — the file in which the links of its requirements are written.
 *
 * The path is relative to the workspace root when the manifest lives in it, so the agent
 * reads the same path the user does.
 */
export function manifestOf(index: SystemIndex, workspaceRoot: string | undefined): string {
  const manifest = index.system.manifestPath
  if (!manifest) return `.reqcoon/projects/${index.id}.toml`
  const relative = workspaceRoot ? relativeTo(workspaceRoot, manifest) : undefined
  return relative ?? manifest
}

export function buildLink(index: SystemIndex, srq: ChainSrq): ChainLink {
  const ucs: ChainArtefactRef[] = []
  const epics: ChainArtefactRef[] = []
  const prqs: ChainArtefactRef[] = []

  for (const ucId of srq.serves ?? []) {
    const uc = index.ucs.get(ucId)
    if (!uc) continue
    ucs.push({ id: uc.id, title: uc.title, file: uc.file })
    for (const epicId of uc.epics ?? []) {
      const epic = index.epics.get(epicId)
      if (!epic) continue
      if (!epics.some((e) => e.id === epic.id)) {
        epics.push({ id: epic.id, title: epic.title, file: epic.file })
      }
      for (const prq of index.system.prqs ?? []) {
        if ((prq.epics ?? []).some((e) => e.id === epic.id) && !prqs.some((p) => p.id === prq.id)) {
          prqs.push({ id: prq.id, title: prq.title, file: prq.file })
        }
      }
    }
    for (const prqId of uc.prqs ?? []) {
      const prq = index.prqs.get(prqId)
      if (prq && !prqs.some((p) => p.id === prq.id)) {
        prqs.push({ id: prq.id, title: prq.title, file: prq.file })
      }
    }
  }

  return {
    system: index.name,
    srq,
    ucs,
    epics,
    prqs,
    tests: (srq.tests ?? []).map((t) => normalizePath(t.path)),
    docs: (srq.docs ?? []).map((d) => normalizePath(d.path)),
  }
}
