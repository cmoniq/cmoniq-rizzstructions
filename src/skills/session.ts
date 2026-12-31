import { matchesPromptCondition } from "../core/prompt.js"
import { readSkillBody } from "./registry.js"
import { declaredScopes } from "./declared-scopes.js"
import {
  compileRegistrySkillCatalogue,
  type CompiledRegistrySkillCatalogue,
} from "./registry-skill-catalogue.js"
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

/** Whether a trigger of a skill answers to the work of the step (with real machine environment). */
function answersToTriggers(
  triggers: readonly { readonly tools?: readonly string[]; readonly pathContains?: readonly string[]; readonly commandMatches?: string; readonly outputMatches?: string; readonly promptMatches?: string; readonly requestMatches?: string }[] | undefined,
  work: SkillWork | undefined,
  machineEnv: readonly string[] = [],
): boolean {
  if (!work) return false
  return (triggers ?? []).some((trigger) => {
    if (!matchesSkillTrigger(trigger, work)) return false
    if (machineEnv.length === 0) return true
    return matchesPromptCondition(trigger, {
      tool: work.tool,
      path: work.filePath,
      changedPaths: work.changedPaths,
      command: work.command,
      output: work.output,
      prompt: work.prompt,
      requests: work.requests,
      contractPhase: work.contractPhase,
      env: machineEnv,
    })
  })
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
 * Add the skills that the work of the step calls for to the ones whose trigger brought them,
 * reading stable skill definitions from the precompiled catalogue.
 */
export function joinCatalogueCalledSkills(
  catalogue: CompiledRegistrySkillCatalogue,
  scopes: SessionScopeIds,
  work: SkillWork,
  joined: Set<string>,
  machineEnv: readonly string[] = [],
  idle: Set<string> = new Set(),
): void {
  if (!catalogue.registry) return
  const general = catalogue.generalWaitingIds
  const ofScopes = skillsOfScopes(catalogue.registry, scopes, machineEnv).map(({ id }) => id)
  for (const id of joined) {
    if (!general.includes(id) && !ofScopes.includes(id)) joined.delete(id)
  }
  for (const id of [...general, ...ofScopes]) {
    const compiled = catalogue.skills.get(id)
    if (!answersToTriggers(compiled?.triggers, work, machineEnv)) continue
    joined.add(id)
    idle.delete(id)
  }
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
  idle: Set<string> = new Set(),
): void {
  const general = registry.general?.skills ?? []
  const ofScopes = skillsOfScopes(registry, scopes, machineEnv).map(({ id }) => id)
  for (const id of joined) {
    if (!general.includes(id) && !ofScopes.includes(id)) joined.delete(id)
  }
  for (const id of [...general, ...ofScopes]) {
    if (!answersToTriggers(registry.skills?.[id]?.triggers, work, machineEnv)) continue
    joined.add(id)
    idle.delete(id)
  }
}

/**
 * The skills the scopes of a session bring in.
 *
 * The general layer comes first, then the project handbook that is worked on, then the usage
 * manuals, then the domains. The first scope of an id wins: a skill belongs to one place,
 * even when two scopes name it.
 */
export function sessionSkillScopes(
  registry: TargetRegistry,
  scopes: SessionScopeIds,
  context?: SessionSkillContext,
  declared: ReadonlyMap<string, readonly SkillScope[]> = declaredScopes(registry),
): SessionSkillScope[] {
  const machineEnv = context?.machineEnv ?? []
  const wasCalledFor = (id: string): boolean =>
    context?.joined?.includes(id) === true || answersToTriggers(registry.skills?.[id]?.triggers, context?.work, machineEnv)

  const wanted = new Map<string, SessionSkillScope>()
  const offer = (id: string, scope: SkillScope): void => {
    if (!id || wanted.has(id)) return
    wanted.set(id, { id, scope })
  }

  if (context?.named) {
    for (const id of context.named) offer(id, declared.get(id)?.[0] ?? { kind: "general" })
  } else {
    for (const id of registry.general?.alwaysSkills ?? []) offer(id, { kind: "general" })
    for (const id of registry.general?.skills ?? []) {
      if (!wasCalledFor(id)) continue
      offer(id, { kind: "general" })
    }
  }

  for (const { id, scope } of skillsOfScopes(registry, scopes, machineEnv)) {
    if (situationOf(registry.skills?.[id]) && !wasCalledFor(id)) continue
    offer(id, scope)
  }

  return [...wanted.values()]
}

/**
 * The body of a skill, read from the place of its scope and from the general layer.
 */
export function readSessionSkillBody(
  configDir: string,
  id: string,
  scope: SkillScope,
): ReturnType<typeof readSkillBody> {
  return readSkillBody(configDir, id, scope) ?? readSkillBody(configDir, id, { kind: "general" })
}

/**
 * Resolve the eligible session skills from a precompiled `CompiledRegistrySkillCatalogue` using
 * session facts, lazily reading `SKILL.md` only for wanted skills and preserving refusals per skill.
 */
export function resolveCatalogueSessionSkills(
  catalogue: CompiledRegistrySkillCatalogue,
  scopes: SessionScopeIds,
  context?: SessionSkillContext,
): SessionSkills {
  if (!catalogue.registry) return { skills: [], refused: [], scopes: [] }
  const wanted = sessionSkillScopes(catalogue.registry, scopes, context, catalogue.declaredScopes)
  const skills: SessionSkill[] = []
  const refused: RefusedSkill[] = []
  for (const entry of wanted) {
    const compiled = catalogue.skills.get(entry.id)
    if (!compiled) continue
    const resolution = compiled.resolveForScope(entry.scope)
    if (resolution.kind === "missing-body") continue
    if (resolution.kind === "refused") {
      refused.push(resolution.refused)
      continue
    }
    skills.push(resolution.skill)
  }
  return { skills, refused, scopes: wanted }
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
  return resolveCatalogueSessionSkills(compileRegistrySkillCatalogue(registry, configDir), scopes, context)
}
