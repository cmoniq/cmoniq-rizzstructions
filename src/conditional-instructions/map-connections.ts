/**
 * File-level connection hints from the shared interface map (SRQ-RIZ-108).
 *
 * When an agent reads or changes a file that a connection of the map names in `src`, this
 * conditional instruction gives the agent the `from`, `to`, `type`, `at` and `place` of every
 * connection of the file — or only the number of connections for each `from` when the file has
 * more than 10 connections — once per file and session, treating a file in a linked Git worktree
 * as the same file in the primary checkout.
 */
import { isAbsolute } from "node:path"
import type { ConnectionData } from "@cmoniq/cmoniq-config"
import { isWritingTool } from "@cmoniq/cmoniq-ide-adapter"
import type { MapDocument, PlacedConnection } from "@cmoniq/cmoniq-map"
import type { PromptPriority } from "../core/prompt.js"
import type { ConditionalInstruction, InstructionContext } from "../core/types.js"
import {
  createMapSourceIndexLoader,
  lookupFileConnections,
} from "./map-source-index.js"

export {
  buildMapSourceIndex,
  lookupFileConnections,
  parseConnectionSrcEntries,
  resolvePrimaryCheckoutPath,
  type IndexedMapSourceFile,
  type MapSourceIndex,
} from "./map-source-index.js"

/** Rule IDs registered for map-connection tracking and delivery. */
export const MAP_CONNECTIONS_TRACKER_ID = "map-connections-tracker"
export const MAP_CONNECTIONS_INSTRUCTION_ID = "map-connections-instruction"

/** Files with more than this many connections report only counts per `from` (SRQ-RIZ-108). */
export const MAX_DETAILED_CONNECTIONS = 10

const READ_TOOLS: ReadonlySet<string> = new Set(["read", "read_file", "view_file"])
const PENDING_FILES_NOTE = "map-connections:pending"
const SURFACED_FILES_NOTE = "map-connections:surfaced"

/** Per-caller connection count used when a file exceeds `MAX_DETAILED_CONNECTIONS`. */
export interface MapConnectionCountByFrom {
  readonly from: string
  readonly count: number
}

/** Rendered map-connection hint for one touched file. */
export interface MapFileConnectionsHint {
  readonly file: string
  readonly summarized: boolean
  readonly total: number
  readonly connections: readonly PlacedConnection[]
  readonly countsByFrom: readonly MapConnectionCountByFrom[]
  readonly text: string
  readonly brief: string
  readonly nudge: string
  readonly summary: string
}

/** Options for `createMapConnectionInstructions`. */
export interface MapConnectionInstructionOptions {
  readonly owner?: string
  readonly priority?: PromptPriority
  readonly env?: NodeJS.ProcessEnv
  /** Pre-loaded machine connection data (for deterministic tests without disk/registry state). */
  readonly data?: ConnectionData
  /** Base map document (defaults to `createPublicMap()`). */
  readonly baseMap?: MapDocument
}

function normalizeToolName(tool: string | undefined): string {
  return (tool ?? "").trim().toLowerCase().replaceAll("-", "_")
}

function isFileReadOrWriteTool(tool: string | undefined): boolean {
  return isWritingTool(tool) || READ_TOOLS.has(normalizeToolName(tool))
}

/** Build the formatted hint for one file's connections (detailed up to 10, summarized by `from` above 10). */
export function buildMapFileConnectionsHint(
  displayPath: string,
  connections: readonly PlacedConnection[],
): MapFileConnectionsHint | undefined {
  if (connections.length === 0) return undefined
  const total = connections.length
  const summarized = total > MAX_DETAILED_CONNECTIONS

  if (summarized) {
    const counts = new Map<string, number>()
    for (const connection of connections) {
      counts.set(connection.from, (counts.get(connection.from) ?? 0) + 1)
    }
    const countsByFrom: MapConnectionCountByFrom[] = [...counts.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([from, count]) => ({ from, count }))
    const lines = [
      `Map connections for ${displayPath} (${total} connections; summary by caller):`,
      ...countsByFrom.map(({ from, count }) => `- ${from}: ${count}`),
    ]
    const inlineCounts = countsByFrom.map(({ from, count }) => `${from}: ${count}`).join(", ")
    return {
      file: displayPath,
      summarized: true,
      total,
      connections: [],
      countsByFrom,
      text: lines.join("\n"),
      brief: `Map connections for ${displayPath} (${total}): ${inlineCounts}.`,
      nudge: `${displayPath} participates in ${total} mapped connections (${inlineCounts}).`,
      summary: `Map connections: ${displayPath} (${total} connections)`,
    }
  }

  const lines = [
    `Map connections for ${displayPath} (${total}):`,
    ...connections.map((c) => {
      const atText = c.at ?? "(none)"
      const recommendedSuffix = c.recommended ? " [recommended]" : ""
      return `- ${c.from} -> ${c.to} (${c.type}) | at: ${atText} | place: ${c.place}${recommendedSuffix}`
    }),
  ]
  const inline = connections
    .map((c) => `${c.from}->${c.to} (${c.type}, at: ${c.at ?? "(none)"}, place: ${c.place})`)
    .join("; ")

  return {
    file: displayPath,
    summarized: false,
    total,
    connections,
    countsByFrom: [],
    text: lines.join("\n"),
    brief: `Map connections for ${displayPath} (${total}): ${inline}.`,
    nudge: `${displayPath} carries ${total} mapped connection(s): ${connections.map((c) => `${c.from}->${c.to}`).join(", ")}.`,
    summary: `Map connections: ${displayPath} (${total})`,
  }
}

