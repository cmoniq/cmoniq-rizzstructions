import {
  normalizeAttentionBudget,
  readSkillBody,
  resolveSessionSkill,
} from "./registry.js"
import {
  stepSkills,
  type ScheduledSkillDelivery,
  type SkillScheduleState,
} from "./scheduler.js"
import { PromptFormValidationError } from "../core/prompt.js"
import { declaredScopes } from "./declared-scopes.js"
import type { AttentionBudget, SessionSkill, SkillScope } from "./types.js"
import { matchesSkillTrigger, type SkillWork } from "./triggers.js"
import { normalizeDomain, normalizeTargetScopes } from "../targets/registry.js"
import type { SessionScopeIds } from "../targets/session-scopes.js"
import type { TargetRegistry } from "../targets/types.js"

/** A skill of a session and the scope that brought it in. */
export interface SessionSkillScope {
  readonly id: string
  readonly scope: SkillScope
}

/** A skill that belongs to a session and lacks one of its three forms. */
export interface RefusedSkill {
  readonly id: string
  /** Which forms the skill lacks. */
  readonly cause: string
}

/** The skills of a session, with the scopes that brought them in. */
export interface SessionSkills {
  readonly skills: readonly SessionSkill[]
  /** The skills the session has to go without, because their text is incomplete. */
  readonly refused: readonly RefusedSkill[]
  readonly scopes: readonly SessionSkillScope[]
}

/**
 * What the work of a session looks like to the skills.
 *
 * Without a focus, the work decides which skills of the general layer join the session; the
 * skills that joined stay, even when the work of the next step does not call for them any more.
 */
export interface SessionSkillContext {
  /** The work of the step. */
  readonly work?: SkillWork
  /** The skills of the general layer that already joined the session. */
  readonly joined?: readonly string[]
  /** The skills the focus of the session names; undefined while the session has no focus. */
  readonly named?: readonly string[]
}

/**
 * The skills of the general layer whose trigger answers to the work.
 *
 * The registry names them in `general.skills`, their triggers in the `skills` section: a skill
 * of the general layer joins the session when the work of the session calls for it.
 */
export function triggeredGeneralSkills(
  registry: TargetRegistry,
  work?: SkillWork,
): string[] {
  if (!work) return []
  const ids: string[] = []
  for (const id of registry.general?.skills ?? []) {
    const triggers = registry.skills?.[id]?.triggers ?? []
    if (triggers.some((trigger) => matchesSkillTrigger(trigger, work))) ids.push(id)
  }
  return ids
}

/**
 * Does a skill of the general layer belong to the session?
 *
 * A skill belongs to the session when its trigger answers to the work of the step, and it stays
 * for the rest of the session once it joined: the agent keeps the skill it needed once.
 */
function generalSkillBelongs(
  registry: TargetRegistry,
  id: string,
  context?: SessionSkillContext,
): boolean {
  if (context?.joined?.includes(id)) return true
  const work = context?.work
  if (!work) return false
  const triggers = registry.skills?.[id]?.triggers ?? []
  return triggers.some((trigger) => matchesSkillTrigger(trigger, work))
}

/**
 * The skills the scopes of a session bring in.
 *
 * The general layer comes first, then the project handbook that is worked on, then the usage
 * manuals, then the domains. The first scope of an id wins: a skill belongs to one place,
 * even when two scopes name it.
 *
 * With a focus, the named skills take the place of the general layer: the agent judged which
 * skills its work needs, so a named skill waits neither for its trigger nor for its scope, and
 * a trigger brings in no other one.
 */
