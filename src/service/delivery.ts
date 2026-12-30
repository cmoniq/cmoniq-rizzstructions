import { findProjectRoot } from "../core/find-project-root.js"
import { priorityRank } from "../core/prompt.js"
import type { ServiceDelivery, ServiceEventRequest, StatePublication } from "./protocol.js"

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
export function instructionPayload(
  facts: ServiceEventRequest["overrides"],
  changedPaths: readonly string[] = [],
  addedLines: readonly string[] = [],
): Record<string, unknown> {
  const input: Record<string, unknown> = {}
  if (facts?.path) {
    input.filePath = facts.path
    input.path = facts.path
  }
  if (facts?.command) input.command = facts.command
  const projectDir = findProjectRoot(facts?.cwd, facts?.path)
  return {
    ...(facts?.tool ? { tool: facts.tool } : {}),
    ...(facts?.path ? { path: facts.path } : {}),
    ...(changedPaths.length > 0 ? { changedPaths } : {}),
    ...(addedLines.length > 0 ? { addedLines } : {}),
    ...(facts?.command ? { command: facts.command } : {}),
    ...(projectDir ? { projectDir } : {}),
    ...(facts?.output !== undefined ? { output: facts.output } : {}),
    ...(facts?.prompt ? { text: facts.prompt } : {}),
    ...(Object.keys(input).length ? { input } : {}),
  }
}

/** The instruction that a program asked the service to make to its session. */
export function notifiedDelivery(notify: NonNullable<StatePublication["notify"]>): ServiceDelivery {
  return {
    id: notify.id,
    owner: notify.owner,
    label: notify.label,
    ...(notify.form ? { form: notify.form } : {}),
    text: notify.text,
    ...(notify.metadata ? { metadata: notify.metadata } : {}),
  }
}

/** The order of the forms: the strongest form of a prompt speaks first. */
const FORM_ORDER: Record<string, number> = { full: 0, brief: 1, nudge: 2, withdrawal: 3 }

/** At equal priority put current obligations before handbook rules, skills and general reminders. */
function deliveryOrder(item: ServiceDelivery): number {
  const group = item.id.startsWith("rule:") ? 1
    : item.id.startsWith("skill:") || item.id.includes(":skill:") ? 2
    : item.id.startsWith("reminder:") ? 3 : 0
  return priorityRank(item.priority ?? "normal") * 100 + group * 10 + (FORM_ORDER[item.form ?? "nudge"] ?? 9)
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
