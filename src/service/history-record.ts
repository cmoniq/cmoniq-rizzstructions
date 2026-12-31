import type { RizzstructionsEngine } from "../core/engine.js"
import { estimateTokens, type PromptUntil } from "../core/prompt.js"
import type { SessionScopeIds } from "../targets/session-scopes.js"
import {
  type InjectionActivePrompt,
  type InjectionDelivery,
  type InjectionFailure,
  type InjectionForm,
  type InjectionReason,
  type InjectionScopes,
  type InjectionSelectionSummary,
  type InjectionTransition,
  type InjectionTransitionReason,
} from "./history-protocol.js"
import type { ServiceDelivery, ServiceMoment } from "./protocol.js"

/**
 * The record of a step, read out of the state of the engine.
 *
 * The engine knows which prompts are active, which of them came and went, and which form of
 * which prompt was delivered. The record turns that state into the neutral shape that every
 * interface reads, so that no interface has to know how the engine works.
 */

/** The reasons a delivery can have, as the engine names them. */
const REASONS: readonly InjectionReason[] = ["activation", "trigger", "compaction"]

/** The ids of the prompts that are active in a session. */
export function activeIdsOf(engine: RizzstructionsEngine, key: string): Set<string> {
  const snapshot = engine.exportSessions().find((entry) => entry.sessionID === key)
  const ids = new Set<string>()
  for (const [id, ledger] of snapshot?.rules ?? []) {
    if (ledger.active) ids.add(id)
  }
  return ids
}

/** Build active prompt records from a captured set of active rule ids. */
export function activePromptsFromIds(
  engine: RizzstructionsEngine,
  activeIds: ReadonlySet<string>,
): InjectionActivePrompt[] {
  const rulesById = new Map(engine.listRules().map((entry) => [entry.id, entry]))
  const prompts: InjectionActivePrompt[] = []
  for (const id of activeIds) {
    const rule = rulesById.get(id)
    prompts.push({
      id,
      ...(rule?.scope ? { scope: rule.scope } : {}),
      priority: rule?.priority ?? "normal",
      windowState: rule?.trigger ? "triggered" : "scope",
    })
  }
  return prompts
}

/** The prompts that are active in a session. */
export function activePromptsOf(engine: RizzstructionsEngine, key: string): InjectionActivePrompt[] {
  return activePromptsFromIds(engine, activeIdsOf(engine, key))
}

/**
 * The prompts that came into the session or left it in a step.
 *
 * A prompt that came in belongs to its scope, unless it waits for a trigger — then the
 * trigger is the reason. A prompt that left records the engine's withdrawal reason when the
 * trace names one (`when-false`, `focus` or `compaction`), or its window end (`step-end`, `turn-end`, `until`);
 * a session that was deleted takes every prompt with it.
 */
export function transitionsOf(
  engine: RizzstructionsEngine,
  before: ReadonlySet<string>,
  after: ReadonlySet<string>,
  moment: ServiceMoment,
  withdrawalReasons?: ReadonlyMap<string, string>,
): InjectionTransition[] {
  const rulesById = new Map(engine.listRules().map((entry) => [entry.id, entry]))
  const transitions: InjectionTransition[] = []
  for (const id of after) {
    if (before.has(id)) continue
    const rule = rulesById.get(id)
    transitions.push({
      id,
      kind: "activated",
      reason: rule?.trigger ? "trigger" : "scope",
      ...(rule?.trigger?.followUpAction ? { followUpAction: rule.trigger.followUpAction } : {}),
    })
  }
  const left = moment === "session-deleted" ? before : [...before].filter((id) => !after.has(id))
  for (const id of left) {
    const rule = rulesById.get(id)
    const reason = deactivationReasonOf(moment, rule?.until, withdrawalReasons?.get(id))
    transitions.push({ id, kind: "deactivated", reason })
  }
  return transitions
}

/** Per-delivery handoff metadata attached when recording actual emitted deliveries. */
export interface DeliveryRecordMeta {
  readonly emittedAt?: number
  readonly boundary?: string
  readonly downgradedFromFull?: boolean
}

