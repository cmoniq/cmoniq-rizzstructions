/**
 * Deterministic instruction-adherence evaluator across session histories and archive (SRQ-RIZ-086).
 *
 * Streams every `.jsonl` session history line-by-line with O(active-rizzes) memory and zero LLM calls.
 * Each non-withdrawal delivery (`full`, `brief`, or `nudge`) is evaluated over the follow-up window
 * starting strictly after the delivery record and ending immediately before the next non-withdrawal
 * delivery of the same rizz or the end of that session history.
 */
import { createReadStream, existsSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { matchesPromptCondition } from "../core/prompt.js"
import { parseLine } from "../service/history-lines.js"
import type { InjectionDelivery, InjectionStepRecord } from "../service/history-protocol.js"
import {
  canonicalRizzId,
  loadAdherenceCatalog,
  type AdherenceRizzSource,
  type AdherenceRizzSpec,
} from "./catalog.js"

/** Thrown when a history directory named by `--history` (or an unreadable default dir) cannot be opened. */
export class AdherenceDirectoryError extends Error {
  readonly dir: string
  readonly reason: string

  constructor(dir: string, reason: string) {
    super(`History directory "${dir}" cannot be read: ${reason}`)
    this.name = "AdherenceDirectoryError"
    this.dir = dir
    this.reason = reason
  }
}

/** Aggregated adherence metrics for one rizz across all scanned session histories and archive. */
export interface RizzAdherenceSummary {
  readonly id: string
  readonly source: AdherenceRizzSource | "history-only"
  readonly measurable: boolean
  readonly deliveries: number
  readonly followed: number
  readonly notFollowed: number
  readonly unmeasurable: number
  readonly lastDeliveredAt: number | null
  readonly lastFollowedAt: number | null
}

/** Complete adherence report produced by `evaluateAdherence`. */
export interface AdherenceReport {
  readonly historyDir: string
  readonly since?: string
  readonly sessionsScanned: number
  readonly rizzes: readonly RizzAdherenceSummary[]
  readonly totals: {
    readonly deliveries: number
    readonly followed: number
    readonly notFollowed: number
    readonly unmeasurable: number
  }
}

/** Inputs to `evaluateAdherence`. */
export interface EvaluateAdherenceOptions {
  readonly historyDir: string
  /** True when the caller explicitly passed `--history <dir>` so missing paths fail with exit code 2. */
  readonly explicitHistoryDir?: boolean
  readonly configDir?: string
  readonly rizzId?: string
  /** Inclusive lower bound (UTC epoch ms); records with `record.at < sinceMs` are excluded. */
  readonly sinceMs?: number
  readonly env?: NodeJS.ProcessEnv
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * Parse a strict `YYYY-MM-DD` UTC calendar date into its inclusive `00:00:00.000Z` epoch timestamp,
 * returning `undefined` for malformed or non-existent calendar dates (such as `2026-02-30`).
 */
export function parseSinceDate(raw: string): number | undefined {
  const match = ISO_DATE_RE.exec(raw.trim())
  if (!match) return undefined
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const ms = Date.UTC(year, month - 1, day)
  const check = new Date(ms)
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return undefined
  }
  return ms
}

interface MutableStats {
  readonly id: string
  readonly source: AdherenceRizzSource | "history-only"
  readonly measurable: boolean
  deliveries: number
  followed: number
  notFollowed: number
  unmeasurable: number
  lastDeliveredAt: number | null
  lastFollowedAt: number | null
}

function isNonWithdrawalDelivery(delivery: InjectionDelivery): boolean {
  return (
    delivery.reason !== "withdrawal" &&
    (delivery.form === "full" || delivery.form === "brief" || delivery.form === "nudge")
  )
}

function followUpChecksOf(spec: AdherenceRizzSpec): readonly NonNullable<AdherenceRizzSpec["followUpCheck"]>[] {
  if (spec.followUpChecks && spec.followUpChecks.length > 0) return spec.followUpChecks
  return spec.followUpCheck ? [spec.followUpCheck] : []
}

function isSpecMeasurable(spec: AdherenceRizzSpec | undefined): boolean {
  return spec !== undefined && (followUpChecksOf(spec).length > 0 || spec.hasWorkUntil)
}

function matchesSpecInRecord(spec: AdherenceRizzSpec, record: InjectionStepRecord): boolean {
  const checks = followUpChecksOf(spec)
  if (checks.length > 0) {
    const work = record.work
    if (!work) return false
    const facts = {
      tool: work.tool,
      path: work.path,
      command: work.command,
      env: [],
    }
    return checks.some((check) => matchesPromptCondition(check, facts))
  }
  if (!spec.hasWorkUntil) return false
  return record.transitions.some(
    (transition) =>
      canonicalRizzId(transition.id) === spec.id &&
      transition.kind === "deactivated" &&
      transition.reason === "until",
  )
}

function collectHistoryFiles(historyDir: string, explicitHistoryDir: boolean): string[] {
  if (!existsSync(historyDir)) {
    if (explicitHistoryDir) {
      throw new AdherenceDirectoryError(historyDir, "directory does not exist")
    }
    return []
  }
  let rootEntries: string[]
  try {
    if (!statSync(historyDir).isDirectory()) {
      throw new AdherenceDirectoryError(historyDir, "path is not a directory")
    }
    rootEntries = readdirSync(historyDir)
  } catch (error) {
    if (error instanceof AdherenceDirectoryError) throw error
    throw new AdherenceDirectoryError(historyDir, error instanceof Error ? error.message : String(error))
  }

  const files = rootEntries
    .filter((name) => name.endsWith(".jsonl"))
    .sort()
    .map((name) => join(historyDir, name))

  const archiveDir = join(historyDir, "archive")
  if (existsSync(archiveDir)) {
    try {
      if (statSync(archiveDir).isDirectory()) {
        for (const name of readdirSync(archiveDir).filter((entry) => entry.endsWith(".jsonl")).sort()) {
          files.push(join(archiveDir, name))
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw new AdherenceDirectoryError(archiveDir, error instanceof Error ? error.message : String(error))
      }
    }
  }

  return files
}

function ensureStats(
  stats: Map<string, MutableStats>,
  id: string,
  catalog: ReadonlyMap<string, AdherenceRizzSpec>,
): MutableStats {
  const existing = stats.get(id)
  if (existing) return existing
  const spec = catalog.get(id)
  const created: MutableStats = {
    id,
    source: spec?.source ?? "history-only",
    measurable: isSpecMeasurable(spec),
    deliveries: 0,
    followed: 0,
    notFollowed: 0,
    unmeasurable: 0,
    lastDeliveredAt: null,
    lastFollowedAt: null,
  }
  stats.set(id, created)
  return created
}

/** Stream and evaluate one append-only session history file into `stats`. */
async function scanSessionFile(
  filePath: string,
  catalog: ReadonlyMap<string, AdherenceRizzSpec>,
  stats: Map<string, MutableStats>,
  sinceMs?: number,
): Promise<boolean> {
  const pending = new Map<string, { readonly at: number }>()
  let matchedRecord = false
  let stream: ReturnType<typeof createReadStream>
  try {
    stream = createReadStream(filePath, { encoding: "utf8" })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false
    throw error
  }
  const reader = createInterface({ input: stream, crlfDelay: Infinity })

  try {
    for await (const line of reader) {
      const record = parseLine(line)
      if (!record) continue
      if (sinceMs !== undefined && record.at < sinceMs) continue
      matchedRecord = true

      const delivered = record.deliveries.filter(isNonWithdrawalDelivery)
      const redeliveredIds = new Set(delivered.map((delivery) => canonicalRizzId(delivery.id)))

      // 1. A new non-withdrawal delivery closes the previous follow-up window before this record.
      for (const id of redeliveredIds) {
        if (!pending.has(id)) continue
        ensureStats(stats, id, catalog).notFollowed += 1
        pending.delete(id)
      }

      // 2. Check whether this record satisfies any open follow-up window from an earlier record.
      for (const [id, openDelivery] of [...pending.entries()]) {
        const spec = catalog.get(id)
        if (!spec) {
          pending.delete(id)
          continue
        }
        if (matchesSpecInRecord(spec, record)) {
          const entry = ensureStats(stats, id, catalog)
          entry.followed += 1
          entry.lastFollowedAt =
            entry.lastFollowedAt === null ? openDelivery.at : Math.max(entry.lastFollowedAt, openDelivery.at)
          pending.delete(id)
        }
      }

      // 3. Record new non-withdrawal deliveries (opening follow-up windows starting after this record).
      for (const delivery of delivered) {
        const id = canonicalRizzId(delivery.id)
        const entry = ensureStats(stats, id, catalog)
        entry.deliveries += 1
        entry.lastDeliveredAt =
          entry.lastDeliveredAt === null ? record.at : Math.max(entry.lastDeliveredAt, record.at)
        const spec = catalog.get(id)
        if (!isSpecMeasurable(spec)) {
          entry.unmeasurable += 1
          continue
        }
        if (pending.has(id)) {
          entry.notFollowed += 1
        }
        pending.set(id, { at: record.at })
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false
    throw error
  } finally {
    reader.close()
  }

  // 4. Unmatched deliveries at end of session history are classified as not-followed.
  for (const id of pending.keys()) {
    ensureStats(stats, id, catalog).notFollowed += 1
  }
  return sinceMs === undefined || matchedRecord
}

/** Evaluate deterministic adherence across all session histories and archive in `historyDir`. */
export async function evaluateAdherence(options: EvaluateAdherenceOptions): Promise<AdherenceReport> {
  const files = collectHistoryFiles(options.historyDir, options.explicitHistoryDir === true)
  const catalog = loadAdherenceCatalog({ configDir: options.configDir, env: options.env })
  const stats = new Map<string, MutableStats>()

  for (const spec of catalog.values()) {
    ensureStats(stats, spec.id, catalog)
  }

  let sessionsScanned = 0
  for (const file of files) {
    const scanned = await scanSessionFile(file, catalog, stats, options.sinceMs)
    if (scanned) sessionsScanned += 1
  }

  const targetFilter = options.rizzId !== undefined ? canonicalRizzId(options.rizzId) : undefined
  const rizzes: RizzAdherenceSummary[] = [...stats.values()]
    .filter((entry) => targetFilter === undefined || entry.id === targetFilter)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((entry) => ({
      id: entry.id,
      source: entry.source,
      measurable: entry.measurable,
      deliveries: entry.deliveries,
      followed: entry.followed,
      notFollowed: entry.notFollowed,
      unmeasurable: entry.unmeasurable,
      lastDeliveredAt: entry.lastDeliveredAt,
      lastFollowedAt: entry.lastFollowedAt,
    }))

  const totals = rizzes.reduce(
    (acc, entry) => ({
      deliveries: acc.deliveries + entry.deliveries,
      followed: acc.followed + entry.followed,
      notFollowed: acc.notFollowed + entry.notFollowed,
      unmeasurable: acc.unmeasurable + entry.unmeasurable,
    }),
    { deliveries: 0, followed: 0, notFollowed: 0, unmeasurable: 0 },
  )

  return {
    historyDir: options.historyDir,
    ...(options.sinceMs !== undefined ? { since: new Date(options.sinceMs).toISOString().slice(0, 10) } : {}),
    sessionsScanned,
    rizzes,
    totals,
  }
}
