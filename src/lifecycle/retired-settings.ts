import type { TargetRegistry } from "../targets/types.js"

/**
 * The settings of a playbook that rizzstructions does not read any more.
 *
 * They paced the instructions by a budget and a clock. Today an instruction comes when its situation
 * begins. A playbook that still names them stays valid: a refusal would cost a session its
 * instructions.
 */

/** The settings of the block `attention`: none of them changes anything any more. */
const RETIRED_ATTENTION: ReadonlySet<string> = new Set([
  "tokensPerWindow",
  "windowSteps",
  "formSplit",
  "priorityWeights",
  "minSteps",
  "promptBytes",
  "toolBytes",
  "heartbeatInterval",
])

/** The lists of the playbook whose entries could name a cadence. */
const INSTRUCTION_LISTS: ReadonlySet<string> = new Set(["reminders", "conditionalInstructions"])

/** The places under a part of the playbook where an instruction names a cadence. */
function findCadences(part: unknown, place: string): string[] {
  if (typeof part !== "object" || part === null) return []
  return Object.entries(part).flatMap(([key, value]) => {
    const here = place ? `${place}.${key}` : key
    if (!INSTRUCTION_LISTS.has(key) || !Array.isArray(value)) return findCadences(value, here)
    return value.flatMap((entry, index) => (Object.hasOwn(Object(entry), "cadence") ? [`${here}[${index}].cadence`] : []))
  })
}

/** The places of a playbook that name a setting which changes nothing any more. */
export function findRetiredSettings(registry: TargetRegistry): string[] {
  return [
    ...Object.keys(registry.attention ?? {}).filter((name) => RETIRED_ATTENTION.has(name)).map((name) => `attention.${name}`),
    ...findCadences(registry, ""),
  ]
}
