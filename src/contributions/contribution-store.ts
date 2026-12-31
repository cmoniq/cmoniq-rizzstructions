/**
 * Isolated storage, lifecycle tracking, confirmed-output settlement, pacing allowance enforcement,
 * and stale-outcome protection for generic owner-defined contributions (`SRQ-RIZ-109`, `SRQ-RIZ-111`).
 *
 * Strictly isolates per-session contributions by `(program, session, owner)` and keeps machine-wide
 * publications read-only across sessions so each session matches, paces, deduplicates, and settles
 * independently with zero cross-session disclosure.
 */
import type { RizzplayContribution } from "@cmoniq/cmoniq-rizzler"
import type { PromptFacts } from "../core/prompt.js"
import { readCmoniqToolEntry, readCmoniqToolsRegistry } from "../service/cmoniq-tools.js"
import { isContributionExpired, matchesContributionSession, matchesContributionSettledBy } from "./contribution-matcher.js"
import type {
  ContributionDeliveryEffect,
  ContributionLifecycleState,
  ContributionSessionFacts,
  ContributionStatusView,
  ContributionValidationFailure,
  SessionContributionLedgerEntry,
  StoredContribution,
} from "./contribution-types.js"
import type { ValidatedContributionPublication } from "./validate-contribution.js"

const FRESH_LEDGER: SessionContributionLedgerEntry = {
  sessionDeliveries: 0,
  lastTurn: -1,
  turnDeliveries: 0,
  status: "published",
}

/** Whether `owner` is explicitly disabled in `cmoniq-tools.json` (unregistered standalone tools stay allowed). */
export function isContributionOwnerDisabled(owner: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const registry = readCmoniqToolsRegistry(env)
  if (registry.enabled === false) return true
  const entry = readCmoniqToolEntry(owner, env)
  return entry?.enabled === false
}

export type ContributionPublishOutcome =
  | { readonly ok: true; readonly status: ContributionStatusView }
  | { readonly ok: false; readonly failure: ContributionValidationFailure }

export class ContributionStore {
  /** Per-session published contributions keyed by `sessionKey` -> `<owner>/<id>`. */
  private readonly sessionItems: Map<string, Map<string, StoredContribution>>
  /** Machine-wide published contributions keyed by `<owner>/<id>`. */
  private readonly machineItems = new Map<string, StoredContribution>()
  /** Most recent synced session facts per session (used for queued-effect reconciliation). */
  private readonly lastSessionFacts = new Map<string, ContributionSessionFacts>()

  constructor(
    /** Persisted per-session delivery/allowance/settlement ledgers shared with `SessionMemory`. */
    private readonly ledgers: Map<string, Map<string, SessionContributionLedgerEntry>>,
    /** Persisted per-session stored contributions shared with `SessionMemory` across restarts. */
    sessionItems: Map<string, Map<string, StoredContribution>> = new Map(),
  ) {
    this.sessionItems = sessionItems
  }

  private sessionBucket(sessionKey: string): Map<string, StoredContribution> {
    let bucket = this.sessionItems.get(sessionKey)
    if (!bucket) {
      bucket = new Map<string, StoredContribution>()
      this.sessionItems.set(sessionKey, bucket)
    }
    return bucket
  }

  private ledgerBucket(sessionKey: string): Map<string, SessionContributionLedgerEntry> {
    let bucket = this.ledgers.get(sessionKey)
    if (!bucket) {
      bucket = new Map<string, SessionContributionLedgerEntry>()
      this.ledgers.set(sessionKey, bucket)
    }
    return bucket
  }

  private ledgerOf(sessionKey: string, canonicalId: string): SessionContributionLedgerEntry {
    return this.ledgers.get(sessionKey)?.get(canonicalId) ?? FRESH_LEDGER
  }

  /** Store a validated per-session or machine-wide contribution (rejecting stale lower revisions). */
  publish(
    validated: ValidatedContributionPublication,
    sessionKey?: string,
    compiledByRef?: ReadonlyMap<string, RizzplayContribution>,
    env: NodeJS.ProcessEnv = process.env,
    nowMs: number = Date.now(),
  ): ContributionPublishOutcome {
    const { stored } = validated
    const targetMap = validated.scope === "machine" ? this.machineItems : this.sessionBucket(sessionKey!)
    const existing = targetMap.get(stored.canonicalId)
    if (existing && stored.revision < existing.revision) {
      return {
        ok: false,
        failure: {
          reason: "stale-revision",
          field: "contribute.revision",
          actual: stored.revision,
          hint: `Current revision for "${stored.canonicalId}" is ${existing.revision}; publish revision >= ${existing.revision}.`,
        },
      }
    }
    targetMap.set(stored.canonicalId, stored)

    if (validated.scope === "session" && sessionKey) {
      const bucket = this.ledgerBucket(sessionKey)
      const prev = bucket.get(stored.canonicalId) ?? FRESH_LEDGER
      bucket.set(stored.canonicalId, {
        ...prev,
        status: stored.withdrawn ? "withdrawn" : "published",
      })
    }

    const status = this.statusOf(
      { scope: validated.scope, sessionKey, canonicalId: stored.canonicalId },
      compiledByRef ?? new Map(),
      env,
      nowMs,
    )!
    return { ok: true, status }
  }

