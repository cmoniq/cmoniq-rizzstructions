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
import {
  evaluateCheckResults,
  parseSinceDate,
  recordSessionDelivery,
  type CheckAdherenceSummary,
  type SessionDeliveryIndex,
} from "./check-results.js"

export { parseSinceDate }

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
  readonly notNeeded: number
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
    readonly notNeeded: number
    readonly unmeasurable: number
  }
  readonly checks: readonly CheckAdherenceSummary[]
}

/** Inputs to `evaluateAdherence`. */
export interface EvaluateAdherenceOptions {
  readonly historyDir: string
  /** True when the caller explicitly passed `--history <dir>` so missing paths fail with exit code 2. */
  readonly explicitHistoryDir?: boolean
  readonly configDir?: string
  readonly cmonLogDir?: string
  readonly rizzId?: string
  /** Inclusive lower bound (UTC epoch ms); records with `record.at < sinceMs` are excluded. */
  readonly sinceMs?: number
  readonly env?: NodeJS.ProcessEnv
}

interface MutableStats {
  readonly id: string
  readonly source: AdherenceRizzSource | "history-only"
  readonly measurable: boolean
  deliveries: number
  followed: number
  notFollowed: number
  notNeeded: number
  unmeasurable: number
  lastDeliveredAt: number | null
  lastFollowedAt: number | null
}

interface PendingDelivery {
  readonly at: number
  situationMatched: boolean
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

function matchesWorkCheckInRecord(
  check: NonNullable<AdherenceRizzSpec["followUpCheck"]>,
  record: InjectionStepRecord,
): boolean {
  const work = record.work
  if (!work) return false
  return matchesPromptCondition(check, {
    tool: work.tool,
    path: work.path,
    command: work.command,
    env: [],
  })
}

function matchesSpecInRecord(spec: AdherenceRizzSpec, record: InjectionStepRecord): boolean {
  const checks = followUpChecksOf(spec)
  if (checks.length > 0) {
    return checks.some((check) => matchesWorkCheckInRecord(check, record))
  }
  if (!spec.hasWorkUntil) return false
  return record.transitions.some(
    (transition) =>
      canonicalRizzId(transition.id) === spec.id &&
      transition.kind === "deactivated" &&
      transition.reason === "until",
  )
}

function recordUnfollowedOutcome(
  id: string,
  openDelivery: PendingDelivery,
  catalog: ReadonlyMap<string, AdherenceRizzSpec>,
  stats: Map<string, MutableStats>,
): void {
  const entry = ensureStats(stats, id, catalog)
  const spec = catalog.get(id)
  if (spec?.situationCheck && !openDelivery.situationMatched) {
    entry.notNeeded += 1
  } else {
    entry.notFollowed += 1
  }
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
    notNeeded: 0,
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
  sessionDeliveries: SessionDeliveryIndex,
  sinceMs?: number,
): Promise<boolean> {
  const pending = new Map<string, PendingDelivery>()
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
      const delivered = record.deliveries.filter(isNonWithdrawalDelivery)
      for (const delivery of delivered) {
        recordSessionDelivery(sessionDeliveries, record.session, canonicalRizzId(delivery.id), record.at)
      }
      if (sinceMs !== undefined && record.at < sinceMs) continue
      matchedRecord = true

      const redeliveredIds = new Set(delivered.map((delivery) => canonicalRizzId(delivery.id)))

      // 1. A new non-withdrawal delivery closes the previous follow-up window before this record.
      for (const id of redeliveredIds) {
        const openDelivery = pending.get(id)
        if (!openDelivery) continue
        recordUnfollowedOutcome(id, openDelivery, catalog, stats)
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
          continue
        }
        if (spec.situationCheck && !openDelivery.situationMatched && matchesWorkCheckInRecord(spec.situationCheck, record)) {
          openDelivery.situationMatched = true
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
        const existingOpen = pending.get(id)
        if (existingOpen) {
          recordUnfollowedOutcome(id, existingOpen, catalog, stats)
        }
        pending.set(id, { at: record.at, situationMatched: false })
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false
    throw error
  } finally {
    reader.close()
  }

  // 4. Unmatched deliveries at end of session history are classified as not-needed or not-followed.
  for (const [id, openDelivery] of pending.entries()) {
    recordUnfollowedOutcome(id, openDelivery, catalog, stats)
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

  const sessionDeliveries: SessionDeliveryIndex = new Map()
  let sessionsScanned = 0
  for (const file of files) {
    const scanned = await scanSessionFile(file, catalog, stats, sessionDeliveries, options.sinceMs)
    if (scanned) sessionsScanned += 1
  }
  const checks = evaluateCheckResults({
    sessionDeliveries,
    rizzId: options.rizzId,
    sinceMs: options.sinceMs,
    cmonLogDir: options.cmonLogDir,
    env: options.env,
  })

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
      notNeeded: entry.notNeeded,
      unmeasurable: entry.unmeasurable,
      lastDeliveredAt: entry.lastDeliveredAt,
      lastFollowedAt: entry.lastFollowedAt,
    }))

  const totals = rizzes.reduce(
    (acc, entry) => ({
      deliveries: acc.deliveries + entry.deliveries,
      followed: acc.followed + entry.followed,
      notFollowed: acc.notFollowed + entry.notFollowed,
      notNeeded: acc.notNeeded + entry.notNeeded,
      unmeasurable: acc.unmeasurable + entry.unmeasurable,
    }),
    { deliveries: 0, followed: 0, notFollowed: 0, notNeeded: 0, unmeasurable: 0 },
  )

  return {
    historyDir: options.historyDir,
    ...(options.sinceMs !== undefined ? { since: new Date(options.sinceMs).toISOString().slice(0, 10) } : {}),
    sessionsScanned,
    rizzes,
    totals,
    checks,
  }
}