/** The instructions that were delivered, with the reason each of them spoke. */
export function deliveriesOf(
  deliveries: readonly ServiceDelivery[],
  reasons: ReadonlyMap<string, string>,
  metaByDelivery?: ReadonlyMap<ServiceDelivery, DeliveryRecordMeta>,
): InjectionDelivery[] {
  return deliveries.map((delivery) => {
    const form = formOf(delivery)
    const reason = form === "notice" ? "withdrawal" : reasonOf(reasons.get(delivery.id))
    const meta = metaByDelivery?.get(delivery)
    return {
      id: delivery.id,
      ...(delivery.scope ? { scope: delivery.scope } : {}),
      form,
      reason,
      tokens: estimateTokens(delivery.text),
      bytes: Buffer.byteLength(delivery.text, "utf8"),
      ...(meta?.emittedAt !== undefined ? { emittedAt: meta.emittedAt } : {}),
      ...(meta?.boundary ? { boundary: meta.boundary } : {}),
      ...(meta?.downgradedFromFull === true ? { downgradedFromFull: true } : {}),
      text: delivery.text,
    }
  })
}

/** Build a compact selected-vs-emitted summary for one step from exact byte and disposition counts. */
export function selectionSummaryOf(input: {
  readonly selectedBytes: number
  readonly selectedCount: number
  readonly emittedDeliveries: readonly ServiceDelivery[]
  readonly emittedMessageBytes?: number
  readonly deferredCount: number
  readonly refusedCount: number
  readonly downgradedCount: number
}): InjectionSelectionSummary {
  const emittedBytes = input.emittedDeliveries.reduce((sum, delivery) => sum + Buffer.byteLength(delivery.text, "utf8"), 0)
  return {
    selectedBytes: input.selectedBytes,
    emittedBytes,
    ...(input.emittedMessageBytes !== undefined ? { emittedMessageBytes: input.emittedMessageBytes } : {}),
    selectedCount: input.selectedCount,
    emittedCount: input.emittedDeliveries.length,
    deferredCount: input.deferredCount,
    refusedCount: input.refusedCount,
    downgradedCount: input.downgradedCount,
  }
}

/** The scopes of a session: the project handbook, the usage manuals and the craft domains. */
export function scopesOf(scopes: SessionScopeIds): InjectionScopes {
  return { projectHandbooks: scopes.handbooks, usageManuals: scopes.useTargets, craftDomains: scopes.domains }
}

/** The reasons the engine gave for the deliveries of a step. */
export function reasonsOf(trace: readonly { readonly action: string; readonly ruleId: string; readonly detail?: string }[]): Map<string, string> {
  const reasons = new Map<string, string>()
  for (const entry of trace) {
    if (entry.action !== "fired" || !entry.detail) continue
    const reason = entry.detail.split(":")[1]
    if (reason) reasons.set(entry.ruleId, reason)
  }
  return reasons
}

/** The reasons the engine gave for the withdrawals of a step. */
export function withdrawalReasonsOf(
  trace: readonly { readonly action: string; readonly ruleId: string; readonly reason?: string }[],
): Map<string, string> {
  const reasons = new Map<string, string>()
  for (const entry of trace) {
    if (entry.action !== "withdrawn" || !entry.reason) continue
    reasons.set(entry.ruleId, entry.reason)
  }
  return reasons
}

/** Why a prompt left the session in a step, using the engine withdrawal trace when available. */
function deactivationReasonOf(
  moment: ServiceMoment,
  until: PromptUntil | undefined,
  withdrawalReason: string | undefined,
): InjectionTransitionReason {
  if (moment === "session-deleted") return "session-deleted"
  if (withdrawalReason?.startsWith("when=false")) return "when-false"
  if (withdrawalReason?.startsWith("focus")) return "focus"
  if (withdrawalReason === "compaction") return "compaction"
  if (until === "step-end") return "step-end"
  if (until === "turn-end") return "turn-end"
  return "until"
}

/** The key that identifies one failure of one prompt inside a session. */
export function failureKey(id: string, reason: string): string {
  return JSON.stringify([id, reason])
}

/** The prompt failures recorded in the engine trace of a step, deduplicated in order. */
export function failuresOf(
  trace: readonly { readonly action: string; readonly ruleId: string; readonly reason?: string }[],
): InjectionFailure[] {
  const failures: InjectionFailure[] = []
  const seen = new Set<string>()
  for (const entry of trace) {
    if (entry.action !== "error") continue
    const reason = entry.reason ?? ""
    const key = failureKey(entry.ruleId, reason)
    if (seen.has(key)) continue
    seen.add(key)
    failures.push({ id: entry.ruleId, reason })
  }
  return failures
}

/** The form of a delivery, as the history tells it. */
function formOf(delivery: ServiceDelivery): InjectionForm {
  if (delivery.form === "withdrawal") return "notice"
  return delivery.form ?? "full"
}

/** The reason of a delivery, when the engine named one. */
function reasonOf(reason: string | undefined): InjectionReason {
  return REASONS.find((entry) => entry === reason) ?? "activation"
}