export function sessionSkillScopes(
  registry: TargetRegistry,
  scopes: SessionScopeIds,
  context?: SessionSkillContext,
): SessionSkillScope[] {
  const wanted = new Map<string, SessionSkillScope>()
  const offer = (id: string, scope: SkillScope): void => {
    if (!id || wanted.has(id)) return
    wanted.set(id, { id, scope })
  }

  if (context?.named) {
    const declared = declaredScopes(registry)
    for (const id of context.named) offer(id, declared.get(id)?.[0] ?? { kind: "general" })
  } else {
    for (const id of registry.general?.alwaysSkills ?? []) offer(id, { kind: "general" })

    // The skills of the general layer that the work calls for join the session here: they are
    // not in every session, and the work of the session decides.
    for (const id of registry.general?.skills ?? []) {
      if (!generalSkillBelongs(registry, id, context)) continue
      offer(id, { kind: "general" })
    }
  }

  for (const handbook of scopes.handbooks) {
    const spec = registry.targets?.[handbook]
    if (!spec) continue
    for (const id of normalizeTargetScopes(spec).develop.skills) {
      offer(id, { kind: "target", owner: handbook, role: "develop" })
    }
  }

  for (const use of scopes.useTargets) {
    const spec = registry.targets?.[use]
    if (!spec) continue
    for (const id of normalizeTargetScopes(spec).use?.skills ?? []) {
      offer(id, { kind: "target", owner: use, role: "use" })
    }
  }

  for (const domain of scopes.domains) {
    const spec = registry.domains?.[domain]
    if (!spec) continue
    for (const id of normalizeDomain(spec).skills) {
      offer(id, { kind: "domain", owner: domain })
    }
  }

  return [...wanted.values()]
}

/**
 * The body of a skill, read from the place of its scope and from the general layer.
 *
 * Until the files of the skills live in one place, a skill of a project handbook may still be
 * in the store of the general layer.
 */
export function readSessionSkillBody(
  configDir: string,
  id: string,
  scope: SkillScope,
): ReturnType<typeof readSkillBody> {
  return (
    readSkillBody(configDir, id, scope) ??
    readSkillBody(configDir, id, { kind: "general" })
  )
}

/**
 * The skills of a session, with the texts the scheduler paces.
 *
 * A skill whose body cannot be found is left out: there is nothing to inject. A skill that lacks
 * its brief or its nudge is refused by name, and the other skills stay (SRQ-RIZ-044).
 */
export function resolveSessionSkills(
  configDir: string,
  registry: TargetRegistry,
  scopes: SessionScopeIds,
  budget?: AttentionBudget,
  context?: SessionSkillContext,
): SessionSkills {
  const settings = normalizeAttentionBudget(registry.attention)
  const wanted = sessionSkillScopes(registry, scopes, context)
  const skills: SessionSkill[] = []
  const refused: RefusedSkill[] = []
  for (const entry of wanted) {
    const body = readSessionSkillBody(configDir, entry.id, entry.scope)
    if (!body) continue
    try {
      skills.push(resolveSessionSkill(entry.id, registry.skills?.[entry.id], body, budget ?? settings))
    } catch (error) {
      if (!(error instanceof PromptFormValidationError)) throw error
      refused.push({ id: entry.id, cause: error.message })
    }
  }
  return { skills, refused, scopes: wanted }
}

/** One step of the scheduler of a session, with the skills that left. */
export interface SessionSkillStep {
  readonly deliveries: readonly ScheduledSkillDelivery[]
  /** The ids of the skills that belonged to the session and do not belong to it any more. */
  readonly withdrawn: readonly string[]
}

/**
 * One step of a session: the forms that are due and the skills that stopped belonging.
 *
 * The step is the clock of the attention budget: a prompt, a tool call or a compaction. The
 * scheduler decides which forms are due; the skills that are not in the session any more are
 * named, so that the program can take them out of the context.
 */
export function stepSessionSkills(
  state: SkillScheduleState,
  budget: AttentionBudget,
  input: {
    readonly skills: readonly SessionSkill[]
    readonly triggered?: readonly string[]
    readonly compacted?: boolean
  },
): { state: SkillScheduleState; step: SessionSkillStep } {
  const result = stepSkills(state, budget, input)
  const current = new Set(input.skills.map((skill) => skill.id))
  const withdrawn = state.known.filter((id) => !current.has(id))
  return { state: result.state, step: { deliveries: result.deliveries, withdrawn } }
}
