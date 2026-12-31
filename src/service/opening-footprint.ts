/**
 * Reproducible opening-footprint diagnostic summary (`t-49f618`, Part 4 of `t-b75ef8`).
 *
 * Reads live and archived session history JSONL files strictly read-only without modifying
 * any file. Tracks selected versus emitted UTF-8 bytes and deferred, refused, and downgraded
 * counts at each session's opening (`moment === "prompt"`), keeping confirmed handoff evidence
 * strictly separate from legacy selection-only records and unknown handoffs.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { parseLine } from "./history-lines.js"
import {
  historyKey,
  recordEvidenceOf,
  stepIdentityOf,
  type DeliveryEvidence,
  type InjectionStepRecord,
} from "./history-protocol.js"

/** Metrics aggregated strictly over sessions whose opening has `evidence === "confirmed"`. */
export interface ConfirmedOpeningMetrics {
  /** Denominator: number of sessions with a confirmed opening record. */
  readonly sessions: number
  /** Sum of newly selected candidate UTF-8 bytes across confirmed openings. */
  readonly totalSelectedBytes: number
  /** Sum of confirmed emitted delivery section UTF-8 bytes across confirmed openings. */
  readonly totalEmittedBytes: number
  /** Sum of confirmed emitted host message UTF-8 bytes (including separators) across confirmed openings. */
  readonly totalEmittedMessageBytes: number
  /** Mean selected bytes per confirmed opening (`null` when `sessions === 0`). */
  readonly meanSelectedBytes: number | null
  /** Mean emitted delivery section bytes per confirmed opening (`null` when `sessions === 0`). */
  readonly meanEmittedBytes: number | null
  /** Mean emitted host message bytes per confirmed opening (`null` when `sessions === 0`). */
  readonly meanEmittedMessageBytes: number | null
  /** Ratio `totalEmittedBytes / totalSelectedBytes` (`null` when `totalSelectedBytes === 0`). */
  readonly emittedShareOfSelected: number | null
  /** Total deferred items across confirmed openings. */
  readonly totalDeferredCount: number
  /** Total refused items across confirmed openings. */
  readonly totalRefusedCount: number
  /** Total full-to-brief downgraded items across confirmed openings. */
  readonly totalDowngradedCount: number
  /** Number of confirmed openings with at least one deferred item. */
  readonly openingsWithDeferral: number
  /** Number of confirmed openings with at least one refused item. */
  readonly openingsWithRefusal: number
  /** Number of confirmed openings with at least one brief downgrade. */
  readonly openingsWithDowngrade: number
  /** Share of confirmed openings with deferral (`openingsWithDeferral / sessions`, or `null` when `sessions === 0`). */
  readonly crowdedOpeningRate: number | null
}

/** Metrics aggregated over older legacy or unconfirmed openings that establish selection only. */
export interface LegacySelectionOpeningMetrics {
  /** Denominator: `selectionOnlySessions + unconfirmedLegacySessions`. */
  readonly sessions: number
  readonly selectionOnlySessions: number
  readonly unconfirmedLegacySessions: number
  /** Sum of recorded delivery bytes (selection estimate only — not confirmed hook emission). */
  readonly totalEstimatedSelectedBytes: number
  /** Mean estimated selected bytes per legacy/unconfirmed opening (`null` when `sessions === 0`). */
  readonly meanEstimatedSelectedBytes: number | null
}

/** Reproducible opening-footprint summary over a history directory (live + archive). */
export interface OpeningFootprintSummary {
  /** Which session subset was inspected. */
  readonly scope: {
    readonly includeArchive: boolean
    readonly sessionFilter: string | null
  }
  /** Explicit denominators and inclusion/exclusion counts. */
  readonly denominators: {
    /** Total unique `(program, session)` histories found across live and archive files. */
    readonly sessionsInspected: number
    /** Sessions that have at least one opening (`moment === "prompt"`) record. */
    readonly sessionsWithOpening: number
    /** Sessions excluded from opening metrics because they had no `prompt` moment record. */
    readonly excludedSessionsWithoutOpening: number
    /** Opening records with `evidence === "confirmed"` (denominator for `confirmed`). */
    readonly confirmedOpeningSessions: number
    /** Opening records with `evidence === "selection-only"` (pre-handoff JSONL). */
    readonly selectionOnlyOpeningSessions: number
    /** Opening records with `evidence === "unconfirmed-legacy"`. */
    readonly unconfirmedLegacyOpeningSessions: number
    /** Opening records with `evidence === "unknown"` (dropped/unconfirmed handoff; excluded from byte averages). */
    readonly unknownOpeningSessions: number
  }
  /** Confirmed handoff opening metrics (selected vs emitted bytes, deferrals, refusals, downgrades). */
  readonly confirmed: ConfirmedOpeningMetrics
  /** Legacy / unconfirmed opening selection estimates kept separate from confirmed delivery metrics. */
  readonly legacySelectionOnly: LegacySelectionOpeningMetrics
}

