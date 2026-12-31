/**
 * Schema versioning and migration for persisted `SessionMemory` snapshots (`t-7059b6`).
 *
 * Supports restoring both legacy schema v2 snapshots (separate `heldSkills`, `joinedSkills`,
 * `idleSkills`, `awaitsCompaction`) and unified-ledger schema v3 snapshots. Migrated records from
 * schema v2 are explicitly tagged `emissionStatus: "unconfirmed-legacy"` so they prevent
 * unintended replay without ever being treated as proof of actual emission.
 */

import { freshLedger, type RuleSessionLedger } from "../core/ledger.js"
import type { SessionContributionLedgerEntry, StoredContribution } from "../contributions/contribution-types.js"
import type { SessionRuntimeSnapshot } from "../core/session-store.js"
import type { SessionPendingState } from "./handoff-protocol.js"

/** Legacy split-lifecycle snapshot schema (pre-unified ledger). */
export const LEGACY_SESSION_MEMORY_SCHEMA = 2

/** Unified-ledger snapshot schema. */
export const SESSION_MEMORY_SCHEMA = 3

/** Legacy schema v2 session snapshot shape. */
export interface KeptSessionV2 {
  readonly schema: typeof LEGACY_SESSION_MEMORY_SCHEMA
  readonly savedAt: number
  readonly runtime: SessionRuntimeSnapshot
  readonly heldSkills: readonly (readonly [string, string])[]
  readonly joinedSkills: readonly string[]
  readonly idleSkills?: readonly string[]
  readonly calledManuals: readonly string[]
  readonly recentPaths: readonly string[]
  readonly reported: readonly string[]
  readonly advisedTarget?: string
  readonly nudgedWakeUps?: readonly string[]
  readonly recordedFailures?: readonly string[]
  readonly awaitsCompaction: boolean
  /** Monotonic per-session epoch incremented on compaction/reset to reject stale handoff reports (`t-d4924c`). */
  readonly sessionEpoch?: number
  /** Authoritative per-session pending queue of deferred prompts, withdrawals, and missing reports (`t-d4924c`). */
  readonly pendingQueue?: SessionPendingState
  /** Persisted per-session generic contribution delivery, allowance, and settlement ledgers (`SRQ-RIZ-109`). */
  readonly contributions?: Readonly<Record<string, SessionContributionLedgerEntry>>
  /** Persisted per-session stored generic contributions surviving service restarts (`SRQ-RIZ-109`). */
  readonly storedContributions?: Readonly<Record<string, StoredContribution>>
}

/** Unified-ledger schema v3 session snapshot shape. */
export interface KeptSessionV3 {
  readonly schema: typeof SESSION_MEMORY_SCHEMA
  readonly savedAt: number
  readonly runtime: SessionRuntimeSnapshot
  readonly calledManuals: readonly string[]
  readonly recentPaths: readonly string[]
  readonly reported: readonly string[]
  readonly advisedTarget?: string
  readonly nudgedWakeUps?: readonly string[]
  readonly recordedFailures?: readonly string[]
  readonly awaitsCompaction: boolean
  /** Monotonic per-session epoch incremented on compaction/reset to reject stale handoff reports (`t-d4924c`). */
  readonly sessionEpoch?: number
  /** Authoritative per-session pending queue of deferred prompts, withdrawals, and missing reports (`t-d4924c`). */
  readonly pendingQueue?: SessionPendingState
  /** Persisted per-session generic contribution delivery, allowance, and settlement ledgers (`SRQ-RIZ-109`). */
  readonly contributions?: Readonly<Record<string, SessionContributionLedgerEntry>>
  /** Persisted per-session stored generic contributions surviving service restarts (`SRQ-RIZ-109`). */
  readonly storedContributions?: Readonly<Record<string, StoredContribution>>
}

/** Whether a ledger entry's held wording comes from a migrated pre-handoff snapshot rather than confirmed emission. */
export function isUnconfirmedLegacyLedger(ledger: Pick<RuleSessionLedger, "emissionStatus">): boolean {
  return ledger.emissionStatus === "unconfirmed-legacy"
}

function canonicalSkillRuleId(skillId: string): string {
  return skillId.startsWith("skill:") ? skillId : `skill:${skillId}`
}

function normalizeLegacyRuleLedger(led: RuleSessionLedger): RuleSessionLedger {
  const normalized: RuleSessionLedger = { ...freshLedger(), ...led }
  const hadRecordedDelivery = normalized.knownText !== undefined || normalized.fires > 0
  return {
    ...normalized,
    emissionStatus: hadRecordedDelivery ? "unconfirmed-legacy" : "none",
  }
}

