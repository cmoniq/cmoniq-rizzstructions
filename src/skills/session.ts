import { readSkillBody, resolveSessionSkill } from "./registry.js"
import {
  refusalOfFollowUpCheck,
  refusalOfSituationCheck,
  refusalOfTriggers,
  SKILL_CONDITIONS,
} from "../core/prompt-conditions.js"
import { PromptFormValidationError } from "../core/prompt.js"
import { declaredScopes } from "./declared-scopes.js"
import { situationOf, waitingSkills, type WaitingSkill } from "./skill-list.js"
import type { SessionSkill, SkillScope } from "./types.js"
import { matchesSkillTrigger, type SkillWork } from "./triggers.js"
import { normalizeDomain, normalizeTargetScopes } from "../targets/registry.js"
import { scopesForMachineEnv, type SessionScopeIds } from "../targets/session-scopes.js"
import type { TargetRegistry } from "../targets/types.js"

/** A skill of a session and the scope that brought it in. */
export interface SessionSkillScope {
  readonly id: string
  readonly scope: SkillScope
}

/** A skill that belongs to a session and that cannot be served. */
export interface RefusedSkill {
  readonly id: string
  /** Which forms the skill lacks, or which condition of its triggers is unknown. */
  readonly cause: string
}

/** The skills of a session, with the scopes that brought them in. */
export interface SessionSkills {
  readonly skills: readonly SessionSkill[]
  /** The skills the session has to go without, because they cannot be served. */
  readonly refused: readonly RefusedSkill[]
  readonly scopes: readonly SessionSkillScope[]
}

/**
 * What the work of a session looks like to the skills.
 *
 * The work decides which skills that wait join the session: the ones of the general layer while
 * the session has no focus, and the ones of the scopes of the session. The skills that joined
 * stay, even when the work of the next step does not call for them any more, until a compaction
 * finds that no step called for them since the compaction before it.
 */
export interface SessionSkillContext {
  /** The work of the step. */
  readonly work?: SkillWork
  /** The skills whose trigger already brought them into the session. */
  readonly joined?: readonly string[]
  /** The skills the focus of the session names; undefined while the session has no focus. */
  readonly named?: readonly string[]
  /** The environment of the machine the session runs on (SRQ-RIZ-048). */
  readonly machineEnv?: readonly string[]
}

/** Whether a trigger of a skill answers to the work of the step. */
function answersTo(registry: TargetRegistry, id: string, work: SkillWork | undefined): boolean {
  if (!work) return false
  return (registry.skills?.[id]?.triggers ?? []).some((trigger) => matchesSkillTrigger(trigger, work))
}

/** Every skill the scopes declare, in the order of the layers, with the scope that declares it. */
function skillsOfScopes(
  registry: TargetRegistry,
  scopes: SessionScopeIds,
  machineEnv: readonly string[] = [],
): SessionSkillScope[] {
  const allowed = scopesForMachineEnv(registry, scopes, machineEnv)
  const skills: SessionSkillScope[] = []
  for (const owner of allowed.handbooks) {
    const spec = registry.targets?.[owner]
    if (!spec) continue
    for (const id of normalizeTargetScopes(spec).develop.skills) {
      skills.push({ id, scope: { kind: "target", owner, role: "develop" } })
    }
  }
  for (const owner of allowed.useTargets) {
    const spec = registry.targets?.[owner]
    if (!spec) continue
    for (const id of normalizeTargetScopes(spec).use?.skills ?? []) {
      skills.push({ id, scope: { kind: "target", owner, role: "use" } })
    }
  }
  for (const owner of allowed.domains) {
    const spec = registry.domains?.[owner]
    if (!spec) continue
    for (const id of normalizeDomain(spec).skills) skills.push({ id, scope: { kind: "domain", owner } })
  }
  return skills
}

/** The skills that the scopes only list, because each one waits for a situation of its own. */
export function waitingSkillsOf(
  registry: TargetRegistry,
  scopes: SessionScopeIds,
  machineEnv: readonly string[] = [],
): WaitingSkill[] {
  return waitingSkills([...new Set(skillsOfScopes(registry, scopes, machineEnv).map(({ id }) => id))], registry.skills)
}

