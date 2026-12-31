import { contextSectionText } from "../core/context-sections.js"
import { digestText } from "../core/known-text.js"
import {
  commitPlannedDelivery,
  commitPlannedWithdrawal,
  type PlannedDelivery,
  type PlannedWithdrawal,
} from "../core/session-ledger.js"
import { SessionQueue } from "../core/session-queue.js"
import { terraformSection } from "../core/terraform.js"
import type { RizzstructionsEngine } from "../core/engine.js"
import type { ConditionalInstruction, DeliveredInstruction, TraceEntry } from "../core/types.js"
import type { InjectionActivePrompt, InjectionFailure, InjectionTransition } from "./history-protocol.js"
import {
  activeIdsOf,
  activePromptsFromIds,
  failuresOf,
  transitionsOf,
  withdrawalReasonsOf,
} from "./history-record.js"
import { MOMENT_EVENTS } from "./moments.js"
import type { ServiceDelivery, ServiceEventRequest, ServiceMoment, ServiceWithdrawal } from "./protocol.js"
import { stepOf } from "./session-step.js"

/** Per-engine session queues keeping multi-moment evaluations atomic per session without blocking other sessions. */
const ENGINE_QUEUES = new WeakMap<RizzstructionsEngine, SessionQueue>()

function queueOf(engine: RizzstructionsEngine): SessionQueue {
  let queue = ENGINE_QUEUES.get(engine)
  if (!queue) {
    queue = new SessionQueue()
    ENGINE_QUEUES.set(engine, queue)
  }
  return queue
}

/**
 * The origin of the section of a prompt.
 *
 * A later section takes the place of an earlier one with the same origin. A nudge form is no
 * replacement for the full form that the context holds, so it names itself.
 */
function originOf({ ruleId, form }: Pick<DeliveredInstruction, "ruleId" | "form">): string {
  return form === "nudge" ? `${ruleId}:nudge` : ruleId
}

/** One planned delivery paired with its wire `ServiceDelivery`, moment, digest, and original reason. */
export interface PlannedServiceDelivery {
  readonly planned: PlannedDelivery
  readonly delivery: ServiceDelivery
  readonly moment: ServiceMoment
  readonly momentIndex: number
  readonly fullTextDigest: string
  readonly reason: string
}

/** One planned withdrawal paired with its wire `ServiceDelivery` and `ServiceWithdrawal`. */
export interface PlannedServiceWithdrawal {
  readonly planned: PlannedWithdrawal
  readonly delivery: ServiceDelivery
  readonly withdrawal: ServiceWithdrawal
  readonly moment: ServiceMoment
  readonly momentIndex: number
}

/** What one moment of a session produced, captured when that moment occurred. */
export interface RegistryDeliveryGroup {
  /** The moment that was evaluated. */
  readonly moment: ServiceMoment
  /** The step counter of the session immediately after this moment occurred. */
  readonly step: number
  /** The instructions the moment delivered. */
  readonly deliveries: ServiceDelivery[]
  /** The prompts that left the session in the moment. */
  readonly withdrawals: ServiceWithdrawal[]
  /** The prompts that were active before the moment. */
  readonly before: ReadonlySet<string>
  /** The prompts that were active after the moment. */
  readonly after: ReadonlySet<string>
  /** Snapshot of the active prompts immediately after this moment occurred. */
  readonly activePrompts: readonly InjectionActivePrompt[]
  /** Transitions that occurred during this moment, captured before later moments run. */
  readonly transitions: readonly InjectionTransition[]
  /** Evaluation-local trace entries emitted during this moment (independent of the bounded ring). */
  readonly traces: readonly TraceEntry[]
  /** The reason each delivered instruction spoke. */
  readonly reasons: ReadonlyMap<string, string>
  /** The reason each withdrawn prompt left the session. */
  readonly withdrawalReasons: ReadonlyMap<string, string>
  /** The prompts that failed or were refused in the moment. */
  readonly failures: readonly InjectionFailure[]
}

/** Complete uncommitted two-phase plan returned by `planRegistryDeliveries`. */
export interface PlannedRegistryDeliveries {
  readonly deliveries: ServiceDelivery[]
  readonly withdrawals: ServiceWithdrawal[]
  readonly plannedDeliveries: readonly PlannedServiceDelivery[]
  readonly plannedWithdrawals: readonly PlannedServiceWithdrawal[]
  readonly groups: RegistryDeliveryGroup[]
  readonly traces: TraceEntry[]
}

