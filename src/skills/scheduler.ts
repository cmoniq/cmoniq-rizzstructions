import { spacingSatisfied, staggerOffset } from "../core/cadence.js"
import { selectPromptForm } from "../core/prompt.js"
import { SKILL_FORM_KINDS, ZERO_MIN_STEPS, type AttentionBudget, type MinSteps, type SessionSkill, type SkillFormKind } from "./types.js"

/**
 * The account of one skill: what its three forms may still spend of the budget.
 *
 * An account may go below zero: the full skill of a start, of a compaction or of a trigger is
 * charged at once, and the credit of the coming steps pays it back.
 */
export type SkillAccount = Readonly<Record<SkillFormKind, number>>

/** Session steps when a skill last delivered any form, brief/full, and full. */
export interface SkillLastDelivered {
  readonly any: number
  readonly briefOrFull: number
  readonly full: number
}

/** The state of the scheduler of one session. */
export interface SkillScheduleState {
  /** The account of each skill the session has seen. */
  readonly accounts: Readonly<Record<string, SkillAccount>>
  /** The skills that belonged to the session in the last step. */
  readonly known: readonly string[]
  /** Monotonic step count of the scheduler. */
  readonly step?: number
  /** Last delivery steps per skill for append-only transcript spacing. */
  readonly lastDelivered?: Readonly<Record<string, SkillLastDelivered>>
}

/** The state of a scheduler that has not run yet. */
export const EMPTY_SCHEDULE_STATE: SkillScheduleState = { accounts: {}, known: [], step: 0, lastDelivered: {} }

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

/** Charge a delivered form and cascade-reset weaker forms so they never burst back-to-back. */
function chargeAccount(
  accounts: Map<string, SkillAccount>,
  lastDelivered: Map<string, SkillLastDelivered>,
  id: string,
  form: SkillFormKind,
  tokens: number,
  step: number,
  reason: SkillDeliveryReason,
  minSteps: MinSteps,
): void {
  const account = accounts.get(id) ?? emptyAccount()
  const anchor = reason === "start" || reason === "compaction" ? step + staggerOffset(`skill:${id}`, minSteps.nudge) : step
  if (form === "full") {
    accounts.set(id, { full: account.full - tokens, brief: 0, nudge: 0 })
    lastDelivered.set(id, { any: anchor, briefOrFull: anchor, full: anchor })
    return
  }
  const prev = lastDelivered.get(id)
  if (form === "brief") {
    accounts.set(id, { ...account, brief: reason === "compaction" ? 0 : Math.max(0, account.brief - tokens), nudge: 0 })
    lastDelivered.set(id, { any: anchor, briefOrFull: anchor, full: reason === "compaction" ? anchor : (prev?.full ?? -1) })
    return
  }
  accounts.set(id, { ...account, nudge: Math.max(0, account.nudge - tokens) })
  lastDelivered.set(id, { any: step, briefOrFull: prev?.briefOrFull ?? -1, full: prev?.full ?? -1 })
}

function canDeliverSkill(
  last: SkillLastDelivered | undefined,
  step: number,
  form: SkillFormKind,
  minSteps: MinSteps,
): boolean {
  if (!last) return true
  return spacingSatisfied(last.any, last.briefOrFull, last.full, step, form, minSteps)
}

/** Advance or reset skill scheduler state on observeOnly events without emitting or consuming deliveries. */
export function observeSkillStep(
  state: SkillScheduleState,
  options: { readonly step?: boolean; readonly compacted?: boolean },
): SkillScheduleState {
  const nextStep = options.step ? (state.step ?? 0) + 1 : (state.step ?? 0)
  if (!options.compacted) return { ...state, step: nextStep }
  const accounts: Record<string, SkillAccount> = {}
  for (const id of Object.keys(state.accounts)) accounts[id] = emptyAccount()
  return { accounts, known: state.known, step: nextStep, lastDelivered: {} }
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
  canTriggerFull: boolean,
): SkillDeliveryReason | undefined {
  if (!known.includes(id)) return "start"
  if (compacted) return "compaction"
  if (triggered.has(id) && fullAccount >= 0 && canTriggerFull) return "trigger"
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
  const minSteps = budget.minSteps ?? ZERO_MIN_STEPS
  const nextStep = (state.step ?? 0) + 1

  const accounts = new Map<string, SkillAccount>()
  for (const [id, account] of Object.entries(state.accounts)) {
    // A compaction empties the context of the session: the credit the skills earned is gone
    // with it, and the steps that follow earn a new one.
    accounts.set(id, input.compacted ? emptyAccount() : account)
  }
  const lastDelivered = new Map<string, SkillLastDelivered>()
  if (!input.compacted && state.lastDelivered) {
    for (const [id, entry] of Object.entries(state.lastDelivered)) lastDelivered.set(id, entry)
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
    const last = lastDelivered.get(skill.id)
    const reason = deliveryReason(
      skill.id,
      state.known,
      triggered,
      input.compacted === true,
      fullAccount,
      canDeliverSkill(last, nextStep, "full", minSteps),
    )
    if (reason) {
      // A compaction speaks the brief form of the skills that were there: the context that held
      // them is gone, and a burst of full forms would fill the fresh context with what it just
      // lost. A skill that just joined the session still comes in full — the context holds
      // nothing of it.
      const form = reason === "compaction" ? "brief" : "full"
      const text = selectPromptForm(skill.forms, form, `skill:${skill.id}`)
      chargeAccount(accounts, lastDelivered, skill.id, form, skill.lengths[form], nextStep, reason, minSteps)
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
      if (!canDeliverSkill(last, nextStep, form, minSteps)) continue
      chargeAccount(accounts, lastDelivered, skill.id, form, length, nextStep, "budget", minSteps)
      deliveries.push({ skillId: skill.id, form, text, tokens: length, reason: "budget" })
      break
    }
  }

  return {
    deliveries,
    state: {
      accounts: Object.fromEntries(accounts),
      known: skills.map((skill) => skill.id),
      step: nextStep,
      lastDelivered: Object.fromEntries(lastDelivered),
    },
  }
}
