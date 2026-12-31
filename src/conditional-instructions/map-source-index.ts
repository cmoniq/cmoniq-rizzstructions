/**
 * Canonical file-path indexing for map `src` entries, including linked Git worktree resolution
 * to the primary checkout (SRQ-RIZ-108).
 */
import { lstatSync, readFileSync, realpathSync, statSync } from "node:fs"
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path"
import {
  cmoniqMapPath,
  cmoniqToolsPath,
  homeDir,
  readConnectionData,
  type ConnectionData,
} from "@cmoniq/cmoniq-config"
import {
  createPublicMap,
  resolveConnectionMap,
  type MapDocument,
  type MapOverlay,
  type PlacedConnection,
} from "@cmoniq/cmoniq-map"

const TRAILING_SRC_ANNOTATION = /\s*\([^)]*\)\s*$/
const SRC_ROOT_PREFIX = /^([a-zA-Z][a-zA-Z0-9_-]*):(.+)$/
const GITDIR_LINE = /^gitdir:\s*(.+)$/m

/** Indexed connections associated with one canonical file path. */
export interface IndexedMapSourceFile {
  readonly canonicalKey: string
  readonly displayPath: string
  readonly connections: PlacedConnection[]
}

/** Pre-indexed mapping from canonical file paths to the connections naming them in `src`. */
export interface MapSourceIndex {
  readonly byPath: ReadonlyMap<string, IndexedMapSourceFile>
}

interface CachedSourceIndex {
  readonly signature: string
  readonly index: MapSourceIndex
}

function expandHome(pathValue: string, env: NodeJS.ProcessEnv): string {
  return pathValue === "~" || pathValue.startsWith("~/")
    ? join(homeDir(env), pathValue.slice(1))
    : pathValue
}

/** Resolve symlinks on the longest existing prefix so non-existent targets still normalize. */
function realpathPrefix(absPath: string): string {
  const normalized = resolve(absPath)
  try {
    return realpathSync(normalized)
  } catch {
    const trailing: string[] = []
    let current = normalized
    while (true) {
      const parent = dirname(current)
      if (parent === current) return normalized
      trailing.unshift(basename(current))
      current = parent
      try {
        return join(realpathSync(current), ...trailing)
      } catch {
        // Keep walking up.
      }
    }
  }
}

/**
 * Map a file inside a linked Git worktree to the corresponding file in its primary checkout.
 *
 * Linked worktrees store a `.git` file pointing at `<primary>/.git/worktrees/<name>`, whose
 * `commondir` resolves to `<primary>/.git`. Files outside a linked worktree are returned as-is.
 */
export function resolvePrimaryCheckoutPath(filePath: string): string {
  const absPath = resolve(filePath)
  let startFolder = dirname(absPath)
  try {
    if (lstatSync(absPath).isDirectory()) startFolder = absPath
  } catch {
    // Non-existent path: start from its parent directory.
  }
  for (let folder = startFolder; ; folder = dirname(folder)) {
    const dotGit = join(folder, ".git")
    let stat: ReturnType<typeof lstatSync> | undefined
    try {
      stat = lstatSync(dotGit)
    } catch {
      stat = undefined
    }
    if (stat !== undefined) {
      if (stat.isDirectory()) return absPath
      if (stat.isFile()) {
        const primaryRoot = readPrimaryCheckoutFromGitFile(dotGit, folder)
        if (primaryRoot !== undefined) return join(primaryRoot, relative(folder, absPath))
      }
      return absPath
    }
    const parent = dirname(folder)
    if (parent === folder) return absPath
  }
}

function readPrimaryCheckoutFromGitFile(dotGitPath: string, worktreeRoot: string): string | undefined {
  let content: string
  try {
    content = readFileSync(dotGitPath, "utf8")
  } catch {
    return undefined
  }
  const match = GITDIR_LINE.exec(content)
  if (!match) return undefined
  const gitDir = resolve(worktreeRoot, match[1]!.trim())

  let commonDir: string | undefined
  try {
    const commonRaw = readFileSync(join(gitDir, "commondir"), "utf8").trim()
    if (commonRaw.length > 0) commonDir = resolve(gitDir, commonRaw)
  } catch {
    if (basename(dirname(gitDir)) === "worktrees") commonDir = dirname(dirname(gitDir))
  }
  if (!commonDir || basename(commonDir) !== ".git") return undefined
  return dirname(commonDir)
}

