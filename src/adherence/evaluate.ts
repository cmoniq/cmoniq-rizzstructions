/**
 * Deterministic instruction-adherence evaluator across session histories and archive
 * (`SRQ-RIZ-086`, `SRQ-RIZ-090`, `SRQ-RIZ-051`, `t-c7aad1`).
 *
 * Consumes the `t-b75ef8` recording contract with zero LLM calls and zero extra prompt/output
 * retention:
 * - Follow-up windows open ONLY at actual non-withdrawal emission (`full`, `brief`, or `nudge`)
 *   and never for deferred, refused, withdrawal, or `unknown`-evidence steps.
 * - A qualifying command/tool/path occurring before actual emission (`record.at < emittedAt`, or
 *   `record.at <= emittedAt` for delayed handoffs) cannot satisfy the follow-up window.
 * - Confirmed emissions, legacy selection-only/unconfirmed estimates, and unknown handoffs are
 *   accounted explicitly in `report.evidence` while keeping existing CLI and JSON fields intact.
 * - Follow-up observes temporal ordering after emission and is never equated with causation.
 */
import { matchesPromptCondition } from "../core/prompt.js"
import type { DeliveryEvidence, InjectionStepRecord } from "../service/history-protocol.js"
import {
  canonicalRizzId,
  deliveryEmissionTimeOf,
  isCountedAdherenceDelivery,
  loadAdherenceCatalog,
  loadAdherenceContributionAliases,
  type AdherenceRizzSource,
  type AdherenceRizzSpec,
} from "./catalog.js"
import {
  evaluateCheckResultsWithEvidence,
  parseSinceDate,
  recordSessionDelivery,
  type CheckAdherenceSummary,
  type SessionDeliveryEvidenceIndex,
  type SessionDeliveryIndex,
} from "./check-results.js"
import {
  collectSessionHistoryFileGroups,
  effectiveStepTimeOf,
  emptyMutableEvidence,
  evidenceBucketFor,
  isRecordAfterEmission,
  loadDeduplicatedSessionRecords,
  noteStepEvidence,
  recordEvidenceOf,
  type AdherenceEvidenceSummary,
  type MutableEvidenceSummary,
} from "./session-history-scan.js"

export { parseSinceDate }
export type { AdherenceEvidenceSummary, AdherenceOutcomeCounts } from "./session-history-scan.js"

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
  /** Explicit breakdown distinguishing confirmed emissions from legacy selection-only estimates and unknown steps. */
  readonly evidence: AdherenceEvidenceSummary
}

/** Inputs to `evaluateAdherence`. */
export interface EvaluateAdherenceOptions {
  readonly historyDir: string
  /** True when the caller explicitly passed `--history <dir>` so missing paths fail with exit code 2. */
  readonly explicitHistoryDir?: boolean
  readonly configDir?: string
  readonly cmonLogDir?: string
  readonly rizzId?: string
  /** Inclusive lower bound (UTC epoch ms); records whose effective emission timestamp `< sinceMs` are excluded. */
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
  readonly selectedAt: number
  readonly emittedAt: number
  readonly hasExplicitEmittedAt: boolean
  readonly evidence: DeliveryEvidence
  situationMatched: boolean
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
  return work !== undefined && matchesPromptCondition(check, { tool: work.tool, path: work.path, command: work.command, env: [] })
}

function resolveDeliveryRizzId(deliveryId: string, aliases: ReadonlyMap<string, string>): string {
  const canonical = canonicalRizzId(deliveryId)
  return aliases.get(canonical) ?? canonical
}

function matchesSpecInRecord(
  spec: AdherenceRizzSpec,
  record: InjectionStepRecord,
  aliases: ReadonlyMap<string, string>,
): boolean {
  const checks = followUpChecksOf(spec)
  if (checks.length > 0) {
    return checks.some((check) => matchesWorkCheckInRecord(check, record))
  }
  if (!spec.hasWorkUntil) return false
  return record.transitions.some(
    (transition) =>
      resolveDeliveryRizzId(transition.id, aliases) === spec.id &&
      transition.kind === "deactivated" &&
      transition.reason === "until",
  )
}