function formatPlannedDelivery(
  instruction: DeliveredInstruction,
  rule: ConditionalInstruction | undefined,
): ServiceDelivery {
  const isRegistrySkill = instruction.owner === "skills" && instruction.ruleId.startsWith("skill:")
  const skillName = isRegistrySkill ? instruction.ruleId.slice("skill:".length) : undefined
  const isCompact = instruction.compact === true && instruction.form !== "withdrawal"
  const source = instruction.source ?? rule?.source
  if (isRegistrySkill) {
    return {
      id: `skill:${skillName}:full`,
      owner: "skills",
      label: `${skillName} (full skill)`,
      form: "full",
      text: contextSectionText(instruction.ruleId, `SKILL: ${skillName} (full)`, instruction.text),
      ...(instruction.brief ? { brief: instruction.brief } : {}),
      ...(source ? { source } : {}),
      ...(rule?.priority ? { priority: rule.priority } : {}),
      ...(rule?.scope ? { scope: rule.scope } : {}),
    }
  }
  return {
    id: instruction.ruleId,
    owner: instruction.owner,
    label: instruction.label,
    form: isCompact ? "nudge" : instruction.form,
    text: isCompact
      ? instruction.text
      : contextSectionText(originOf(instruction), instruction.label.toUpperCase(), instruction.text),
    ...(instruction.brief ? { brief: instruction.brief } : {}),
    ...(source ? { source } : {}),
    ...(rule?.priority ? { priority: rule.priority } : {}),
    ...(rule?.scope ? { scope: rule.scope } : {}),
  }
}

function formatPlannedWithdrawal(
  instruction: DeliveredInstruction,
): { readonly delivery: ServiceDelivery; readonly withdrawal: ServiceWithdrawal } {
  const isRegistrySkill = instruction.owner === "skills" && instruction.ruleId.startsWith("skill:")
  const skillName = isRegistrySkill ? instruction.ruleId.slice("skill:".length) : undefined
  const delivery: ServiceDelivery = isRegistrySkill
    ? {
        id: `skill:${skillName}:terraform`,
        owner: "skills",
        label: `${skillName} (terraform)`,
        form: "withdrawal",
        text: terraformSection(instruction.ruleId, `SKILL: ${skillName} (terraform)`, skillName!),
      }
    : {
        id: instruction.ruleId,
        owner: instruction.owner,
        label: instruction.label,
        form: "withdrawal",
        text: terraformSection(instruction.ruleId, instruction.label.toUpperCase(), instruction.label),
      }
  const withdrawal: ServiceWithdrawal = {
    id: skillName ?? instruction.ruleId,
    owner: instruction.owner,
    text: instruction.text,
    reason: "not-belonging",
  }
  return { delivery, withdrawal }
}

/**
 * Plan due registry deliveries and withdrawals for every moment in `request` without committing
 * delivery knowledge (`knownText`, `fires`, `lastTurnFired`) or clearing withdrawn knowledge.
 */
