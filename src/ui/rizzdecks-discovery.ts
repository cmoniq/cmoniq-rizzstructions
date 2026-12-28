/**
 * Discovery, file-containment checks, atomic writes, and brand-companion persistence for
 * tool and shared rizzdecks in `rizzstructions studio`.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { isPlainObject } from "@cmoniq/cmoniq-config"
import { listRizzplayFiles, readStoredRizzplay } from "../rizzplays/store.js"
import { pairingsOf, type ToolPairing } from "../rizzplays/tool-pairings.js"
import { VERIFIED_PAIRINGS } from "../rizzplays/verified-pairings.js"

/** Origin of a discovered rizzdeck: a Cmoniq tool package or a shared playbook deck. */
export type RizzdeckKind = "tool" | "shared"

/** Lightweight reference to a discovered `rizzdeck.json` on disk. */
export interface DiscoveredRizzdeck {
  readonly id: string
  readonly tool: string
  readonly kind: RizzdeckKind
  readonly source: string
  readonly folder: string
}

/** One editable companion pairing stored in `cmoniq-brands/<tool>.json`. */
export interface BrandCompanion {
  readonly tool: string
  readonly gain: string
  readonly detail?: string
  readonly enable?: string
  readonly trace?: string
}

/** Full editable rizzdeck payload served to the studio workbench. */
export interface StudioRizzdeck {
  readonly id: string
  readonly tool: string
  readonly kind: RizzdeckKind
  readonly version: string
  readonly source: string
  readonly folder: string
  readonly document: Record<string, unknown>
  readonly files: Readonly<Record<string, string>>
  readonly verifiedPairings: readonly ToolPairing[]
  readonly brandEditable: boolean
  readonly companions: readonly BrandCompanion[]
}

/** Options controlling where the studio looks for tool/shared rizzdecks and brand files. */
export interface RizzdeckDiscoveryOptions {
  readonly configDir: string
  readonly env: NodeJS.ProcessEnv
  /** Optional explicit directories containing `<name>/rizzdeck/rizzdeck.json` (used in tests). */
  readonly rizzdeckRoots?: readonly string[]
  /** Optional explicit `cmoniq-brands` directory for editing verified pairings. */
  readonly brandsDir?: string
}

export function atomicWriteUtf8(targetPath: string, content: string): void {
  mkdirSync(dirname(targetPath), { recursive: true })
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmpPath, content, "utf8")
  renameSync(tmpPath, targetPath)
}

export function safeChildDirs(dir: string): string[] {
  if (!existsSync(dir)) return []
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
  } catch {
    return []
  }
}

function findWorkspaceRoot(configDir: string): string | null {
  let cursor = resolve(configDir)
  for (let depth = 0; depth < 4; depth += 1) {
    if (existsSync(join(cursor, "08_devOps_projects"))) return cursor
    const parent = dirname(cursor)
    if (parent === cursor) break
    cursor = parent
  }
  return null
}

/** Resolve the `cmoniq-brands` directory if present in the workspace or explicitly configured. */
export function resolveBrandsDir(options: RizzdeckDiscoveryOptions): string | null {
  if (options.brandsDir) return existsSync(options.brandsDir) ? resolve(options.brandsDir) : null
  const workspaceRoot = findWorkspaceRoot(options.configDir)
  if (!workspaceRoot) return null
  const candidate = join(workspaceRoot, "08_devOps_projects", "lib", "cmoniq-brands")
  return existsSync(candidate) ? candidate : null
}

function readDeckToolName(file: string, fallback: string): string {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>
    return typeof parsed["tool"] === "string" && parsed["tool"].trim() ? parsed["tool"].trim() : fallback
  } catch {
    return fallback
  }
}

/**
 * Discover every tool and shared rizzdeck reachable from this studio instance.
 * Shared decks live under `<configDir>/rizzdecks/<name>/rizzdeck/rizzdeck.json`;
 * tool decks come from explicit roots, workspace packages, and stored rizzplays' `sourceRizzdeck`.
 */
export function discoverRizzdecks(options: RizzdeckDiscoveryOptions): DiscoveredRizzdeck[] {
  const bySource = new Map<string, DiscoveredRizzdeck>()
  const add = (kind: RizzdeckKind, file: string, fallbackTool: string): void => {
    const abs = resolve(file)
    if (!existsSync(abs) || bySource.has(abs)) return
    const tool = readDeckToolName(abs, fallbackTool)
    bySource.set(abs, { id: `${kind}:${tool}`, tool, kind, source: abs, folder: dirname(abs) })
  }

  const sharedRoot = join(options.configDir, "rizzdecks")
  for (const name of safeChildDirs(sharedRoot)) {
    add("shared", join(sharedRoot, name, "rizzdeck", "rizzdeck.json"), name)
  }

  if (options.rizzdeckRoots !== undefined) {
    for (const root of options.rizzdeckRoots) {
      for (const name of safeChildDirs(root)) {
        add("tool", join(root, name, "rizzdeck", "rizzdeck.json"), name)
      }
      add("tool", join(root, "rizzdeck", "rizzdeck.json"), root.split(sep).pop() || "tool")
    }
  } else {
    const workspaceRoot = findWorkspaceRoot(options.configDir)
    if (workspaceRoot) {
      const projectsDir = join(workspaceRoot, "08_devOps_projects")
      for (const name of safeChildDirs(projectsDir)) {
        add("tool", join(projectsDir, name, "rizzdeck", "rizzdeck.json"), name)
      }
      add("tool", join(workspaceRoot, "09_cmoniq_site", "rizzdeck", "rizzdeck.json"), "cmoniq-site")
    }
  }

  for (const rizzplayFile of listRizzplayFiles(options.env)) {
    const stored = readStoredRizzplay(rizzplayFile)
    const src = stored?.rizzplay.sourceRizzdeck
    if (typeof src === "string" && isAbsolute(src) && src.endsWith("rizzdeck.json") && existsSync(src)) {
      add("tool", src, stored?.tool ?? "tool")
    }
  }

  return [...bySource.values()].sort((a, b) =>
    a.kind === b.kind ? a.tool.localeCompare(b.tool) : a.kind === "tool" ? -1 : 1,
  )
}

