/**
 * Live preview compilation (via `runRizzler`) and atomic persistence for tool and shared
 * rizzdecks in `rizzstructions studio` (`SRQ-RIZ-081`, `SRQ-RIZ-082`, `t-2e89d1`).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative } from "node:path"
import { runRizzler, type Rizzplay } from "@cmoniq/cmoniq-rizzler"
import { isPlainObject } from "@cmoniq/cmoniq-config"
import {
  assertDeckRelativePath,
  atomicWriteUtf8,
  discoverRizzdecks,
  listStudioRizzdecks,
  resolveBrandsDir,
  safeChildDirs,
  validateBrandCompanions,
  writeBrandCompanions,
  type BrandCompanion,
  type DiscoveredRizzdeck,
  type RizzdeckDiscoveryOptions,
  type RizzdeckKind,
  type StudioRizzdeck,
} from "./rizzdecks-discovery.js"

export {
  assertDeckRelativePath,
  discoverRizzdecks,
  listStudioRizzdecks,
  resolveBrandsDir,
  type BrandCompanion,
  type DiscoveredRizzdeck,
  type RizzdeckDiscoveryOptions,
  type RizzdeckKind,
  type StudioRizzdeck,
}

/** Request payload for previewing or saving an edited rizzdeck. */
export interface RizzdeckDraftPayload {
  readonly id: string
  readonly document: Record<string, unknown>
  readonly files: Readonly<Record<string, string>>
  readonly companions?: readonly BrandCompanion[]
}

/** Compiled live preview returned by `previewStudioRizzdeck`. */
export interface RizzdeckPreviewResult {
  readonly ok: boolean
  readonly inputHash?: string
  readonly skills?: readonly { readonly skillId: string; readonly path: string; readonly content: string }[]
  readonly rizzplay?: Rizzplay
  readonly error?: string
}

/** Result returned by `saveStudioRizzdeck`. */
export interface RizzdeckSaveResult {
  readonly ok: boolean
  readonly id: string
  readonly written: readonly string[]
  readonly compiled: readonly string[]
  readonly error?: string
}

interface StagedCompilation {
  readonly files: Readonly<Record<string, string>>
  readonly skills: readonly { readonly skillId: string; readonly path: string; readonly content: string }[]
  readonly rizzplay: Rizzplay
  readonly rizzplayText: string
}

/**
 * Validate and compile a candidate deck inside a hermetic temporary directory via `runRizzler`.
 * Leaves the real workspace untouched on validation or compilation errors.
 */
function compileDraftViaRizzler(entry: DiscoveredRizzdeck, payload: RizzdeckDraftPayload): StagedCompilation {
  if (!isPlainObject(payload.document)) throw new Error("document must be a JSON object.")
  if (!isPlainObject(payload.files)) throw new Error("files must be an object of relative file paths to strings.")
  const checkedFiles: Record<string, string> = {}
  for (const [relPath, text] of Object.entries(payload.files)) {
    assertDeckRelativePath(entry.folder, relPath)
    if (typeof text !== "string") throw new Error(`File "${relPath}" must hold text.`)
    checkedFiles[relPath] = text
  }

  const stageRoot = mkdtempSync(join(tmpdir(), "rizz-stage-"))
  try {
    const deckDir = join(stageRoot, "rizzdeck")
    const skillsDir = join(stageRoot, "skills")
    const rizzplayFile = join(stageRoot, "rizzplay", "compiled.json")
    mkdirSync(deckDir, { recursive: true })
    writeFileSync(join(deckDir, "rizzdeck.json"), `${JSON.stringify(payload.document, null, 2)}\n`, "utf8")
    for (const [relPath, text] of Object.entries(checkedFiles)) {
      const stagedPath = assertDeckRelativePath(deckDir, relPath)
      mkdirSync(dirname(stagedPath), { recursive: true })
      writeFileSync(stagedPath, text, "utf8")
    }

    let stdout = ""
    let stderr = ""
    const code = runRizzler(
      ["compile", deckDir, "--skills", skillsDir, "--rizzplay", rizzplayFile, "--json"],
      { out: (chunk) => { stdout += chunk }, err: (chunk) => { stderr += chunk } },
    )
    if (code !== 0) {
      throw new Error((stderr || stdout || `rizzler compile exited with status ${code}`).trim())
    }

    const rizzplayText = readFileSync(rizzplayFile, "utf8")
    const rizzplay = JSON.parse(rizzplayText) as Rizzplay
    // Preserve the declared order of skills in rizzdeck.json so the primary skill appears first.
    const declaredOrder = Array.isArray(payload.document["skills"])
      ? payload.document["skills"]
          .map((s) => (isPlainObject(s) && typeof s["id"] === "string" ? s["id"] : ""))
          .filter(Boolean)
      : []
    const discoveredIds = safeChildDirs(skillsDir)
    const orderedIds = [
      ...declaredOrder.filter((id) => discoveredIds.includes(id)),
      ...discoveredIds.filter((id) => !declaredOrder.includes(id)),
    ]
    const skills: { skillId: string; path: string; content: string }[] = []
    for (const skillId of orderedIds) {
      const skillMd = join(skillsDir, skillId, "SKILL.md")
      if (existsSync(skillMd)) {
        skills.push({ skillId, path: `${skillId}/SKILL.md`, content: readFileSync(skillMd, "utf8") })
      }
    }
    return { files: checkedFiles, skills, rizzplay, rizzplayText }
  } finally {
    rmSync(stageRoot, { recursive: true, force: true })
  }
}

