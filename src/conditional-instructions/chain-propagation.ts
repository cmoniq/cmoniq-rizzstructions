import { isWritingTool } from "@cmoniq/cmoniq-ide-adapter"
import type { PromptPriority } from "../core/prompt.js"
import type { ConditionalInstruction, InstructionContext } from "../core/types.js"
import {
  CARRIES_THE_REQUIREMENT,
  buildLink,
  canonicalFileKey,
  indexSystem,
  isInTrackedSurface,
  manifestOf,
  resolveInSystem,
  type ChainLink,
  type SystemIndex,
} from "./chain-index.js"
import {
  normalizePath,
  parseReport,
  type ChainReport,
} from "./chain-report.js"

/**
 * Layer 3 chain propagation — the conditional instruction that names the requirement chain a touched file
 * belongs to.
 *
 * reqcoon's report knows which requirement claims which file. This conditional instruction turns that knowledge
 * into a soft reminder: when an agent edits a file that carries a requirement, it names the
 * SRQ, its parent UC/EPI/PRQ and the linked TEST and DOC files that have to move with it.
 *
 * Only a file that carries the requirement itself starts the reminder: its implementation,
 * the requirement document, or the document of an ancestor. A file that is claimed only as a
 * test or as a linked document is evidence of the requirement — it moves with the chain, it
 * does not start it, and an edit of it says nothing about the chain.
 *
 * It never blocks. A file nobody claims inside an internal project produces a warning that
 * names the manifest that holds the links; a file outside every tracked project produces
 * nothing at all.
 */

/** A touched file that no requirement claims. */
export interface ChainOrphan {
  readonly system: string
  readonly path: string
  /** `true` when reqcoon's own report already knows the file as an orphan. */
  readonly confirmed: boolean
  /** The manifest of the project — the file in which the link has to be written. */
  readonly manifest: string
}

/** What the conditional instruction says about the touched files. */
export interface ChainPropagationInstruction {
  readonly text: string
  readonly summary: string
  readonly links: readonly ChainLink[]
  readonly orphans: readonly ChainOrphan[]
}

/** Tools whose payload carries the path of a file the agent read. */
const READ_TOOLS = new Set(["read", "read_file"])

/** Whether the chain instruction is rendered for a read or an edit. */
export type ChainTouchMode = "read" | "edit"