  /** Resolve the active contribution for `(sessionKey, canonicalId)`: per-session overrides machine-wide. */
  storedForSession(sessionKey: string, canonicalId: string): StoredContribution | undefined {
    return this.sessionItems.get(sessionKey)?.get(canonicalId) ?? this.machineItems.get(canonicalId)
  }

  /** Record latest common session facts before evaluation so queued reconciliation reads fresh facts. */
  syncSessionFacts(sessionKey: string, facts: ContributionSessionFacts): void {
    this.lastSessionFacts.set(sessionKey, facts)
  }

  /** Return all legacy built-in rule IDs currently superseded by active contributions in `sessionKey`. */
  supersededLegacyRuleIds(
    sessionKey: string,
    compiledByRef: ReadonlyMap<string, RizzplayContribution>,
    env: NodeJS.ProcessEnv,
    nowMs: number,
  ): ReadonlySet<string> {
    const superseded = new Set<string>()
    for (const compiled of compiledByRef.values()) {
      if (!compiled.supersedesLegacyRuleId) continue
      if (isContributionOwnerDisabled(compiled.owner, env)) continue
      const stored = this.storedForSession(sessionKey, compiled.ref)
      if (!stored || stored.withdrawn) continue
      if (stored.content?.digest !== compiled.digest) continue
      if (isContributionExpired(stored, compiled, nowMs)) continue
      superseded.add(compiled.supersedesLegacyRuleId)
    }
    return superseded
  }

  /** Check whether a contribution may deliver on `turn` under its declared pacing/allowance & settlement rules. */
  canDeliver(
    sessionKey: string,
    compiled: RizzplayContribution,
    stored: StoredContribution,
    turn: number,
    nowMs: number,
    env: NodeJS.ProcessEnv,
  ): boolean {
    if (stored.withdrawn) return false
    if (isContributionOwnerDisabled(compiled.owner, env)) return false
    if (stored.content?.digest !== compiled.digest) return false
    if (isContributionExpired(stored, compiled, nowMs)) return false

    const ledger = this.ledgerOf(sessionKey, stored.canonicalId)
    if (ledger.settledRevision !== undefined && ledger.settledRevision >= stored.revision) return false

    const pace = compiled.pace
    if (pace?.perRevision && ledger.deliveredRevision !== undefined && ledger.deliveredRevision >= stored.revision) {
      return false
    }
    if (pace?.maxPerSession !== undefined && ledger.sessionDeliveries >= pace.maxPerSession) return false
    if (pace?.maxPerTurn !== undefined) {
      const usedThisTurn = ledger.lastTurn === turn ? ledger.turnDeliveries : 0
      if (usedThisTurn >= pace.maxPerTurn) return false
    }
    if (pace?.cooldownTurns !== undefined && ledger.lastTurn >= 0 && turn - ledger.lastTurn < pace.cooldownTurns) {
      return false
    }
    return true
  }

  /** Observe confirmed `tool.after` output and settle any confirmed delivered contribution whose `settledBy` matches. */
  observeConfirmedToolAfter(
    sessionKey: string,
    stepFacts: PromptFacts,
    compiledByRef: ReadonlyMap<string, RizzplayContribution>,
    env: NodeJS.ProcessEnv,
    nowMs: number,
  ): void {
    for (const compiled of compiledByRef.values()) {
      if (!compiled.settledBy || compiled.settledBy.length === 0) continue
      if (isContributionOwnerDisabled(compiled.owner, env)) continue
      const stored = this.storedForSession(sessionKey, compiled.ref)
      if (!stored || stored.withdrawn || stored.content?.digest !== compiled.digest) continue
      if (isContributionExpired(stored, compiled, nowMs)) continue

      const ledger = this.ledgerOf(sessionKey, stored.canonicalId)
      // Settlement requires that THIS exact revision was confirmed emitted first!
      if (ledger.deliveredRevision !== stored.revision) continue
      if (ledger.settledRevision !== undefined && ledger.settledRevision >= stored.revision) continue
      if (!matchesContributionSettledBy(compiled, stepFacts)) continue

      const bucket = this.ledgerBucket(sessionKey)
      bucket.set(stored.canonicalId, {
        ...ledger,
        settledRevision: stored.revision,
        status: "settled",
      })
    }
  }

