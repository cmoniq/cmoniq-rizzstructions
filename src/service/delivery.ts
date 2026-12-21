import type { PromptPriority } from "../core/prompt.js"
import type { ServiceDelivery, ServiceEventRequest } from "./protocol.js"

/**
 * The deliveries of the service: the facts of the moment and the order of the deliveries.
 *
 * The service speaks for every program, so the shape of what it says has to be the same
 * wherever it is read: the payload the conditions of a rule look at, and the order in which
 * the instructions reach the model.
 */

/**
 * The facts of the moment, as the conditions of the rules read them.
 *
 * The rules ask for the tool that ran, the path it touched and the text the user said: the
 * payload of the engine carries them, so that a rule that waits for an edit speaks in the
 * service as it spoke in the host that evaluated it on its own.
 */
export function instructionPayload(facts: ServiceEventRequest["overrides"]): Record<string, unknown> {
  const input: Record<string, unknown> = {}
  if (facts?.path) {
    input.filePath = facts.path
    input.path = facts.path
  }
  if (facts?.command) input.command = facts.command
  return {
    ...(facts?.tool ? { tool: facts.tool } : {}),
    ...(facts?.path ? { path: facts.path } : {}),
    ...(facts?.command ? { command: facts.command } : {}),
    ...(facts?.output !== undefined ? { output: facts.output } : {}),
    ...(facts?.prompt ? { text: facts.prompt } : {}),
    ...(Object.keys(input).length ? { input } : {}),
  }
}

/** The order of the priorities: the strongest prompt speaks first. */
const PRIORITY_ORDER: Record<PromptPriority, number> = { critical: 0, high: 1, normal: 2, low: 3 }

/** The order of the forms: the strongest form of a prompt speaks first. */
const FORM_ORDER: Record<string, number> = { full: 0, brief: 1, nudge: 2, withdrawal: 3 }

/** At equal priority put current obligations before handbook rules, skills and general reminders. */
function deliveryOrder(item: ServiceDelivery): number {
  const group = item.id.startsWith("rule:") ? 1
    : item.id.startsWith("skill:") || item.id.includes(":skill:") ? 2
    : item.id.startsWith("reminder:") ? 3 : 0
  return PRIORITY_ORDER[item.priority ?? "normal"] * 100 + group * 10 + (FORM_ORDER[item.form ?? "nudge"] ?? 9)
}

/** Stable sorting before deduplication retains the highest-ranked delivery for each id. */
export function sortDeliveries(deliveries: readonly ServiceDelivery[]): ServiceDelivery[] {
  const ordered = [...deliveries].sort((a, b) => deliveryOrder(a) - deliveryOrder(b))
  const byId = new Map<string, ServiceDelivery>()
  for (const delivery of ordered) {
    if (!byId.has(delivery.id)) byId.set(delivery.id, delivery)
  }
  return [...byId.values()]
}
