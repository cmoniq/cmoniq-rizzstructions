import { forgetHeldTexts, isHeldByContext, noteHeldText } from "../core/known-text.js"
import { freshLedger, type RuleSessionLedger } from "../core/ledger.js"
import { decideUnifiedDelivery, decideWindowClose } from "../core/lifecycle-policy.js"
import { priorityRank } from "../core/prompt.js"
import type { SessionSkill } from "./types.js"

/**
 * What the context of a session holds of its skills: the digest of the full form of each one.
 *
 * Public compatibility helper backed directly by the unified ledger's digest, compaction,
 * delivery, and window-close primitives (`src/core/known-text.ts`, `src/core/lifecycle-policy.ts`).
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
  const rules = new Map<string, RuleSessionLedger>()
  for (const [id, digest] of held) {
    rules.set(id, { ...freshLedger(), active: true, fires: 1, knownText: digest })
  }
  if (input.compacted) forgetHeldTexts(rules)

  const deliveries: SkillDelivery[] = []
  const next = new Map<string, string>()
  const activeSet = new Set<string>()
  for (const skill of [...input.skills].sort(compareSkills)) {
    activeSet.add(skill.id)
    const led = rules.get(skill.id) ?? { ...freshLedger(), active: true }
    rules.set(skill.id, led)
    const decision = decideUnifiedDelivery(
      { ability: `skill:${skill.id}` },
      led,
      { isActive: true, hasOpened: !held.has(skill.id), matches: false, comesAgain: false },
      isHeldByContext(led, skill.forms.full),
      0,
    )
    if (decision) {
      deliveries.push({ skill, reason: decision.reason === "compaction" ? "compaction" : "activation" })
    }
    noteHeldText(led, skill.forms.full, { form: "full", emissionStatus: "confirmed" })
    if (led.knownText) next.set(skill.id, led.knownText)
  }

  const withdrawn: string[] = []
  for (const [id, led] of rules) {
    if (activeSet.has(id)) continue
    const closure = decideWindowClose({ ability: `skill:${id}` }, led, { env: [] }, "when=false", "explicit-ongoing")
    if (closure.emitNotice) withdrawn.push(id)
  }

  return { deliveries, withdrawn, held: next }
}