/**
 * Migrate a legacy schema v2 snapshot into a schema v3 unified-ledger snapshot.
 *
 * - Tags migrated rule ledgers and migrated skill ledgers with `emissionStatus: "unconfirmed-legacy"`
 *   (never `"confirmed"`), preventing unintended replay without claiming emission proof.
 * - Preserves `awaitsCompaction` as `runtime.pendingCompaction = true` and marks held skills as
 *   lost by that pending compaction so the next speakable event recovers them symmetrically.
 */
export function migrateLegacySessionSnapshot(v2: KeptSessionV2): KeptSessionV3 {
  const awaitsCompaction = v2.awaitsCompaction === true || v2.runtime.pendingCompaction === true
  const mergedRules = new Map<string, RuleSessionLedger>()

  for (const [ruleId, rawLedger] of v2.runtime.rules ?? []) {
    mergedRules.set(ruleId, normalizeLegacyRuleLedger(rawLedger))
  }

  const heldMap = new Map<string, string>(v2.heldSkills ?? [])
  const joinedSet = new Set<string>(v2.joinedSkills ?? [])
  const idleSet = new Set<string>(v2.idleSkills ?? [])
  const allSkillIds = new Set<string>([...heldMap.keys(), ...joinedSet, ...idleSet])

  for (const rawSkillId of allSkillIds) {
    const canonicalId = canonicalSkillRuleId(rawSkillId)
    if (mergedRules.has(canonicalId)) continue
    const digest = heldMap.get(rawSkillId)
    const wasHeld = digest !== undefined
    const isJoined = joinedSet.has(rawSkillId)
    const isIdle = idleSet.has(rawSkillId)
    const bareName = rawSkillId.startsWith("skill:") ? rawSkillId.slice("skill:".length) : rawSkillId

    mergedRules.set(canonicalId, {
      ...freshLedger(),
      fires: wasHeld ? 1 : 0,
      matches: wasHeld || isJoined ? 1 : 0,
      lastFiredAt: wasHeld ? v2.savedAt : 0,
      lastTurnFired: wasHeld ? v2.runtime.turn : -1,
      ...(wasHeld && !awaitsCompaction ? { knownText: digest } : {}),
      emissionStatus: wasHeld ? "unconfirmed-legacy" : "none",
      isLostByCompaction: wasHeld && awaitsCompaction,
      active: wasHeld || isJoined,
      expired: false,
      activatedTurn: v2.runtime.turn,
      onlyNamed: wasHeld && !isJoined,
      isIdle,
      lastOwner: "skills",
      lastLabel: bareName,
    })
  }

  return {
    schema: SESSION_MEMORY_SCHEMA,
    savedAt: v2.savedAt,
    runtime: {
      ...v2.runtime,
      ...(awaitsCompaction ? { pendingCompaction: true } : {}),
      rules: [...mergedRules.entries()],
    },
    calledManuals: [...(v2.calledManuals ?? [])],
    recentPaths: [...(v2.recentPaths ?? [])],
    reported: [...(v2.reported ?? [])],
    ...(v2.advisedTarget !== undefined ? { advisedTarget: v2.advisedTarget } : {}),
    ...(Array.isArray(v2.nudgedWakeUps) && v2.nudgedWakeUps.length > 0 ? { nudgedWakeUps: [...v2.nudgedWakeUps] } : {}),
    ...(Array.isArray(v2.recordedFailures) && v2.recordedFailures.length > 0 ? { recordedFailures: [...v2.recordedFailures] } : {}),
    awaitsCompaction,
  }
}

/**
 * Parse and validate a persisted session-memory JSON payload, transparently migrating schema v2
 * to schema v3 and rejecting unknown schemas, wrong session keys, or expired snapshots.
 */
export function parseKeptSession(
  raw: string,
  expectedKey: string,
  now: number,
  keepMs: number,
): KeptSessionV3 | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined
  const record = parsed as { schema?: unknown; savedAt?: unknown; runtime?: { sessionID?: unknown } }
  if (!record.runtime || typeof record.runtime !== "object" || record.runtime.sessionID !== expectedKey) {
    return undefined
  }
  if (typeof record.savedAt !== "number" || now - record.savedAt > keepMs) return undefined
  if (record.schema === LEGACY_SESSION_MEMORY_SCHEMA) {
    return migrateLegacySessionSnapshot(parsed as KeptSessionV2)
  }
  if (record.schema === SESSION_MEMORY_SCHEMA) {
    return parsed as KeptSessionV3
  }
  return undefined
}
