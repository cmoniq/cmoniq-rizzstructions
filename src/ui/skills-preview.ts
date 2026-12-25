/**
 * The preview of a session: which skills would load, and how often each form would be
 * injected.
 *
 * The preview is a calculation, not a change: it runs the same scheduler that paces a real
 * session over a fixed number of steps and reports what it would do. The developer sees
 * the pace of the forms before the agent pays for it in attention.
 */
import { normalizeAttentionBudget, resolveSessionSkill } from "../skills/registry.js"
import { EMPTY_SCHEDULE_STATE, stepSkills } from "../skills/scheduler.js"
import {
  readSessionSkillBody,
  sessionSkillScopes,
  waitingSkillsOf,
} from "../skills/session.js"
import type { WaitingSkill } from "../skills/skill-list.js"
import type { SessionSkill, SkillFormKind, SkillScope } from "../skills/types.js"
import type { TargetRegistry } from "../targets/types.js"
import { resolveScopes, type ScopeInput } from "../targets/scopes.js"

/** The steps the preview runs: enough to show a cadence, short enough to be a calculation. */
export const PREVIEW_STEPS = 40

/** What the preview says about one skill of the session. */
export interface PreviewSkill {
  readonly id: string
  readonly scope: SkillScope
  readonly priority: string
  readonly weight: number
  /** The length of each form, in tokens. */
  readonly tokens: Readonly<Record<SkillFormKind, number>>
  /** How often each form is injected: the median gap between two injections, in steps. */
  readonly cadence: Readonly<Record<SkillFormKind, number>>
  /** How often each form is injected in the run of the preview. */
  readonly count: Readonly<Record<SkillFormKind, number>>
}

/** The whole preview of a session. */
export interface SkillsPreview {
  readonly steps: number
  /** The project handbooks the session works on. */
  readonly handbooks: readonly string[]
  readonly use: readonly string[]
  readonly domains: readonly string[]
  /** The budget the pace was calculated with. */
  readonly budget: { readonly tokensPerWindow: number; readonly windowSteps: number }
  readonly skills: readonly PreviewSkill[]
  /** The skills that the scopes only list: each one comes when its trigger answers to the work. */
  readonly waiting: readonly WaitingSkill[]
}

/** The median gap between two steps, in steps. Zero when the form came less than twice. */
function medianGap(steps: readonly number[]): number {
  if (steps.length < 2) return 0
  const gaps: number[] = []
  for (let i = 1; i < steps.length; i++) gaps.push(steps[i] - steps[i - 1])
  gaps.sort((a, b) => a - b)
  const middle = Math.floor(gaps.length / 2)
  return gaps.length % 2 === 1 ? gaps[middle] : Math.round((gaps[middle - 1] + gaps[middle]) / 2)
}

/**
 * The preview of the session an example leads to.
 *
 * The scheduler runs over a fixed number of steps; the report says, for every skill of the
 * session, how often each of its three forms would be injected.
 */
export function previewSessionSkills(
  configDir: string,
  registry: TargetRegistry,
  input: ScopeInput,
  steps = PREVIEW_STEPS,
): SkillsPreview {
  const scopes = resolveScopes(registry, configDir, input)
  const budget = normalizeAttentionBudget(registry.attention)

  const skills: SessionSkill[] = []
  const scopeOf = new Map<string, SkillScope>()
  const ids = {
    handbooks: scopes.handbooks.map((handbook) => handbook.id),
    useTargets: scopes.useTargets.map((use) => use.id),
    domains: scopes.domains.map((domain) => domain.id),
  }
  const wanted = sessionSkillScopes(registry, ids)
  for (const { id, scope } of wanted) scopeOf.set(id, scope)

  for (const { id, scope } of wanted) {
    const body = readSessionSkillBody(configDir, id, scope)
    skills.push(resolveSessionSkill(id, registry.skills?.[id], body, budget))
  }

  // The run: the scheduler paces the forms exactly as it would in a session.
  const delivered: Record<string, Record<SkillFormKind, number[]>> = {}
  let state = EMPTY_SCHEDULE_STATE
  for (let step = 1; step <= steps; step++) {
    const result = stepSkills(state, budget, { skills })
    state = result.state
    for (const delivery of result.deliveries) {
      const perSkill = (delivered[delivery.skillId] ??= { full: [], brief: [], nudge: [] })
      perSkill[delivery.form].push(step)
    }
  }

  return {
    steps,
    handbooks: ids.handbooks,
    use: ids.useTargets,
    domains: ids.domains,
    waiting: waitingSkillsOf(registry, ids),
    budget: { tokensPerWindow: budget.tokensPerWindow, windowSteps: budget.windowSteps },
    skills: skills.map((skill) => {
      const perSkill = delivered[skill.id] ?? { full: [], brief: [], nudge: [] }
      return {
        id: skill.id,
        scope: scopeOf.get(skill.id) ?? { kind: "general" },
        priority: skill.priority,
        weight: skill.weight,
        tokens: skill.lengths,
        cadence: {
          full: medianGap(perSkill.full),
          brief: medianGap(perSkill.brief),
          nudge: medianGap(perSkill.nudge),
        },
        count: {
          full: perSkill.full.length,
          brief: perSkill.brief.length,
          nudge: perSkill.nudge.length,
        },
      }
    }),
  }
}
