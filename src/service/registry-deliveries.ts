import { contextSectionText } from "../core/context-sections.js"
import { terraformSection } from "../core/terraform.js"
import type { RizzstructionsEngine } from "../core/engine.js"
import type { DeliveredInstruction, DeliverySink, TraceEntry } from "../core/types.js"
import type { InjectionFailure } from "./history-protocol.js"
import { activeIdsOf, failuresOf, reasonsOf, withdrawalReasonsOf } from "./history-record.js"
import { MOMENT_EVENTS } from "./moments.js"
import type { ServiceDelivery, ServiceEventRequest, ServiceMoment, ServiceWithdrawal } from "./protocol.js"

/**
 * The sink of the engine: one way out, the transcript of the session.
 *
 * The service does not know how a program carries a prompt out; it hands the text over, and the
 * adapter of the program writes it where the program reads it.
 */
const TRANSCRIPT_SINK: DeliverySink = { pushTranscript: () => {} }

/**
 * The origin of the section of a prompt.
 *
 * A later section takes the place of an earlier one with the same origin. A nudge form is no
 * replacement for the full form that the context holds, so it names itself.
 */
function originOf({ ruleId, form }: Pick<DeliveredInstruction, "ruleId" | "form">): string {
  return form === "nudge" ? `${ruleId}:nudge` : ruleId
}

/** What one moment of a session produced. */
export interface RegistryDeliveryGroup {
  /** The moment that was evaluated. */
  readonly moment: ServiceMoment
  /** The instructions the moment delivered. */
  readonly deliveries: ServiceDelivery[]
  /** The prompts that left the session in the moment. */
  readonly withdrawals: ServiceWithdrawal[]
  /** The prompts that were active before the moment. */
  readonly before: ReadonlySet<string>
  /** The prompts that were active after the moment. */
  readonly after: ReadonlySet<string>
  /** The reason each delivered instruction spoke. */
  readonly reasons: ReadonlyMap<string, string>
  /** The reason each withdrawn prompt left the session. */
  readonly withdrawalReasons: ReadonlyMap<string, string>
  /** The prompts that failed or were refused in the moment. */
  readonly failures: readonly InjectionFailure[]
}

/**
 * The instructions of the registry that are due for the moments of a session.
 *
 * The engine speaks for the session: the service that identified the session on its own
 * published its scope before, so that the rules of the project handbook and of the craft
 * domains travel with the transcript as well.
 *
 * The moments are kept apart, because the record of the history tells one step at a time: a
 * view that watches a session sees which moment spoke, not only that something did.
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
}> {
  const deliveries: ServiceDelivery[] = []
  const withdrawals: ServiceWithdrawal[] = []
  const groups: RegistryDeliveryGroup[] = []
  for (const moment of request.moments) {
    const mapping = MOMENT_EVENTS[moment]
    if (!mapping) continue
    const before = activeIdsOf(engine, key)
    const fresh: TraceEntry[] = []
    const unsubscribe = engine.onTrace((entry) => {
      if (entry.sessionID === key) fresh.push(entry)
    })
    const groupDeliveries: ServiceDelivery[] = []
    const groupWithdrawals: ServiceWithdrawal[] = []
    try {
      for (const event of mapping.canonical) {
        const delivered = await engine.evaluate(
          key,
          event,
          payload,
          TRANSCRIPT_SINK,
          request.observeOnly ? { observeOnly: true } : undefined,
        )
        for (const instruction of delivered) {
          // The engine does not carry the priority of a rule in its answer: the rules of the
          // session do.
          const rule = engine.listRules().find((entry) => entry.id === instruction.ruleId)
          const isCompact = instruction.compact === true && instruction.form !== "withdrawal"
          const delivery: ServiceDelivery = {
            id: instruction.ruleId,
            owner: instruction.owner,
            label: instruction.label,
            form: isCompact ? "nudge" : instruction.form,
            text:
              instruction.form === "withdrawal"
                ? terraformSection(instruction.ruleId, instruction.label.toUpperCase(), instruction.label)
                : isCompact
                  ? instruction.text
                  : contextSectionText(originOf(instruction), instruction.label.toUpperCase(), instruction.text),
            ...(instruction.brief ? { brief: instruction.brief } : {}),
            ...(rule?.source ? { source: rule.source } : {}),
            ...(rule?.priority ? { priority: rule.priority } : {}),
            ...(rule?.scope ? { scope: rule.scope } : {}),
          }
          groupDeliveries.push(delivery)
          deliveries.push(delivery)
          if (instruction.form === "withdrawal") {
            // The prompt left the session: its terraform travels with the transcript, the report
            // tells the developer that the prompt cannot be taken out of it again.
            const withdrawal: ServiceWithdrawal = { id: instruction.ruleId, owner: instruction.owner, text: instruction.text, reason: "not-belonging" }
            groupWithdrawals.push(withdrawal)
            withdrawals.push(withdrawal)
          }
        }
      }
    } finally {
      unsubscribe()
    }
    groups.push({
      moment,
      deliveries: groupDeliveries,
      withdrawals: groupWithdrawals,
      before,
      after: activeIdsOf(engine, key),
      reasons: reasonsOf(fresh),
      withdrawalReasons: withdrawalReasonsOf(fresh),
      failures: failuresOf(fresh),
    })
  }
  return { deliveries, withdrawals, groups }
}
