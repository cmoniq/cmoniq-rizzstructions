import { selectPromptForm } from "../core/prompt.js"
import { SKILL_FORM_KINDS, type AttentionBudget, type SessionSkill, type SkillFormKind } from "./types.js"

/**
 * The account of one skill: what its three forms may still spend of the budget.
 *
 * An account may go below zero: the full skill of a start, of a compaction or of a trigger is
 * charged at once, and the credit of the coming steps pays it back.
 */
export type SkillAccount = Readonly<Record<SkillFormKind, number>>

/** The state of the scheduler of one session. */
export interface SkillScheduleState {
  /** The account of each skill the session has seen. */
  readonly accounts: Readonly<Record<string, SkillAccount>>
  /** The skills that belonged to the session in the last step. */
  readonly known: readonly string[]
}

/** The state of a scheduler that has not run yet. */
export const EMPTY_SCHEDULE_STATE: SkillScheduleState = { accounts: {}, known: [] }

/** Why a form was delivered. */
export type SkillDeliveryReason = "start" | "compaction" | "trigger" | "budget"

/** One form of one skill that is due. */
export interface ScheduledSkillDelivery {
  readonly skillId: string
  readonly form: SkillFormKind
  readonly text: string
  readonly tokens: number
  readonly reason: SkillDeliveryReason
}

/** What one step of the scheduler decided. */
export interface SkillStepResult {
  readonly deliveries: readonly ScheduledSkillDelivery[]
  readonly state: SkillScheduleState
}

/** What the caller tells the scheduler about the step. */
export interface SkillStepInput {
  /** The skills that belong to the session now. */
  readonly skills: readonly SessionSkill[]
  /** The skills whose trigger matched the work of this step. */
  readonly triggered?: readonly string[]
  /** Whether the context of the session was compacted in this step. */
  readonly compacted?: boolean
}

/** The account of a skill that never earned anything. */
function emptyAccount(): SkillAccount {
  return { full: 0, brief: 0, nudge: 0 }
}

/**
 * The order the skills are served in: the heavier one first, the id decides between two of the
 * same weight, so that the step is the same whatever order the caller names the skills in.
 */
function compareSkills(a: SessionSkill, b: SessionSkill): number {
  if (a.weight !== b.weight) return b.weight - a.weight
  return a.id.localeCompare(b.id)
}

/** Charge a form of a skill: the account may go below zero. */
function chargeAccount(
  accounts: Map<string, SkillAccount>,
  id: string,
  form: SkillFormKind,
  tokens: number,
): void {
  const account = accounts.get(id) ?? emptyAccount()
  accounts.set(id, { ...account, [form]: account[form] - tokens })
}

/**
 * Why a skill speaks at once.
 *
 * The start of a skill comes first: a skill that just joined the session has nothing in the
 * context yet, and it comes in full.
 *
 * The compaction speaks the brief form of the skills that were there: the context that held
 * them is gone, and the recovery fills it with the lean forms, not with a burst of full skills.
 *
 * A trigger waits until the account of the full form has paid back the last full skill: a
 * trigger on the prompt matches on every step of a turn, and a full skill on every step would
 * flood the context (SRQ-RIZ-035). The start does not wait, because the context holds nothing
 * of the skill at that moment.
 */
function deliveryReason(
  id: string,
  known: readonly string[],
  triggered: ReadonlySet<string>,
  compacted: boolean,
  fullAccount: number,
): SkillDeliveryReason | undefined {
  if (!known.includes(id)) return "start"
  if (compacted) return "compaction"
  if (triggered.has(id) && fullAccount >= 0) return "trigger"
  return undefined
}

/**
 * Run one step of the attention budget over the skills of a session.
 *
 * The step is the clock of the skills: a prompt or a tool call. Every step earns credit for
 * every skill that belongs to the session, the credit is shared by the weights of the
 * priorities, and a form is delivered when the account of the form covers its length.
 *
 * The account of a form never holds more than one form: the credit of a form is saved until
 * it pays for the next injection, and no longer — a form that hoards the credit of many steps
 * would spend the budget of many steps in one step.
 */
export function stepSkills(
  state: SkillScheduleState,
  budget: AttentionBudget,
  input: SkillStepInput,
): SkillStepResult {
  const skills = [...input.skills].sort(compareSkills)
  const totalWeight = skills.reduce((sum, skill) => sum + skill.weight, 0)
  const perStepBudget = budget.tokensPerWindow / budget.windowSteps

  const accounts = new Map<string, SkillAccount>()
  for (const [id, account] of Object.entries(state.accounts)) {
    // A compaction empties the context of the session: the credit the skills earned is gone
    // with it, and the steps that follow earn a new one.
    accounts.set(id, input.compacted ? emptyAccount() : account)
  }

  // The credit of the step: shared by the weights of the skills that belong to the session.
  for (const skill of skills) {
    const share = totalWeight > 0 ? skill.weight / totalWeight : 0
    const perStep = perStepBudget * share
    const current = accounts.get(skill.id) ?? emptyAccount()
    const earned: Record<SkillFormKind, number> = { full: 0, brief: 0, nudge: 0 }
    for (const form of SKILL_FORM_KINDS) {
      const shareOfForm = perStep * budget.formSplit[form]
      // The credit of a form is saved until it pays for one injection, and no longer: a form
      // that hoards the credit of many steps would take the budget of many steps in one step.
      earned[form] = Math.min(current[form] + shareOfForm, skill.lengths[form])
    }
    accounts.set(skill.id, earned)
  }

  const triggered = new Set(input.triggered ?? [])
  const deliveries: ScheduledSkillDelivery[] = []

  for (const skill of skills) {
    const fullAccount = (accounts.get(skill.id) ?? emptyAccount()).full
    const reason = deliveryReason(skill.id, state.known, triggered, input.compacted === true, fullAccount)
    if (reason) {
      // A compaction speaks the brief form of the skills that were there: the context that held
      // them is gone, and a burst of full forms would fill the fresh context with what it just
      // lost. A skill that just joined the session still comes in full — the context holds
      // nothing of it.
      const form = reason === "compaction" ? "brief" : "full"
      const text = selectPromptForm(skill.forms, form, `skill:${skill.id}`)
      chargeAccount(accounts, skill.id, form, skill.lengths[form])
      deliveries.push({
        skillId: skill.id,
        form,
        text,
        tokens: skill.lengths[form],
        reason,
      })
      continue
    }

    // The forms the budget paces: the strongest form of the step wins, the weaker ones keep
    // their credit for a later step.
    for (const form of SKILL_FORM_KINDS) {
      const text = selectPromptForm(skill.forms, form, `skill:${skill.id}`)
      const length = skill.lengths[form]
      const account = accounts.get(skill.id) ?? emptyAccount()
      if (account[form] < length) continue
      chargeAccount(accounts, skill.id, form, length)
      deliveries.push({ skillId: skill.id, form, text, tokens: length, reason: "budget" })
      break
    }
  }

  return {
    deliveries,
    state: {
      accounts: Object.fromEntries(accounts),
      known: skills.map((skill) => skill.id),
    },
  }
}
