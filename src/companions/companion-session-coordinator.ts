import type { RizzplayContribution } from "@cmoniq/cmoniq-rizzler"
import { ContributionStore } from "../contributions/contribution-store.js"
import {
  CONTRIBUTION_SESSION_STATE_NAMESPACE,
  parseContributionDeliveryEffect,
  type ContributionSessionFacts,
  type ContributionSessionSnapshot,
  type SessionContributionLedgerEntry,
  type StoredContribution,
} from "../contributions/contribution-types.js"
import type { RizzstructionsEngine } from "../core/engine.js"
import type { FocusState } from "../core/focus.js"
import type { PromptFacts } from "../core/prompt.js"
import type { QueuedPendingPrompt } from "../service/handoff-protocol.js"
import {
  HOST_IDE_STATE_NAMESPACE,
  HostIdentityState,
  parseHostRoutedGuidanceEffect,
} from "../service/host-identity-state.js"
import type { MachineStatePublication } from "../service/protocol.js"
import type { TargetSessionSnapshot } from "../targets/types.js"

/**
 * Unified companion-boundary session coordinator (`t-93c969`).
 *
 * Isolates live-state companion projections and confirmed delivery suppression effects behind
 * one generic interface so `ServiceSessions`, `handoff-reconcile.ts`, `handoff-commit.ts`, and
 * `evaluate-session-delivery.ts` hold zero companion-specific branches.
 */

export interface CompanionEvaluationSyncInputs {
  readonly program: string
  readonly idePid?: number
  readonly model?: string
  readonly scope?: TargetSessionSnapshot
  readonly focus?: FocusState
  readonly contract?: unknown
  readonly recentPaths: readonly string[]
  readonly changedPaths: readonly string[]
  readonly path?: string
  readonly command?: string
  readonly prompt?: string
  readonly openRequests: readonly string[]
  readonly turn: number
}

/**
 * Extract the generic `deliveryEffect` from a queued prompt, if present.
 */
export function resolveQueuedDeliveryEffect(
  queued: QueuedPendingPrompt,
): Readonly<Record<string, unknown>> | undefined {
  return queued.deliveryEffect
}

export class CompanionSessionCoordinator {
  private readonly hostIdentity = new HostIdentityState()
  readonly contributions: ContributionStore

  constructor(deps: {
    readonly contributions?: Map<string, Map<string, SessionContributionLedgerEntry>>
    readonly storedContributions?: Map<string, Map<string, StoredContribution>>
  } = {}) {
    this.contributions = new ContributionStore(deps.contributions ?? new Map(), deps.storedContributions ?? new Map())
  }

  /** React to per-session state publications relevant to live-state companions. */
  onSessionStatePublished(sessionKey: string, namespace: string, value: unknown): void {
    if (namespace === HOST_IDE_STATE_NAMESPACE) {
      this.hostIdentity.recordIdePid(sessionKey, (value as { pid?: unknown } | undefined)?.pid)
    }
  }

  /** Distribute machine-wide live-state publications to generic state storage. */
  publishMachineState(publication: MachineStatePublication): void {
    this.hostIdentity.publishMachineState(publication)
  }

  /** Read the latest machine-wide live state stored under `namespace`. */
  machineStateOf(namespace: string): unknown {
    return this.hostIdentity.machineStateOf(namespace)
  }

  /** Sync generic host identity into the session engine before rule evaluation. */
  syncForEvaluation(
    engine: RizzstructionsEngine,
    sessionKey: string,
    inputs: CompanionEvaluationSyncInputs,
  ): void {
    this.hostIdentity.syncForEvaluation(engine, sessionKey, inputs.idePid)
  }

  /** Sync generic contribution snapshot and legacy-rule supersession set into the session engine. */
  syncContributionsForEvaluation(
    engine: RizzstructionsEngine,
    sessionKey: string,
    compiledByRef: ReadonlyMap<string, RizzplayContribution>,
    sessionFacts: ContributionSessionFacts,
    env: NodeJS.ProcessEnv,
  ): void {
    this.contributions.syncSessionFacts(sessionKey, sessionFacts)
    const supersededLegacyRuleIds = this.contributions.supersededLegacyRuleIds(
      sessionKey,
      compiledByRef,
      env,
      sessionFacts.nowMs,
    )
    const snapshot: ContributionSessionSnapshot = {
      sessionKey,
      sessionFacts,
      compiledByRef,
      supersededLegacyRuleIds,
    }
    engine.setState(sessionKey, CONTRIBUTION_SESSION_STATE_NAMESPACE, snapshot)
  }

  /**
   * Check whether a previously queued delivery's companion or contribution effect still matches live state.
   * Returns `true` for entries that carry no delivery effect.
   */
  isQueuedEffectStillValid(
    sessionKey: string,
    queued: QueuedPendingPrompt,
    nowMs: number = Date.now(),
    compiledContributions?: ReadonlyMap<string, RizzplayContribution>,
    env: NodeJS.ProcessEnv = process.env,
    stepFacts?: PromptFacts,
  ): boolean {
    const effect = resolveQueuedDeliveryEffect(queued)
    if (!effect) return true
    const contribEffect = parseContributionDeliveryEffect(effect)
    if (contribEffect) {
      return this.contributions.isQueuedEffectStillValid(
        sessionKey,
        contribEffect,
        compiledContributions ?? new Map(),
        env,
        nowMs,
        stepFacts ?? { env: [] },
      )
    }
    const hostEffect = parseHostRoutedGuidanceEffect(effect)
    if (hostEffect) return this.hostIdentity.isQueuedEffectStillValid(sessionKey, hostEffect)
    return true
  }

  /** Commit one immutable delivery effect strictly after emission is confirmed. */
  commitDeliveryEffect(
    sessionKey: string,
    effect: Readonly<Record<string, unknown>> | undefined,
    commitTurn?: number,
  ): void {
    if (!effect) return
    const contribEffect = parseContributionDeliveryEffect(effect)
    if (contribEffect) {
      this.contributions.commitDeliveryEffect(sessionKey, contribEffect, commitTurn ?? contribEffect.turn)
    }
  }

  /** Commit all immutable delivery effects for a batch of delivered instructions. */
  commitDeliveryEffects(
    sessionKey: string,
    effects: readonly (Readonly<Record<string, unknown>> | undefined)[],
    commitTurn?: number,
  ): void {
    for (const effect of effects) this.commitDeliveryEffect(sessionKey, effect, commitTurn)
  }

  /** Forget transient per-session companion and contribution trackers when a session is deleted. */
  deleteSession(sessionKey: string): void {
    this.hostIdentity.deleteSession(sessionKey)
    this.contributions.deleteSession(sessionKey)
  }
}
