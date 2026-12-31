/**
 * Delivery execution phase of `ServiceSessions.evaluate`: dispatches either two-phase handoff
 * planning (`commitMode: "handoff"`) or backwards-compatible legacy evaluation (`unconfirmed-legacy`).
 */

import type { RizzplayContribution } from "@cmoniq/cmoniq-rizzler"
import type { CompanionSessionCoordinator } from "../companions/companion-session-coordinator.js"
import type { RizzstructionsEngine } from "../core/engine.js"
import type { FocusState } from "../core/focus.js"
import { wrongHintsOf } from "../targets/match-hints.js"
import type { SessionScopeIds } from "../targets/session-scopes.js"
import type { TargetIdentificationResult, TargetRegistry } from "../targets/types.js"
import { sortDeliveries } from "./delivery.js"
import type { EventOutcomes } from "./event-outcome.js"
import type { HandoffCommitDeps } from "./handoff-commit.js"
import type { HistoryStore } from "./history-store.js"
import { writeHistory } from "./history-writer.js"
import { undeliveredInstructions } from "./missing.js"
import type { ServiceDelivery, ServiceEventAnswer, ServiceEventRequest, ServiceMissing, ServiceWithdrawal } from "./protocol.js"
import { planRegistryDeliveries, registryDeliveries } from "./registry-deliveries.js"
import type { SessionHandoffManager } from "./session-handoff.js"
import type { SessionMemory } from "./session-memory.js"
import { stepOf } from "./session-step.js"

/** Inputs to `executeSessionDelivery` after scope, state, and turn counters have been synced. */
export interface SessionDeliveryContext {
  readonly key: string
  readonly engine: RizzstructionsEngine
  readonly request: ServiceEventRequest
  readonly observeOnly: boolean
  readonly deleted: boolean
  readonly registry: TargetRegistry | undefined
  readonly payload: Record<string, unknown>
  readonly activeScopes: SessionScopeIds
  readonly missing: ServiceMissing[]
  readonly reported: Set<string>
  readonly identified: TargetIdentificationResult | undefined
  readonly focus: FocusState | undefined
  readonly pathMatched: boolean
  readonly outcomes: EventOutcomes
  readonly notifications: Map<string, ServiceDelivery[]>
  readonly memory: SessionMemory
  readonly companions: CompanionSessionCoordinator
  readonly compiledContributions?: ReadonlyMap<string, RizzplayContribution>
  readonly env?: NodeJS.ProcessEnv
  readonly handoffs: SessionHandoffManager
  readonly handoffDeps: HandoffCommitDeps
  readonly history?: HistoryStore
  readonly onDeletedSession: () => void
}

/** Run either handoff-mode planning or legacy-unconfirmed synchronous evaluation for one event. */
export async function executeSessionDelivery(ctx: SessionDeliveryContext): Promise<ServiceEventAnswer> {
  const {
    key,
    engine,
    request,
    observeOnly,
    deleted,
    registry,
    payload,
    activeScopes,
    missing,
    reported,
    identified,
    focus,
    pathMatched,
    outcomes,
  } = ctx

  if (request.commitMode === "handoff") {
    const planned = await planRegistryDeliveries(engine, key, request, payload)
    if (observeOnly) {
      if (request.moments.includes("compaction")) ctx.handoffs.noteObserveOnlyCompaction(key)
      ctx.memory.keep(engine, key)
      outcomes.end({
        fallbackStep: stepOf(engine, key),
        groups: planned.groups.map((group) => ({ ...group, deliveries: [] })),
        extra: [],
        identified,
        focus,
        pathMatched,
        evidence: "confirmed",
      })
      return { ok: true, deliveries: [], missing: [], withdrawals: [] }
    }
    missing.push(...undeliveredInstructions(planned.traces, [], wrongHintsOf(registry), new Set(reported)))
    const queued = deleted ? [] : (ctx.notifications.get(key) ?? [])
    ctx.notifications.set(key, [])
    const prepared = await ctx.handoffs.prepareEvent({
      key,
      engine,
      request,
      planned,
      notifications: queued,
      missing,
      activeScopes,
      deleted,
      observeOnly: false,
      companions: ctx.companions,
      ...(ctx.compiledContributions ? { compiledContributions: ctx.compiledContributions } : {}),
      ...(ctx.env ? { env: ctx.env } : {}),
      memory: ctx.memory,
      deps: ctx.handoffDeps,
      outcomeContext: {
        outcomes,
        fallbackStep: stepOf(engine, key),
        identified,
        focus,
        pathMatched,
      },
    })
    return {
      ok: true,
      deliveries: prepared.deliveries,
      missing: prepared.missing,
      withdrawals: prepared.withdrawals,
      handoff: prepared.handoff,
    }
  }

  const due = await registryDeliveries(engine, key, request, payload)
  if (observeOnly) {
    if (request.moments.includes("compaction")) ctx.handoffs.noteObserveOnlyCompaction(key)
    ctx.memory.keep(engine, key)
    outcomes.end({
      fallbackStep: stepOf(engine, key),
      groups: due.groups.map((group) => ({ ...group, deliveries: [] })),
      extra: [],
      identified,
      focus,
      pathMatched,
      evidence: "unconfirmed-legacy",
    })
    return { ok: true, deliveries: [], missing: [], withdrawals: [] }
  }

  const withdrawals: ServiceWithdrawal[] = [...due.withdrawals]
  const deliveries: ServiceDelivery[] = [...due.deliveries]
  ctx.companions.commitDeliveryEffects(key, due.deliveryEffects, engine.turnOf(key))
  missing.push(...undeliveredInstructions(due.traces, [], wrongHintsOf(registry), reported))

  const queued = deleted ? [] : (ctx.notifications.get(key) ?? [])
  ctx.notifications.set(key, [])
  deliveries.push(...queued)

  if (ctx.history) {
    const recordedFailures = ctx.memory.recordedFailures.get(key) ?? new Set<string>()
    ctx.memory.recordedFailures.set(key, recordedFailures)
    // Legacy callers without `commitMode: "handoff"` establish selection only, so keep the legacy
    // record shape untouched (readers classify records without `evidence` as `"selection-only"`).
    writeHistory({
      request,
      scopes: activeScopes,
      groups: due.groups,
      skillDeliveries: queued,
      skillFailures: [],
      recordedFailures,
      history: ctx.history,
    })
  }

  outcomes.end({
    fallbackStep: stepOf(engine, key),
    groups: due.groups,
    extra: queued,
    identified,
    focus,
    pathMatched,
    evidence: "unconfirmed-legacy",
  })
  if (deleted) ctx.onDeletedSession()
  else ctx.memory.keep(engine, key)
  return { ok: true, deliveries: sortDeliveries(deliveries), missing, withdrawals }
}