export interface ChainPropagationBuildOptions {
  /** `"edit"` (default) includes orphan warnings; `"read"` surfaces linked chains only. */
  readonly mode?: ChainTouchMode
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`
}

function renderChain(link: ChainLink): string {
  const parts: string[] = []
  for (const prq of link.prqs) parts.push(prq.id)
  for (const epic of link.epics) parts.push(epic.id)
  for (const uc of link.ucs) parts.push(uc.id)
  parts.push(link.srq.id)
  return parts.join(" → ")
}

/**
 * Build the chain propagation conditional instruction for the touched files.
 *
 * Returns `undefined` when the touched files belong to no tracked project — a reminder that
 * says nothing is noise, and noise is what this conditional instruction exists to avoid.
 */
export function buildChainPropagationInstruction(
  touched: string | readonly string[],
  report: ChainReport | string,
  options: ChainPropagationBuildOptions = {},
): ChainPropagationInstruction | undefined {
  const mode: ChainTouchMode = options.mode ?? "edit"
  const files = (typeof touched === "string" ? [touched] : [...touched])
    .map(normalizePath)
    .filter((f) => f.length > 0)
  if (files.length === 0) return undefined

  const parsed = parseReport(report)
  const indexes = (parsed.systems ?? []).map(indexSystem)
  const links: ChainLink[] = []
  const orphans: ChainOrphan[] = []
  const seenLinks = new Set<string>()
  const seenOrphans = new Set<string>()

  for (const file of files) {
    for (const index of indexes) {
      const resolved = resolveInSystem(file, index, parsed.workspaceRoot)
      if (!resolved) continue

      if (resolved.known) {
        const claims = index.byFile.get(resolved.known) ?? []
        // Only a file that carries the requirement itself moves the chain. A file that is
        // claimed as a test or as a linked document is the evidence of the requirement: it
        // moves with the chain, it does not start it.
        for (const claim of claims) {
          const carries = [...claim.kinds].some((kind) => CARRIES_THE_REQUIREMENT.has(kind))
          if (!carries) continue
          const key = `${index.id}|${claim.srq.id}`
          if (seenLinks.has(key)) continue
          seenLinks.add(key)
          links.push(buildLink(index, claim.srq))
        }
        // The file is claimed — but only as evidence. Nothing is said about the chain.
        if (claims.length > 0) continue
      }

      // Read-only inspection stays silent on unlinked/orphan files (SRQ-RIZ-009).
      if (mode === "read") continue

      // Nothing claims the file. Only an internal project reports that, and only for files
      // in the surface the report knows.
      if (index.mode !== "internal") continue
      const rel =
        resolved.known ?? resolved.candidates.find((c) => isInTrackedSurface(index, c))
      if (!rel) continue
      const key = `${index.id}|${rel}`
      if (seenOrphans.has(key)) continue
      seenOrphans.add(key)
      orphans.push({
        system: index.name,
        path: rel,
        confirmed: index.orphanFiles.has(rel),
        manifest: manifestOf(index, parsed.workspaceRoot),
      })
    }
  }

  if (links.length === 0 && orphans.length === 0) return undefined

  const lines: string[] = []
  for (const link of links) {
    const state = link.srq.alignmentState ? ` (${link.srq.alignmentState})` : ""
    const requirement = link.srq.requirement ? ` — ${truncate(link.srq.requirement, 140)}` : ""
    lines.push(`- ${link.srq.id}${state}${requirement}`)
    lines.push(`  chain: ${renderChain(link)}`)
    if (link.tests.length > 0) lines.push(`  linked test(s): ${link.tests.join(", ")}`)
    if (link.docs.length > 0) lines.push(`  linked doc(s): ${link.docs.join(", ")}`)
  }
  for (const orphan of orphans) {
    const kind = orphan.confirmed ? "orphan" : "unlinked"
    const why = orphan.confirmed
      ? "reqcoon's reverse view lists it as an implementation file that no requirement claims."
      : "no requirement claims it, and reqcoon's reverse view does not list it either."
    lines.push(`- ${kind} file in the internal project ${orphan.system}: ${orphan.path} — ${why}`)
    lines.push(
      `  link it in ${orphan.manifest} (impl / test / doc) or document why it exists.`,
    )
  }

  const touchedList = files.join(", ")
  const heading =
    mode === "read"
      ? `Requirement chain — reading ${touchedList} touches the chain:`
      : links.length > 0
        ? `Requirement chain — the edit of ${touchedList} touches the chain:`
        : `Requirement chain — the edit of ${touchedList} belongs to no chain:`
  const closing =
    mode === "read"
      ? ["Inspect governing requirements with `reqcoon show <ID> --chain --tests` before changing this file."]
      : [
          ...(links.length > 0
            ? ["Move the whole chain with the edit, or say why this edit leaves the chain unchanged."]
            : []),
          ...(orphans.length > 0
            ? ["Link every file that no requirement claims, or say why it needs none."]
            : []),
        ]
  const text = [heading, ...lines, ...closing].join("\n")

  const summary =
    links.length > 0
      ? `Requirement chain: ${links.map((l) => l.srq.id).join(", ")}`
      : `Requirement chain: ${orphans.length} unlinked file(s)`

  return { text, summary, links, orphans }
}

/** The touched file path and mode (`read` or `edit`) carried by a `tool.after` payload. */
function touchedFileOf(payload: Record<string, unknown>): { readonly mode: ChainTouchMode; readonly path: string } | undefined {
  const tool = typeof payload.tool === "string" ? payload.tool : ""
  const mode: ChainTouchMode | undefined = isWritingTool(tool)
    ? "edit"
    : READ_TOOLS.has(tool.trim().toLowerCase())
      ? "read"
      : undefined
  if (!mode) return undefined
  const path = extractPayloadPath(payload)
  return path ? { mode, path } : undefined
}

function extractPayloadPath(payload: Record<string, unknown>): string | undefined {
  if (typeof payload.path === "string" && payload.path.trim().length > 0) return payload.path.trim()
  const input = (payload.input ?? {}) as Record<string, unknown>
  for (const key of ["filePath", "path", "file", "Path", "TargetFile"]) {
    const value = input[key]
    if (typeof value === "string" && value.trim().length > 0) return value.trim()
  }
  return undefined
}

export interface ChainPropagationOptions {
  /** reqcoon's workspace report — the object of `reqcoon report --json`, or its JSON text. */
  readonly report: ChainReport | string
  readonly owner?: string
  readonly priority?: PromptPriority
}

/** The files whose chain waits for its message, and the files whose chain the session has seen. */
interface ChainNotes {
  readonly pendingReads: string[]
  readonly pendingEdits: string[]
  readonly surfacedLinked: string[]
  readonly warnedOrphans: string[]
}

/** The notes of a session outlive the service, so that every chain is named once per file and session. */
function chainNotesOf(ctx: InstructionContext): ChainNotes {
  const listOf = (name: string): string[] => {
    const list = ctx.notes.get(name) ?? []
    ctx.notes.set(name, list)
    return list
  }
  return {
    pendingReads: listOf("chain:pending-reads"),
    pendingEdits: listOf("chain:pending-edits"),
    surfacedLinked: listOf("chain:surfaced-links"),
    warnedOrphans: listOf("chain:warned-orphans"),
  }
}

/**
 * The files of a session, told apart by the file they name and not by the way it was written.
 *
 * A file reaches the service in more than one form — a path relative to the project, a path
 * relative to the workspace, an absolute path — and every form names one file. The name of a
 * file is the one every form shares, so that a file touched twice is one file and its chain is
 * surfaced once.
 */
class TouchedFiles {
  constructor(
    private readonly indexes: readonly SystemIndex[],
    private readonly workspaceRoot: string | undefined,
  ) {}

  /** The name of the file, whatever form it was touched in. */
  key(file: string): string {
    return canonicalFileKey(file, this.indexes, this.workspaceRoot)
  }

  /** Whether the list already holds the file, in whatever form it was touched. */
  holds(list: readonly string[], file: string): boolean {
    const key = this.key(file)
    return list.some((entry) => this.key(entry) === key)
  }

  /** Note the file once, in whatever form it was touched. */
  note(list: string[], file: string): void {
    if (this.holds(list, file)) return
    list.push(file)
  }
}

/**
 * The conditional instructions that carry the chain propagation into a session (SRQ-RIZ-009).
 *
 * A silent critical-priority tracker records read and edited tracked files on `tool.after`;
 * the conditional instruction fires once per file per session immediately on speakable
 * `tool.after` hooks and on the next speakable `prompt` when `tool.after` is observe-only.
 */
export function createChainPropagationInstructions(opts: ChainPropagationOptions): ConditionalInstruction[] {
  const owner = opts.owner ?? "chain-propagation"
  const report = parseReport(opts.report)
  const files = new TouchedFiles(
    (report.systems ?? []).map(indexSystem),
    report.workspaceRoot,
  )

  return [
    {
      id: "chain-propagation-tracker",
      owner,
      label: "requirement chain tracker",
      surface: "silent",
      on: ["tool.after"],
      priority: "critical",
      when: (ctx) => {
        const touched = touchedFileOf(ctx.payload)
        if (!touched) return false
        const state = chainNotesOf(ctx)
        if (touched.mode === "read") {
          if (files.holds(state.surfacedLinked, touched.path)) return false
          if (files.holds(state.pendingReads, touched.path)) return false
          const preview = buildChainPropagationInstruction(touched.path, report, { mode: "read" })
          if (preview && preview.links.length > 0) state.pendingReads.push(touched.path)
          return false
        }
        if (files.holds(state.pendingEdits, touched.path)) return false
        const preview = buildChainPropagationInstruction(touched.path, report, { mode: "edit" })
        if (!preview) return false
        const needsLink = preview.links.length > 0 && !files.holds(state.surfacedLinked, touched.path)
        const needsOrphan = preview.orphans.length > 0 && !files.holds(state.warnedOrphans, touched.path)
        if (needsLink || needsOrphan) state.pendingEdits.push(touched.path)
        return false
      },
      render: () => undefined,
    },
    {
      id: "chain-propagation-instruction",
      owner,
      label: "requirement chain",
      purpose: "Names the requirement chain a read or changed file belongs to, once per file per session.",
      surface: "contract",
      on: ["tool.after", "prompt"],
      priority: opts.priority ?? "high",
      trigger: { when: {}, followUpAction: "Align the edit with the requirement chain and linked tests/docs." },
      until: "step-end",
      when: (ctx) => {
        const state = chainNotesOf(ctx)
        return state.pendingEdits.length > 0 || state.pendingReads.length > 0
      },
      render: (ctx) => {
        const state = chainNotesOf(ctx)
        const edits = state.pendingEdits.splice(0, state.pendingEdits.length)
        const editKeys = new Set(edits.map((file) => files.key(file)))
        const reads = state.pendingReads
          .splice(0, state.pendingReads.length)
          .filter((file) => !editKeys.has(files.key(file)) && !files.holds(state.surfacedLinked, file))

        const sections: ChainPropagationInstruction[] = []
        if (edits.length > 0) {
          const editInst = buildChainPropagationInstruction(edits, report, { mode: "edit" })
          if (editInst) {
            for (const file of edits) {
              if (editInst.links.length > 0) files.note(state.surfacedLinked, file)
              if (editInst.orphans.length > 0) files.note(state.warnedOrphans, file)
            }
            sections.push(editInst)
          }
        }
        if (reads.length > 0) {
          const readInst = buildChainPropagationInstruction(reads, report, { mode: "read" })
          if (readInst && readInst.links.length > 0) {
            for (const file of reads) files.note(state.surfacedLinked, file)
            sections.push(readInst)
          }
        }
        if (sections.length === 0) return undefined

        const full = sections.map((s) => s.text).join("\n\n")
        const summary = sections.map((s) => s.summary).join("; ")
        const brief = `${summary} Check governing requirements and propagate changes across linked tests and docs.`
        const nudge = `Requirement chain touched (${summary}) — align with governing requirements, tests, and docs.`
        const detail = sections[0]?.links[0]?.srq.id ?? sections[0]?.orphans[0]?.path
        return { forms: { full, brief, nudge }, summary, detail }
      },
    },
  ]
}