  /**
   * Verify whether a previously queued contribution delivery effect is still valid before composition.
   *
   * Drops items whose decision changed (`revision` bumped), were withdrawn, expired, settled,
   * changed compiled digest, belong to a now-disabled owner, or no longer match session facts.
   */
  isQueuedEffectStillValid(
    sessionKey: string,
    effect: ContributionDeliveryEffect,
    compiledByRef: ReadonlyMap<string, RizzplayContribution>,
    env: NodeJS.ProcessEnv,
    nowMs: number,
    stepFacts: PromptFacts,
  ): boolean {
    if (isContributionOwnerDisabled(effect.owner, env)) return false
    const compiled = compiledByRef.get(effect.canonicalId)
    if (!compiled || compiled.digest !== effect.contentDigest) return false
    const stored = this.storedForSession(sessionKey, effect.canonicalId)
    if (!stored || stored.withdrawn) return false
    if (stored.revision !== effect.revision) return false
    if (stored.content?.digest !== compiled.digest) return false
    if (isContributionExpired(stored, compiled, nowMs)) return false

    const facts = this.lastSessionFacts.get(sessionKey)
    const turn = facts?.turn ?? effect.turn
    if (!this.canDeliver(sessionKey, compiled, stored, turn, nowMs, env)) return false
    if (facts && !matchesContributionSession(compiled, stored, facts, "prompt", stepFacts)) {
      return false
    }
    return true
  }

  /**
   * Commit one immutable delivery effect strictly after confirmed host handoff (`sayStatus === "emitted"`).
   *
   * Stale-outcome invariant: committing an older `effect.revision` never advances `deliveredRevision`
   * to or past a newer live revision, so a stale outcome can never suppress a newer item.
   */
  commitDeliveryEffect(
    sessionKey: string,
    effect: ContributionDeliveryEffect,
    commitTurn: number,
    nowMs: number = Date.now(),
  ): void {
    const bucket = this.ledgerBucket(sessionKey)
    const prev = bucket.get(effect.canonicalId) ?? FRESH_LEDGER
    const sameTurn = prev.lastTurn === commitTurn
    const nextDeliveredRevision =
      prev.deliveredRevision === undefined ? effect.revision : Math.max(prev.deliveredRevision, effect.revision)
    const live = this.storedForSession(sessionKey, effect.canonicalId)
    const isStaleOutcome = live !== undefined && live.revision > effect.revision

    bucket.set(effect.canonicalId, {
      ...prev,
      deliveredRevision: nextDeliveredRevision,
      sessionDeliveries: prev.sessionDeliveries + 1,
      lastTurn: commitTurn,
      turnDeliveries: sameTurn ? prev.turnDeliveries + 1 : 1,
      lastEmittedAt: nowMs,
      status: isStaleOutcome ? prev.status : "handed_off",
    })
  }

  /** Build the observable lifecycle status for `GET /state?...&contribution=<owner>/<id>`. */
  statusOf(
    query: { readonly scope: "session" | "machine"; readonly sessionKey?: string; readonly canonicalId: string },
    compiledByRef: ReadonlyMap<string, RizzplayContribution>,
    env: NodeJS.ProcessEnv,
    nowMs: number = Date.now(),
  ): ContributionStatusView | undefined {
    const stored =
      query.scope === "machine"
        ? this.machineItems.get(query.canonicalId)
        : query.sessionKey
          ? this.storedForSession(query.sessionKey, query.canonicalId)
          : undefined
    if (!stored) return undefined

    const ledger = query.scope === "session" && query.sessionKey ? this.ledgerOf(query.sessionKey, stored.canonicalId) : FRESH_LEDGER
    const compiled = compiledByRef.get(stored.canonicalId)
    const state = computeLifecycleState(stored, compiled, ledger, env, nowMs)

    return {
      canonicalId: stored.canonicalId,
      owner: stored.owner,
      id: stored.id,
      scope: stored.scope,
      revision: stored.revision,
      state,
      ...(stored.observedAt ? { observedAt: stored.observedAt } : {}),
      ...(stored.expiresAt ? { expiresAt: stored.expiresAt } : {}),
      ...(ledger.deliveredRevision !== undefined ? { deliveredRevision: ledger.deliveredRevision } : {}),
      ...(ledger.settledRevision !== undefined ? { settledRevision: ledger.settledRevision } : {}),
      sessionDeliveries: ledger.sessionDeliveries,
    }
  }

  /** Forget all transient and persisted per-session state for `sessionKey`. */
  deleteSession(sessionKey: string): void {
    this.sessionItems.delete(sessionKey)
    this.lastSessionFacts.delete(sessionKey)
    this.ledgers.delete(sessionKey)
  }
}

function computeLifecycleState(
  stored: StoredContribution,
  compiled: RizzplayContribution | undefined,
  ledger: SessionContributionLedgerEntry,
  env: NodeJS.ProcessEnv,
  nowMs: number,
): ContributionLifecycleState {
  if (stored.withdrawn) return "withdrawn"
  if (isContributionOwnerDisabled(stored.owner, env)) return "withdrawn"
  if (compiled && isContributionExpired(stored, compiled, nowMs)) return "expired"
  if (stored.expiresAtMs !== undefined && stored.expiresAtMs <= nowMs) return "expired"
  if (ledger.settledRevision !== undefined && ledger.settledRevision >= stored.revision) return "settled"
  if (ledger.deliveredRevision !== undefined && ledger.deliveredRevision >= stored.revision) return "handed_off"
  return "published"
}