function extractTouchedPaths(payload: Record<string, unknown>): readonly string[] {
  const paths: string[] = []
  const tool = typeof payload.tool === "string" ? payload.tool : undefined

  if (isFileReadOrWriteTool(tool)) {
    const directPath = extractDirectPath(payload)
    if (directPath) paths.push(directPath)
  }

  if (Array.isArray(payload.changedPaths)) {
    for (const entry of payload.changedPaths) {
      if (typeof entry === "string" && entry.trim().length > 0) paths.push(entry.trim())
    }
  }

  return paths
}

function extractDirectPath(payload: Record<string, unknown>): string | undefined {
  if (typeof payload.path === "string" && payload.path.trim().length > 0) return payload.path.trim()
  const input = (payload.input ?? {}) as Record<string, unknown>
  for (const key of ["filePath", "path", "file", "Path", "TargetFile"]) {
    const value = input[key]
    if (typeof value === "string" && value.trim().length > 0) return value.trim()
  }
  return undefined
}

function extractBaseDir(payload: Record<string, unknown>): string | undefined {
  for (const key of ["callDir", "cwd", "projectDir"]) {
    const value = payload[key]
    if (typeof value === "string" && isAbsolute(value.trim())) return value.trim()
  }
  return undefined
}

function mapNotesOf(ctx: InstructionContext): { readonly pending: string[]; readonly surfaced: string[] } {
  const listOf = (name: string): string[] => {
    const list = ctx.notes.get(name) ?? []
    ctx.notes.set(name, list)
    return list
  }
  return {
    pending: listOf(PENDING_FILES_NOTE),
    surfaced: listOf(SURFACED_FILES_NOTE),
  }
}

/**
 * Create the conditional instructions that surface mapped connections when an agent reads or
 * changes a file listed in `src` of the map (SRQ-RIZ-108).
 */
export function createMapConnectionInstructions(
  options: MapConnectionInstructionOptions = {},
): ConditionalInstruction[] {
  const owner = options.owner ?? "rizzstructions"
  const loadIndex = createMapSourceIndexLoader(options)

  return [
    {
      id: MAP_CONNECTIONS_TRACKER_ID,
      owner,
      label: "map connections tracker",
      surface: "silent",
      on: ["tool.before", "tool.after"],
      priority: "critical",
      when: (ctx) => {
        const touched = extractTouchedPaths(ctx.payload)
        if (touched.length === 0) return false
        const index = loadIndex()
        if (!index || index.byPath.size === 0) return false
        const baseDir = extractBaseDir(ctx.payload)
        const notes = mapNotesOf(ctx)

        for (const filePath of touched) {
          const hit = lookupFileConnections(index, filePath, baseDir)
          if (!hit || hit.connections.length === 0) continue
          if (notes.surfaced.includes(hit.canonicalKey)) continue
          if (notes.pending.includes(hit.canonicalKey)) continue
          notes.pending.push(hit.canonicalKey)
        }
        return false
      },
      render: () => undefined,
    },
    {
      id: MAP_CONNECTIONS_INSTRUCTION_ID,
      owner,
      label: "map connections",
      purpose: "Names the connections of the interface map for a read or edited file, once per file and session.",
      surface: "sidebar",
      on: ["tool.before", "tool.after", "prompt"],
      priority: options.priority ?? "high",
      trigger: {
        when: {},
        followUpAction: "Verify how this change affects the mapped connections and update the map if any wiring changes.",
      },
      until: "step-end",
      when: (ctx) => mapNotesOf(ctx).pending.length > 0,
      render: (ctx) => {
        const notes = mapNotesOf(ctx)
        if (notes.pending.length === 0) return undefined
        const index = loadIndex()
        if (!index) return undefined

        const keysToCommit: string[] = []
        const hints: MapFileConnectionsHint[] = []
        for (const key of notes.pending) {
          if (notes.surfaced.includes(key)) continue
          const entry = index.byPath.get(key)
          if (!entry) continue
          const hint = buildMapFileConnectionsHint(entry.displayPath, entry.connections)
          if (!hint) continue
          keysToCommit.push(key)
          hints.push(hint)
        }
        if (hints.length === 0) {
          notes.pending.length = 0
          return undefined
        }

        const commitSet = new Set(keysToCommit)
        const full = hints.map((h) => h.text).join("\n\n")
        const brief = hints.map((h) => h.brief).join(" ")
        const nudge = hints.map((h) => h.nudge).join(" ")
        const summary = hints.map((h) => h.summary).join("; ")
        const detail = hints[0]?.file

        return {
          forms: { full, brief, nudge },
          summary,
          ...(detail ? { detail } : {}),
          onCommitted: () => {
            for (let i = notes.pending.length - 1; i >= 0; i -= 1) {
              if (commitSet.has(notes.pending[i]!)) notes.pending.splice(i, 1)
            }
            for (const key of keysToCommit) {
              if (!notes.surfaced.includes(key)) notes.surfaced.push(key)
            }
          },
        }
      },
    },
  ]
}
