import type { PromptPriority } from "../core/prompt.js"
import type { ConditionalInstruction } from "../core/types.js"
import {
  CARRIES_THE_REQUIREMENT,
  buildLink,
  indexSystem,
  isInTrackedSurface,
  manifestOf,
  resolveInSystem,
  type ChainLink,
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
 * Reqcoon's report knows which requirement claims which file. This conditional instruction turns that knowledge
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
  /** `true` when Reqcoon's own report already knows the file as an orphan. */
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

/** Tools whose payload carries the path of a file the agent changed. */
const EDIT_TOOLS = new Set(["edit", "write", "patch", "apply_patch", "multiedit", "multi_edit"])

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
): ChainPropagationInstruction | undefined {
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
      ? "Reqcoon's reverse view lists it as an implementation file that no requirement claims."
      : "no requirement claims it, and Reqcoon's reverse view does not list it either."
    lines.push(`- ${kind} file in the internal project ${orphan.system}: ${orphan.path} — ${why}`)
    lines.push(
      `  link it in ${orphan.manifest} (impl / test / doc) or document why it exists.`,
    )
  }

  const touchedList = files.join(", ")
  const text = [
    links.length > 0
      ? `Requirement chain — the edit of ${touchedList} touches the chain:`
      : `Requirement chain — the edit of ${touchedList} belongs to no chain:`,
    ...lines,
    ...(links.length > 0
      ? ["Move the whole chain with the edit, or say why this edit leaves the chain unchanged."]
      : []),
    ...(orphans.length > 0
      ? ["Link every file that no requirement claims, or say why it needs none."]
      : []),
  ].join("\n")

  const summary =
    links.length > 0
      ? `Requirement chain: ${links.map((l) => l.srq.id).join(", ")}`
      : `Requirement chain: ${orphans.length} unlinked file(s)`

  return { text, summary, links, orphans }
}

/** The path of the file a tool call changed, if it changed one. */
function editedFilePath(payload: Record<string, unknown>): string | undefined {
  const tool = typeof payload.tool === "string" ? payload.tool.toLowerCase() : ""
  if (!EDIT_TOOLS.has(tool)) return undefined
  const input = (payload.input ?? {}) as Record<string, unknown>
  for (const key of ["filePath", "path", "file"]) {
    const value = input[key]
    if (typeof value === "string" && value.trim().length > 0) return value
  }
  return undefined
}

export interface ChainPropagationOptions {
  /** Reqcoon's workspace report — the object of `reqcoon report --json`, or its JSON text. */
  readonly report: ChainReport | string
  readonly owner?: string
  readonly priority?: PromptPriority
}

/**
 * The conditional instructions that carry the chain propagation into a session.
 *
 * A silent tracker records the files a tool call changed; the conditional instruction itself fires on the next
 * context event and names the chain — soft, never blocking.
 */
export function createChainPropagationInstructions(opts: ChainPropagationOptions): ConditionalInstruction[] {
  const owner = opts.owner ?? "chain-propagation"
  const report = parseReport(opts.report)
  const pending = new Map<string, string[]>()

  return [
    {
      id: "chain-propagation-tracker",
      owner,
      label: "requirement chain tracker",
      surface: "silent",
      on: ["tool.after", "session.deleted"],
      priority: "low",
      when: (ctx) => {
        if (ctx.event === "session.deleted") {
          pending.delete(ctx.sessionID)
          return false
        }
        const file = editedFilePath(ctx.payload)
        if (!file) return false
        const touched = pending.get(ctx.sessionID) ?? []
        if (!touched.includes(file)) touched.push(file)
        pending.set(ctx.sessionID, touched)
        return false
      },
      render: () => undefined,
    },
    {
      id: "chain-propagation-instruction",
      owner,
      label: "requirement chain",
      purpose: "Names the requirement chain a changed file belongs to, so the whole chain moves with the edit.",
      surface: "contract",
      on: "prompt",
      priority: opts.priority ?? "high",
      trigger: { when: {}, followUpAction: "Propagate the change to the requirement chain before you close the task." },
      until: "turn-end",
      when: (ctx) => (pending.get(ctx.sessionID)?.length ?? 0) > 0,
      render: (ctx) => {
        const touched = pending.get(ctx.sessionID) ?? []
        pending.delete(ctx.sessionID)
        const instruction = buildChainPropagationInstruction(touched, report)
        if (!instruction) return undefined
        const brief = `${instruction.summary} Propagate changes across linked requirements, tests, and docs before closing.`
        const nudge = `Requirement chain touched (${instruction.summary}) — update linked requirements, tests, and docs.`
        return { forms: { full: instruction.text, brief, nudge }, summary: instruction.summary, detail: instruction.links[0]?.srq.id ?? instruction.orphans[0]?.path }
      },
    },
  ]
}