export async function planRegistryDeliveries(
  engine: RizzstructionsEngine,
  key: string,
  request: ServiceEventRequest,
  payload: Record<string, unknown>,
): Promise<PlannedRegistryDeliveries> {
  return queueOf(engine).run(key, async () => {
    const deliveries: ServiceDelivery[] = []
    const withdrawals: ServiceWithdrawal[] = []
    const plannedDeliveries: PlannedServiceDelivery[] = []
    const plannedWithdrawals: PlannedServiceWithdrawal[] = []
    const groups: RegistryDeliveryGroup[] = []
    const traces: TraceEntry[] = []
    const plannedFullByRule = new Map<string, string>()

    for (const moment of request.moments) {
      const mapping = MOMENT_EVENTS[moment]
      if (!mapping) continue

      const fresh: TraceEntry[] = []
      const groupDeliveries: ServiceDelivery[] = []
      const groupWithdrawals: ServiceWithdrawal[] = []
      const groupReasons = new Map<string, string>()
      let before: ReadonlySet<string> | undefined
      let after: ReadonlySet<string> = activeIdsOf(engine, key)
      let step = stepOf(engine, key)
      const rulesById = new Map(engine.listRules().map((entry) => [entry.id, entry]))

      const momentIndex = groups.length
      for (const event of mapping.canonical) {
        const { plan } = await engine.planEvent(
          key,
          event,
          payload,
          request.observeOnly ? { observeOnly: true } : undefined,
        )
        before ??= plan.beforeActiveIds
        after = plan.afterActiveIds
        step = plan.step
        fresh.push(...plan.traces)
        traces.push(...plan.traces)

        for (const planned of plan.withdrawals) {
          const formatted = formatPlannedWithdrawal(planned.record)
          plannedWithdrawals.push({ planned, ...formatted, moment, momentIndex })
          groupDeliveries.push(formatted.delivery)
          deliveries.push(formatted.delivery)
          groupWithdrawals.push(formatted.withdrawal)
          withdrawals.push(formatted.withdrawal)
        }

        for (const planned of plan.deliveries) {
          const fullTextDigest = digestText(planned.fullText)
          if (planned.record.form === "full" && plannedFullByRule.get(planned.instruction.id) === fullTextDigest) {
            continue
          }
          if (planned.record.form === "full" && planned.recordsKnowledge) {
            plannedFullByRule.set(planned.instruction.id, fullTextDigest)
          }
          const rule = rulesById.get(planned.instruction.id)
          const delivery = formatPlannedDelivery(planned.record, rule)
          const reason = planned.record.reason ?? "activation"
          plannedDeliveries.push({
            planned,
            delivery,
            moment,
            momentIndex,
            fullTextDigest,
            reason,
          })
          groupDeliveries.push(delivery)
          deliveries.push(delivery)
          groupReasons.set(delivery.id, reason)
        }
      }

      const resolvedBefore = before ?? after
      const withdrawalReasons = withdrawalReasonsOf(fresh)
      groups.push({
        moment,
        step,
        deliveries: groupDeliveries,
        withdrawals: groupWithdrawals,
        before: resolvedBefore,
        after,
        activePrompts: activePromptsFromIds(engine, after),
        transitions: transitionsOf(engine, resolvedBefore, after, moment, withdrawalReasons),
        traces: fresh,
        reasons: groupReasons,
        withdrawalReasons,
        failures: failuresOf(fresh),
      })
    }

    return { deliveries, withdrawals, plannedDeliveries, plannedWithdrawals, groups, traces }
  })
}

/**
 * Legacy synchronous evaluation for callers that omit `commitMode: "handoff"`.
 *
 * Plans via `planRegistryDeliveries` and commits immediately with `emissionStatus: "unconfirmed-legacy"`
 * so legacy callers keep working while honestly distinguishing unconfirmed legacy state from
 * handoff-confirmed emission (`t-d4924c`).
 */
export async function registryDeliveries(
  engine: RizzstructionsEngine,
  key: string,
  request: ServiceEventRequest,
  payload: Record<string, unknown>,
): Promise<{
  readonly deliveries: ServiceDelivery[]
  readonly withdrawals: ServiceWithdrawal[]
  readonly groups: RegistryDeliveryGroup[]
  readonly traces: TraceEntry[]
  readonly deliveryEffects: readonly (Readonly<Record<string, unknown>> | undefined)[]
}> {
  const planned = await planRegistryDeliveries(engine, key, request, payload)
  const rt = engine.sessionRuntime(key)
  engine.recordTraces(planned.traces)
  for (const item of planned.plannedWithdrawals) {
    commitPlannedWithdrawal(rt, item.planned)
  }
  const firedTraces: TraceEntry[] = []
  for (const item of planned.plannedDeliveries) {
    commitPlannedDelivery(rt, item.planned, { emissionStatus: "unconfirmed-legacy" })
    firedTraces.push({
      at: item.planned.record.at,
      sessionID: item.planned.record.sessionID,
      ruleId: item.planned.instruction.id,
      owner: item.planned.instruction.owner,
      event: item.planned.record.event,
      action: "fired",
      detail: `${item.planned.record.form}:${item.reason}`,
    })
    engine.emitDelivered(item.planned.record)
  }
  if (firedTraces.length > 0) engine.recordTraces(firedTraces)
  return {
    deliveries: planned.deliveries,
    withdrawals: planned.withdrawals,
    groups: planned.groups,
    traces: [...planned.traces, ...firedTraces],
    deliveryEffects: planned.plannedDeliveries.map((item) => item.planned.record.deliveryEffect),
  }
}