/** Options controlling `summarizeOpeningFootprint`. */
export interface OpeningFootprintOptions {
  /** Include `archive/` alongside active history files (default: `true`). */
  readonly includeArchive?: boolean
  /** Optional exact session id filter. */
  readonly session?: string
}

const EVIDENCE_RANK: Readonly<Record<DeliveryEvidence, number>> = {
  confirmed: 3,
  "unconfirmed-legacy": 2,
  "selection-only": 1,
  unknown: 0,
}

function roundRatio(value: number): number {
  return Math.round(value * 10_000) / 10_000
}

function roundMean(total: number, count: number): number | null {
  if (count <= 0) return null
  return Math.round((total / count) * 100) / 100
}

function deliveryBytesOf(record: InjectionStepRecord): number {
  let total = 0
  for (const delivery of record.deliveries ?? []) {
    total += delivery.bytes ?? (delivery.text ? Buffer.byteLength(delivery.text, "utf8") : 0)
  }
  return total
}

function readDeduplicatedSessions(
  dir: string,
  options: OpeningFootprintOptions,
): Map<string, InjectionStepRecord[]> {
  const includeArchive = options.includeArchive ?? true
  const folders = includeArchive ? [dir, join(dir, "archive")] : [dir]
  const stepsBySession = new Map<string, Map<string, InjectionStepRecord>>()

  for (const folder of folders) {
    if (!existsSync(folder)) continue
    const files = readdirSync(folder)
      .filter((name) => name.endsWith(".jsonl"))
      .sort()
    for (const file of files) {
      let raw: string
      try {
        raw = readFileSync(join(folder, file), "utf8")
      } catch {
        continue
      }
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue
        const record = parseLine(line)
        if (!record) continue
        if (options.session !== undefined && record.session !== options.session) continue
        const sessionId = historyKey(record.program, record.session)
        let byStep = stepsBySession.get(sessionId)
        if (!byStep) {
          byStep = new Map()
          stepsBySession.set(sessionId, byStep)
        }
        const key = stepIdentityOf(record)
        const prior = byStep.get(key)
        if (!prior || EVIDENCE_RANK[recordEvidenceOf(record)] > EVIDENCE_RANK[recordEvidenceOf(prior)]) {
          byStep.set(key, record)
        }
      }
    }
  }

  const ordered = new Map<string, InjectionStepRecord[]>()
  for (const key of [...stepsBySession.keys()].sort()) {
    const records = [...stepsBySession.get(key)!.values()].sort((a, b) => {
      if (a.seq > 0 && b.seq > 0 && a.seq !== b.seq) return a.seq - b.seq
      if (a.at !== b.at) return a.at - b.at
      return (a.momentIndex ?? 0) - (b.momentIndex ?? 0)
    })
    ordered.set(key, records)
  }
  return ordered
}

/**
 * Compute a deterministic, read-only opening-footprint summary over live and archived histories.
 *
 * Running this function repeatedly on the same history directory always yields identical output
 * and never creates or modifies files on disk.
 */