/** Validate and compile an in-memory rizzdeck draft into live `SKILL.md` and `rizzplay.json`. */
export function previewStudioRizzdeck(
  options: RizzdeckDiscoveryOptions,
  payload: RizzdeckDraftPayload,
): RizzdeckPreviewResult {
  const entry = discoverRizzdecks(options).find((d) => d.id === payload.id)
  if (!entry) return { ok: false, error: `Unknown rizzdeck "${payload.id}".` }
  try {
    const compiled = compileDraftViaRizzler(entry, payload)
    return { ok: true, inputHash: compiled.rizzplay.inputHash, skills: compiled.skills, rizzplay: compiled.rizzplay }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * Validate and atomically save one edited rizzdeck (JSON, slice/prompt files, and optional brand
 * companions), and refresh sibling compiled `skills/` and `rizzplay/<tool>.json` outputs when present.
 */
export function saveStudioRizzdeck(
  options: RizzdeckDiscoveryOptions,
  payload: RizzdeckDraftPayload,
): RizzdeckSaveResult {
  const entry = discoverRizzdecks(options).find((d) => d.id === payload.id)
  if (!entry) return { ok: false, id: payload.id, written: [], compiled: [], error: `Unknown rizzdeck "${payload.id}".` }
  try {
    const compiledDraft = compileDraftViaRizzler(entry, payload)
    const toolName = compiledDraft.rizzplay.tool
    const brandFile = Array.isArray(payload.companions)
      ? validateBrandCompanions(resolveBrandsDir(options), toolName, payload.companions)
      : null

    const written: string[] = []
    for (const [relPath, text] of Object.entries(compiledDraft.files)) {
      const target = assertDeckRelativePath(entry.folder, relPath)
      const current = existsSync(target) ? readFileSync(target, "utf8") : null
      if (current !== text) {
        atomicWriteUtf8(target, text)
        written.push(relPath)
      }
    }
    const serialized = `${JSON.stringify(payload.document, null, 2)}\n`
    const currentDoc = existsSync(entry.source) ? readFileSync(entry.source, "utf8") : null
    if (currentDoc !== serialized) {
      atomicWriteUtf8(entry.source, serialized)
      written.push("rizzdeck.json")
    }
    if (brandFile && Array.isArray(payload.companions)) {
      written.push(writeBrandCompanions(brandFile, payload.companions))
    }

    const compiled: string[] = []
    const parentDir = dirname(entry.folder)
    const skillsDir = join(parentDir, "skills")
    const rizzplayFile = join(parentDir, "rizzplay", `${toolName}.json`)
    if (existsSync(skillsDir)) {
      for (const skillFile of compiledDraft.skills) {
        const outPath = join(skillsDir, skillFile.path)
        atomicWriteUtf8(outPath, skillFile.content)
        compiled.push(relative(parentDir, outPath))
      }
    }
    if (existsSync(rizzplayFile)) {
      atomicWriteUtf8(rizzplayFile, compiledDraft.rizzplayText)
      compiled.push(relative(parentDir, rizzplayFile))
    }
    return { ok: true, id: entry.id, written, compiled }
  } catch (err) {
    return { ok: false, id: entry.id, written: [], compiled: [], error: err instanceof Error ? err.message : String(err) }
  }
}