function readBrandCompanions(brandsDir: string | null, tool: string): { editable: boolean; companions: BrandCompanion[] } {
  if (!brandsDir) return { editable: false, companions: [] }
  const file = join(brandsDir, `${tool}.json`)
  if (!existsSync(file)) return { editable: false, companions: [] }
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>
    const list = Array.isArray(parsed["companions"]) ? parsed["companions"] : []
    const companions: BrandCompanion[] = list
      .filter((item): item is Record<string, unknown> => isPlainObject(item))
      .map((item) => ({
        tool: typeof item["tool"] === "string" ? item["tool"] : "",
        gain: typeof item["gain"] === "string" ? item["gain"] : "",
        ...(typeof item["detail"] === "string" ? { detail: item["detail"] } : {}),
        ...(typeof item["enable"] === "string" ? { enable: item["enable"] } : {}),
        ...(typeof item["trace"] === "string" ? { trace: item["trace"] } : {}),
      }))
      .filter((item) => item.tool.length > 0)
    return { editable: true, companions }
  } catch {
    return { editable: false, companions: [] }
  }
}

function collectMarkdownFiles(folder: string, base: string, out: Record<string, string>): void {
  if (!existsSync(folder)) return
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const full = join(folder, entry.name)
    if (entry.isDirectory()) collectMarkdownFiles(full, base, out)
    else if (entry.name.endsWith(".md")) {
      const rel = relative(base, full).split(sep).join("/")
      if (!(rel in out)) out[rel] = readFileSync(full, "utf8")
    }
  }
}

/** Load every discovered tool and shared rizzdeck with its editable JSON, files, and pairings. */
export function listStudioRizzdecks(options: RizzdeckDiscoveryOptions): StudioRizzdeck[] {
  const brandsDir = resolveBrandsDir(options)
  const out: StudioRizzdeck[] = []
  for (const item of discoverRizzdecks(options)) {
    try {
      const document = JSON.parse(readFileSync(item.source, "utf8")) as Record<string, unknown>
      if (!isPlainObject(document)) continue
      const tool = typeof document["tool"] === "string" && document["tool"].trim() ? document["tool"].trim() : item.tool
      const version = typeof document["version"] === "string" ? document["version"] : "0.0.0"
      const files: Record<string, string> = {}
      collectMarkdownFiles(item.folder, item.folder, files)
      const brand = item.kind === "tool" ? readBrandCompanions(brandsDir, tool) : { editable: false, companions: [] }
      out.push({
        id: item.id,
        tool,
        kind: item.kind,
        version,
        source: item.source,
        folder: item.folder,
        document,
        files,
        verifiedPairings: pairingsOf(tool, VERIFIED_PAIRINGS),
        brandEditable: brand.editable,
        companions: brand.companions,
      })
    } catch {
      // Skip unreadable decks rather than breaking the whole studio list.
    }
  }
  return out
}

/** Assert that a relative deck file path stays strictly inside the rizzdeck folder. */
export function assertDeckRelativePath(folder: string, relPath: string): string {
  if (typeof relPath !== "string" || !relPath.trim() || isAbsolute(relPath)) {
    throw new Error(`Invalid rizzdeck file path "${String(relPath)}": must be a non-empty path relative to the deck folder.`)
  }
  const normalized = relPath.replace(/\\/g, "/")
  if (normalized.split("/").some((segment) => segment === "..")) {
    throw new Error(`Invalid rizzdeck file path "${relPath}": parent traversal is refused.`)
  }
  const resolved = resolve(folder, normalized)
  const prefix = folder.endsWith(sep) ? folder : `${folder}${sep}`
  if (!resolved.startsWith(prefix)) {
    throw new Error(`Invalid rizzdeck file path "${relPath}": escapes deck folder.`)
  }
  return resolved
}

export function validateBrandCompanions(brandsDir: string | null, tool: string, companions: readonly BrandCompanion[]): string {
  if (!brandsDir) throw new Error("Brand files directory is unavailable in this installation.")
  const file = join(brandsDir, `${tool}.json`)
  if (!existsSync(file)) throw new Error(`No brand file found for "${tool}" in ${brandsDir}.`)
  for (const item of companions) {
    if (!item || typeof item.tool !== "string" || !item.tool.trim()) {
      throw new Error("Every pairing must name a companion tool.")
    }
    if (typeof item.gain !== "string" || !item.gain.trim()) {
      throw new Error(`Pairing with "${item.tool}" must include a non-empty gain description.`)
    }
  }
  return file
}

export function writeBrandCompanions(file: string, companions: readonly BrandCompanion[]): string {
  const existing = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>
  const normalized = companions.map((item) => ({
    tool: item.tool.trim(),
    gain: item.gain.trim(),
    ...(item.detail?.trim() ? { detail: item.detail.trim() } : {}),
    ...(item.enable?.trim() ? { enable: item.enable.trim() } : {}),
    ...(item.trace?.trim() ? { trace: item.trace.trim() } : {}),
  }))
  const next = { ...existing, companions: normalized }
  atomicWriteUtf8(file, `${JSON.stringify(next, null, 2)}\n`)
  return file
}