export function summarizeOpeningFootprint(
  historyDir: string,
  options: OpeningFootprintOptions = {},
): OpeningFootprintSummary {
  const includeArchive = options.includeArchive ?? true
  const sessions = readDeduplicatedSessions(historyDir, { ...options, includeArchive })

  let sessionsWithOpening = 0
  let excludedSessionsWithoutOpening = 0
  let confirmedOpeningSessions = 0
  let selectionOnlyOpeningSessions = 0
  let unconfirmedLegacyOpeningSessions = 0
  let unknownOpeningSessions = 0

  let totalSelectedBytes = 0
  let totalEmittedBytes = 0
  let totalEmittedMessageBytes = 0
  let totalDeferredCount = 0
  let totalRefusedCount = 0
  let totalDowngradedCount = 0
  let openingsWithDeferral = 0
  let openingsWithRefusal = 0
  let openingsWithDowngrade = 0
  let legacyEstimatedSelectedBytes = 0

  for (const records of sessions.values()) {
    const opening = records.find((record) => record.moment === "prompt")
    if (!opening) {
      excludedSessionsWithoutOpening += 1
      continue
    }
    sessionsWithOpening += 1
    const evidence = recordEvidenceOf(opening)
    if (evidence === "unknown") {
      unknownOpeningSessions += 1
      continue
    }
    if (evidence === "confirmed") {
      confirmedOpeningSessions += 1
      const fallbackEmitted = deliveryBytesOf(opening)
      const sel = opening.selection
      const selectedBytes = sel?.selectedBytes ?? fallbackEmitted
      const emittedBytes = sel?.emittedBytes ?? fallbackEmitted
      const emittedMessageBytes = sel?.emittedMessageBytes ?? emittedBytes
      const deferredCount = sel?.deferredCount ?? 0
      const refusedCount = sel?.refusedCount ?? (opening.failures?.length ?? 0)
      const downgradedCount =
        sel?.downgradedCount ?? opening.deliveries.filter((d) => d.downgradedFromFull === true).length

      totalSelectedBytes += selectedBytes
      totalEmittedBytes += emittedBytes
      totalEmittedMessageBytes += emittedMessageBytes
      totalDeferredCount += deferredCount
      totalRefusedCount += refusedCount
      totalDowngradedCount += downgradedCount
      if (deferredCount > 0) openingsWithDeferral += 1
      if (refusedCount > 0) openingsWithRefusal += 1
      if (downgradedCount > 0) openingsWithDowngrade += 1
      continue
    }

    if (evidence === "unconfirmed-legacy") unconfirmedLegacyOpeningSessions += 1
    else selectionOnlyOpeningSessions += 1
    legacyEstimatedSelectedBytes += opening.selection?.selectedBytes ?? deliveryBytesOf(opening)
  }

  const legacySessions = selectionOnlyOpeningSessions + unconfirmedLegacyOpeningSessions
  return {
    scope: {
      includeArchive,
      sessionFilter: options.session ?? null,
    },
    denominators: {
      sessionsInspected: sessions.size,
      sessionsWithOpening,
      excludedSessionsWithoutOpening,
      confirmedOpeningSessions,
      selectionOnlyOpeningSessions,
      unconfirmedLegacyOpeningSessions,
      unknownOpeningSessions,
    },
    confirmed: {
      sessions: confirmedOpeningSessions,
      totalSelectedBytes,
      totalEmittedBytes,
      totalEmittedMessageBytes,
      meanSelectedBytes: roundMean(totalSelectedBytes, confirmedOpeningSessions),
      meanEmittedBytes: roundMean(totalEmittedBytes, confirmedOpeningSessions),
      meanEmittedMessageBytes: roundMean(totalEmittedMessageBytes, confirmedOpeningSessions),
      emittedShareOfSelected:
        totalSelectedBytes > 0 ? roundRatio(totalEmittedBytes / totalSelectedBytes) : null,
      totalDeferredCount,
      totalRefusedCount,
      totalDowngradedCount,
      openingsWithDeferral,
      openingsWithRefusal,
      openingsWithDowngrade,
      crowdedOpeningRate:
        confirmedOpeningSessions > 0 ? roundRatio(openingsWithDeferral / confirmedOpeningSessions) : null,
    },
    legacySelectionOnly: {
      sessions: legacySessions,
      selectionOnlySessions: selectionOnlyOpeningSessions,
      unconfirmedLegacySessions: unconfirmedLegacyOpeningSessions,
      totalEstimatedSelectedBytes: legacyEstimatedSelectedBytes,
      meanEstimatedSelectedBytes: roundMean(legacyEstimatedSelectedBytes, legacySessions),
    },
  }
}

/** Format a compact, deterministic human-readable report of an `OpeningFootprintSummary`. */
export function formatOpeningFootprint(summary: OpeningFootprintSummary): readonly string[] {
  const { denominators: d, confirmed: c, legacySelectionOnly: l } = summary
  const lines: string[] = [
    `Opening footprint (${d.sessionsInspected} session(s) inspected; ${d.sessionsWithOpening} with opening prompt, ${d.excludedSessionsWithoutOpening} excluded without prompt)`,
    `  evidence denominators: confirmed=${d.confirmedOpeningSessions}, selection-only=${d.selectionOnlyOpeningSessions}, unconfirmed-legacy=${d.unconfirmedLegacyOpeningSessions}, unknown=${d.unknownOpeningSessions}`,
  ]
  if (c.sessions > 0) {
    lines.push(
      `  confirmed openings (n=${c.sessions}): selected=${c.totalSelectedBytes} B (mean ${c.meanSelectedBytes} B), emitted=${c.totalEmittedBytes} B (mean ${c.meanEmittedBytes} B, message ${c.totalEmittedMessageBytes} B), deferred=${c.totalDeferredCount} (${c.openingsWithDeferral}/${c.sessions} crowded), refused=${c.totalRefusedCount}, downgraded=${c.totalDowngradedCount}`,
    )
  } else {
    lines.push("  confirmed openings (n=0): none recorded yet")
  }
  if (l.sessions > 0) {
    lines.push(
      `  legacy selection-only (n=${l.sessions}): estimated selected=${l.totalEstimatedSelectedBytes} B (mean ${l.meanEstimatedSelectedBytes} B; establishes selection only, not host emission)`,
    )
  }
  return lines
}
