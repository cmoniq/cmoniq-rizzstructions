import { digestText } from "../core/known-text.js"
import { priorityRank } from "../core/prompt.js"
import type { SessionSkill } from "./types.js"

/**
 * What the context of a session holds of its skills: the digest of the full form of each one.
 *
 * Every skill that belongs to the session is in the list, because a skill that the context does not
 * hold is handed over in the step that notices it.
 */
export type HeldSkills = ReadonlyMap<string, string>

/** The skills of a session that has not made a step yet. */
export const NO_SKILLS: HeldSkills = new Map()

/** Why a skill comes: the context never held its present wording, or a compaction dropped it. */
export type SkillDeliveryReason = "activation" | "compaction"

/** One skill that comes in full. */
export interface SkillDelivery {
  readonly skill: SessionSkill
  readonly reason: SkillDeliveryReason
}

/** What one step of a session means for its skills. */
export interface SkillStep {
  /** The skills that come now, the one with the strongest priority first. */
  readonly deliveries: readonly SkillDelivery[]
  /** The ids of the skills that belonged to the session and do not belong to it any more. */
  readonly withdrawn: readonly string[]
  /** What the context holds after the step. */
  readonly held: HeldSkills
}

/** The stronger priority first; the id decides between equals, so that the caller's order does not matter. */
function compareSkills(a: SessionSkill, b: SessionSkill): number {
  return priorityRank(a.priority) - priorityRank(b.priority) || a.id.localeCompare(b.id)
}

/** Bring every skill of the session that its context does not hold, and name the ones that left. */
export function stepSkills(
  held: HeldSkills,
  input: {
    /** The skills that belong to the session now. */
    readonly skills: readonly SessionSkill[]
    /** Whether the context of the session was compacted in this step. */
    readonly compacted?: boolean
  },
): SkillStep {
  const deliveries: SkillDelivery[] = []
  const next = new Map<string, string>()
  for (const skill of [...input.skills].sort(compareSkills)) {
    const digest = digestText(skill.forms.full)
    next.set(skill.id, digest)
    const isLost = input.compacted === true && held.has(skill.id)
    if (held.get(skill.id) === digest && !isLost) continue
    deliveries.push({ skill, reason: isLost ? "compaction" : "activation" })
  }
  return { deliveries, withdrawn: [...held.keys()].filter((id) => !next.has(id)), held: next }
}