/**
 * Add the skills that the work of the step calls for to the ones whose trigger brought them.
 *
 * A skill of a scope is called for while its scope belongs to the session, and it is forgotten
 * with the scope: when the scope comes back, the skill waits for its situation again. A skill of
 * the general layer stays until a compaction finds it idle.
 */
export function joinCalledSkills(
  registry: TargetRegistry,
  scopes: SessionScopeIds,
  work: SkillWork,
  joined: Set<string>,
  machineEnv: readonly string[] = [],
  /** The skills that no trigger called for since the last compaction. */
  idle: Set<string> = new Set(),
): void {
  const general = registry.general?.skills ?? []
  const ofScopes = skillsOfScopes(registry, scopes, machineEnv).map(({ id }) => id)
  for (const id of joined) {
    if (!general.includes(id) && !ofScopes.includes(id)) joined.delete(id)
  }
  for (const id of [...general, ...ofScopes]) {
    if (!answersTo(registry, id, work)) continue
    joined.add(id)
    idle.delete(id)
  }
}

/**
 * Whether the work called for a skill.
 *
 * A skill belongs to the session when its trigger answers to the work of the step, and it stays
 * once it joined: the agent keeps the skill it needed once.
 */
function wasCalledFor(registry: TargetRegistry, id: string, context?: SessionSkillContext): boolean {
  return context?.joined?.includes(id) === true || answersTo(registry, id, context?.work)
}

/**
 * The skills the scopes of a session bring in.
 *
 * The general layer comes first, then the project handbook that is worked on, then the usage
 * manuals, then the domains. The first scope of an id wins: a skill belongs to one place,
 * even when two scopes name it.
 *
 * A skill with a situation of its own waits for it: its scope only lists it, and the skill joins
 * when its trigger answers to the work. A skill without one comes with its scope.
 *
 * With a focus, the named skills take the place of the general layer: the agent judged which
 * skills its work needs, so a named skill waits neither for its trigger nor for its scope, and
 * a trigger brings in no other skill of the general layer.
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
      if (!wasCalledFor(registry, id, context)) continue
      offer(id, { kind: "general" })
    }
  }

  for (const { id, scope } of skillsOfScopes(registry, scopes, context?.machineEnv ?? [])) {
    if (situationOf(registry.skills?.[id]) && !wasCalledFor(registry, id, context)) continue
    offer(id, scope)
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
 * The skills of a session with their texts.
 *
 * A skill whose body cannot be found is left out: there is nothing to inject. A skill that lacks
 * its brief or its nudge, or whose trigger names an unknown condition, is refused by name, and the
 * other skills stay (SRQ-RIZ-044).
 */
export function resolveSessionSkills(
  configDir: string,
  registry: TargetRegistry,
  scopes: SessionScopeIds,
  context?: SessionSkillContext,
): SessionSkills {
  const wanted = sessionSkillScopes(registry, scopes, context)
  const skills: SessionSkill[] = []
  const refused: RefusedSkill[] = []
  for (const entry of wanted) {
    const body = readSessionSkillBody(configDir, entry.id, entry.scope)
    if (!body) continue
    const wrongTrigger =
      refusalOfTriggers(registry.skills?.[entry.id]?.triggers, `the skill "${entry.id}"`, SKILL_CONDITIONS) ??
      refusalOfFollowUpCheck(registry.skills?.[entry.id]?.followUpCheck, `the skill "${entry.id}"`) ??
      refusalOfSituationCheck(
        registry.skills?.[entry.id]?.situationCheck,
        registry.skills?.[entry.id]?.followUpCheck,
        `the skill "${entry.id}"`,
      )
    if (wrongTrigger) {
      refused.push({ id: entry.id, cause: wrongTrigger })
      continue
    }
    try {
      skills.push(resolveSessionSkill(entry.id, registry.skills?.[entry.id], body))
    } catch (error) {
      if (!(error instanceof PromptFormValidationError)) throw error
      refused.push({ id: entry.id, cause: error.message })
    }
  }
  return { skills, refused, scopes: wanted }
}