/** Parse `<root>:<path>` pointers from a connection's `src` string or list. */
export function parseConnectionSrcEntries(
  raw: string | readonly string[] | undefined,
): readonly { readonly root: string; readonly path: string; readonly label: string }[] {
  if (raw === undefined) return []
  const parts = typeof raw === "string" ? raw.split(/,\s*/) : raw
  const entries: { readonly root: string; readonly path: string; readonly label: string }[] = []
  let currentRoot: string | null = null

  for (const part of parts) {
    const cleaned = part.replace(TRAILING_SRC_ANNOTATION, "").trim()
    if (cleaned.length === 0) continue
    const match = SRC_ROOT_PREFIX.exec(cleaned)
    if (match) {
      const root = match[1]!
      const relPath = match[2]!.trim()
      if (relPath.length === 0) continue
      currentRoot = root
      entries.push({ root, path: relPath, label: `${root}:${relPath}` })
    } else if (currentRoot !== null) {
      entries.push({ root: currentRoot, path: cleaned, label: `${currentRoot}:${cleaned}` })
    }
  }
  return entries
}

/** Build an index from canonical primary-checkout file paths to their mapped connections. */
export function buildMapSourceIndex(
  data: ConnectionData,
  env: NodeJS.ProcessEnv = process.env,
  baseMap: MapDocument = createPublicMap(),
): MapSourceIndex {
  const overlay = data.extension.map as MapOverlay | null
  const roots = overlay?.roots ?? {}
  const resolved = resolveConnectionMap(data, baseMap)
  const byPath = new Map<string, IndexedMapSourceFile>()
  const canonicalEntries = new Map<
    string,
    { readonly entry: IndexedMapSourceFile; readonly seenIndices: Set<number> }
  >()

  const recordForPath = (
    absSrcPath: string,
    displayPath: string,
    connectionIndex: number,
    connection: PlacedConnection,
  ): void => {
    const logicalPrimary = resolvePrimaryCheckoutPath(absSrcPath)
    const canonicalKey = resolvePrimaryCheckoutPath(realpathPrefix(absSrcPath))

    let bucket = canonicalEntries.get(canonicalKey)
    if (!bucket) {
      bucket = {
        entry: { canonicalKey, displayPath, connections: [] },
        seenIndices: new Set<number>(),
      }
      canonicalEntries.set(canonicalKey, bucket)
    }
    if (!bucket.seenIndices.has(connectionIndex)) {
      bucket.seenIndices.add(connectionIndex)
      bucket.entry.connections.push(connection)
    }
    byPath.set(canonicalKey, bucket.entry)
    if (logicalPrimary !== canonicalKey && !byPath.has(logicalPrimary)) {
      byPath.set(logicalPrimary, bucket.entry)
    }
  }

  resolved.connections.forEach((connection, index) => {
    for (const pointer of parseConnectionSrcEntries(connection.src)) {
      const rootDir = roots[pointer.root]
      if (!rootDir) continue
      const absSrc = resolve(expandHome(rootDir, env), pointer.path)
      recordForPath(absSrc, pointer.label, index, connection)
    }
  })

  return { byPath }
}

/** Look up the indexed entry for a touched path, resolving relative paths, symlinks, and worktrees. */
export function lookupFileConnections(
  index: MapSourceIndex,
  filePath: string,
  baseDir?: string,
): IndexedMapSourceFile | undefined {
  const trimmed = filePath.trim()
  if (trimmed.length === 0) return undefined
  const absPath = isAbsolute(trimmed)
    ? resolve(trimmed)
    : baseDir && isAbsolute(baseDir)
      ? resolve(baseDir, trimmed)
      : undefined
  if (!absPath) return undefined

  const byReal = index.byPath.get(resolvePrimaryCheckoutPath(realpathPrefix(absPath)))
  if (byReal) return byReal
  return index.byPath.get(resolvePrimaryCheckoutPath(absPath))
}

function fileSignature(pathValue: string): string {
  try {
    const st = statSync(pathValue)
    return `${pathValue}:${st.mtimeMs}:${st.size}`
  } catch {
    return `${pathValue}:missing`
  }
}

/** Create a stat-cached index loader (or static loader when `data` is injected). */
export function createMapSourceIndexLoader(options: {
  readonly env?: NodeJS.ProcessEnv
  readonly data?: ConnectionData
  readonly baseMap?: MapDocument
}): () => MapSourceIndex | undefined {
  const env = options.env ?? process.env
  const baseMap = options.baseMap ?? createPublicMap()
  if (options.data !== undefined) {
    const staticIndex = buildMapSourceIndex(options.data, env, baseMap)
    return () => staticIndex
  }

  let cached: CachedSourceIndex | undefined
  return () => {
    const signature = `${fileSignature(cmoniqMapPath(env))}|${fileSignature(cmoniqToolsPath(env))}`
    if (cached && cached.signature === signature) return cached.index
    try {
      const index = buildMapSourceIndex(readConnectionData(env), env, baseMap)
      cached = { signature, index }
      return index
    } catch {
      return undefined
    }
  }
}