function recordUnfollowedOutcome(
  id: string,
  openDelivery: PendingDelivery,
  catalog: ReadonlyMap<string, AdherenceRizzSpec>,
  stats: Map<string, MutableStats>,
  evidence: MutableEvidenceSummary,
  targetFilter: string | undefined,
): void {
  const entry = ensureStats(stats, id, catalog)
  const spec = catalog.get(id)
  const bucket = evidenceBucketFor(evidence, openDelivery.evidence)
  const countsTowardFilter = targetFilter === undefined || id === targetFilter
  if (spec?.situationCheck && !openDelivery.situationMatched) {
    entry.notNeeded += 1
    if (countsTowardFilter) bucket.notNeeded += 1
  } else {
    entry.notFollowed += 1
    if (countsTowardFilter) bucket.notFollowed += 1
  }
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

/** Evaluate one deduplicated session timeline (live and/or archive) into `stats` and `evidence`. */
async function scanSessionGroup(
  filePaths: readonly string[],
  catalog: ReadonlyMap<string, AdherenceRizzSpec>,
  aliases: ReadonlyMap<string, string>,
  stats: Map<string, MutableStats>,
  evidence: MutableEvidenceSummary,
  sessionDeliveries: SessionDeliveryIndex,
  sessionDeliveryEvidence: SessionDeliveryEvidenceIndex,
  sinceMs: number | undefined,
  targetFilter: string | undefined,
): Promise<boolean> {
  const records = await loadDeduplicatedSessionRecords(filePaths)
  const pending = new Map<string, PendingDelivery>()
  let matchedRecord = false

  for (const record of records) {
    const stepEvidence = recordEvidenceOf(record)
    const isUnknown = stepEvidence === "unknown"
    const delivered = isUnknown ? [] : record.deliveries.filter(isCountedAdherenceDelivery)

    for (const delivery of delivered) {
      recordSessionDelivery(
        sessionDeliveries,
        record.session,
        resolveDeliveryRizzId(delivery.id, aliases),
        deliveryEmissionTimeOf(delivery, record),
        sessionDeliveryEvidence,
        stepEvidence,
      )
    }

    if (sinceMs !== undefined && effectiveStepTimeOf(record) < sinceMs) continue
    matchedRecord = true
    noteStepEvidence(evidence, stepEvidence)

    const redeliveredIds = new Set(delivered.map((delivery) => resolveDeliveryRizzId(delivery.id, aliases)))

    // 1. A new non-withdrawal emission closes the previous follow-up window before this record.
    for (const id of redeliveredIds) {
      const openDelivery = pending.get(id)
      if (!openDelivery) continue
      recordUnfollowedOutcome(id, openDelivery, catalog, stats, evidence, targetFilter)
      pending.delete(id)
    }

    // 2. Evaluate open follow-up windows strictly against work occurring AFTER actual emission.
    for (const [id, openDelivery] of [...pending.entries()]) {
      const spec = catalog.get(id)
      if (!spec) {
        pending.delete(id)
        continue
      }
      if (!isRecordAfterEmission(record, openDelivery)) continue
      if (matchesSpecInRecord(spec, record, aliases)) {
        const entry = ensureStats(stats, id, catalog)
        entry.followed += 1
        entry.lastFollowedAt =
          entry.lastFollowedAt === null
            ? openDelivery.emittedAt
            : Math.max(entry.lastFollowedAt, openDelivery.emittedAt)
        if (targetFilter === undefined || id === targetFilter) {
          evidenceBucketFor(evidence, openDelivery.evidence).followed += 1
        }
        pending.delete(id)
        continue
      }
      if (spec.situationCheck && !openDelivery.situationMatched && matchesWorkCheckInRecord(spec.situationCheck, record)) {
        openDelivery.situationMatched = true
      }
    }

    // 3. Open follow-up windows strictly at actual non-withdrawal emissions (never deferred/refused/unknown).
    if (isUnknown) continue
    for (const delivery of delivered) {
      const id = resolveDeliveryRizzId(delivery.id, aliases)
      const emittedAt = deliveryEmissionTimeOf(delivery, record)
      const entry = ensureStats(stats, id, catalog)
      entry.deliveries += 1
      entry.lastDeliveredAt =
        entry.lastDeliveredAt === null ? emittedAt : Math.max(entry.lastDeliveredAt, emittedAt)
      const countsTowardFilter = targetFilter === undefined || id === targetFilter
      const bucket = evidenceBucketFor(evidence, stepEvidence)
      if (countsTowardFilter) bucket.deliveries += 1
      const spec = catalog.get(id)
      if (!isSpecMeasurable(spec)) {
        entry.unmeasurable += 1
        if (countsTowardFilter) bucket.unmeasurable += 1
        continue
      }
      const existingOpen = pending.get(id)
      if (existingOpen) {
        recordUnfollowedOutcome(id, existingOpen, catalog, stats, evidence, targetFilter)
      }
      pending.set(id, {
        selectedAt: record.at,
        emittedAt,
        hasExplicitEmittedAt: delivery.emittedAt !== undefined || record.emittedAt !== undefined,
        evidence: stepEvidence,
        situationMatched: false,
      })
    }
  }

  // 4. Close remaining open windows at end of session history.
  for (const [id, openDelivery] of pending.entries()) {
    recordUnfollowedOutcome(id, openDelivery, catalog, stats, evidence, targetFilter)
  }
  return sinceMs === undefined ? records.length > 0 : matchedRecord
}

/** Evaluate deterministic adherence across all session histories and archive in `historyDir`. */
export async function evaluateAdherence(options: EvaluateAdherenceOptions): Promise<AdherenceReport> {
  const fileGroups = collectSessionHistoryFileGroups(
    options.historyDir,
    options.explicitHistoryDir === true,
    (dir, reason) => {
      throw new AdherenceDirectoryError(dir, reason)
    },
  )
  const catalog = loadAdherenceCatalog({ configDir: options.configDir, env: options.env })
  const aliases = loadAdherenceContributionAliases(options.env)
  const stats = new Map<string, MutableStats>()
  const evidence = emptyMutableEvidence()
  const targetFilter = options.rizzId !== undefined ? resolveDeliveryRizzId(options.rizzId, aliases) : undefined

  for (const spec of catalog.values()) {
    ensureStats(stats, spec.id, catalog)
  }

  const sessionDeliveries: SessionDeliveryIndex = new Map()
  const sessionDeliveryEvidence: SessionDeliveryEvidenceIndex = new Map()
  let sessionsScanned = 0
  for (const group of fileGroups) {
    const scanned = await scanSessionGroup(
      group, catalog, aliases, stats, evidence, sessionDeliveries, sessionDeliveryEvidence, options.sinceMs, targetFilter,
    )
    if (scanned) sessionsScanned += 1
  }

  const checkEvaluation = evaluateCheckResultsWithEvidence({
    sessionDeliveries,
    sessionDeliveryEvidence,
    rizzId: options.rizzId,
    sinceMs: options.sinceMs,
    cmonLogDir: options.cmonLogDir,
    env: options.env,
  })
  evidence.checks = { ...checkEvaluation.evidence }

  const rizzes: RizzAdherenceSummary[] = [...stats.values()]
    .filter((entry) => targetFilter === undefined || entry.id === targetFilter)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(({ id, source, measurable, deliveries, followed, notFollowed, notNeeded, unmeasurable, lastDeliveredAt, lastFollowedAt }) => ({
      id, source, measurable, deliveries, followed, notFollowed, notNeeded, unmeasurable, lastDeliveredAt, lastFollowedAt,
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
    checks: checkEvaluation.checks,
    evidence,
  }
}
