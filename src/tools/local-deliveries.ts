import { evaluateCliInstructions, type CliInstructionMatch } from "../conditional-instructions/cli-instruction.js"
import { contextSectionText } from "../core/context-sections.js"
import { priorityRank } from "../core/prompt.js"
import { MOMENT_EVENTS } from "../service/moments.js"
import type { ServiceDelivery, ServiceMoment } from "../service/protocol.js"

/** The conditional instructions of several moments, sorted by priority and free of duplicates. */
function evaluateMoments(
  moments: readonly ServiceMoment[],
  facts: Omit<Parameters<typeof evaluateCliInstructions>[0], "event">,
): CliInstructionMatch[] {
  const byId = new Map<string, CliInstructionMatch>()
  for (const moment of moments) {
    const event = MOMENT_EVENTS[moment]?.cli
    if (!event) continue
    for (const match of evaluateCliInstructions({ ...facts, event })) {
      if (!byId.has(match.id)) byId.set(match.id, match)
    }
  }
  return [...byId.values()].sort(
    (a, b) => priorityRank(a.priority) - priorityRank(b.priority) || a.id.localeCompare(b.id),
  )
}

/** The deterministic instructions of the registry, in the shape the service answers in. */
export function localDeliveries(
  moments: readonly ServiceMoment[],
  facts: Omit<Parameters<typeof evaluateCliInstructions>[0], "event">,
): ServiceDelivery[] {
  return evaluateMoments(moments, facts).map((match) => ({
    id: match.id,
    owner: "rizzstructions",
    label: match.label,
    form: match.form,
    text: contextSectionText(match.id, match.label.toUpperCase(), match.text),
    scope: match.scope,
    priority: match.priority,
  }))
}
