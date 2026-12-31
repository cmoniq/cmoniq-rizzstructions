/**
 * Scope-aware compilation of playbook registry skills into unified engine instructions.
 *
 * Bridges `CompiledRegistrySkillCatalogue` into the unified per-session ledger without losing
 * lazy `SKILL.md` resolution, canonical multi-scope precedence (`general -> target:develop ->
 * target:use -> domain`), machine-environment filtering (`SRQ-RIZ-048`), or `SKILL_STEP_MOMENTS`
 * (`prompt`, `tool.after`, `compaction`).
 */

import { FOCUS_STATE_NAMESPACE, type FocusState } from "../core/focus.js"
import type { ConditionalInstruction, InstructionContext, InstructionEvent } from "../core/types.js"
import { scopesForMachineEnv, scopesOfSession, type SessionScopeIds } from "../targets/session-scopes.js"
import type { TargetRegistry } from "../targets/types.js"
import type { CompiledRegistrySkill, CompiledRegistrySkillCatalogue } from "./registry-skill-catalogue.js"
import type { SkillScope } from "./types.js"

/** Moments on which playbook registry skills evaluate (matches `SKILL_STEP_MOMENTS`). */
export const REGISTRY_SKILL_EVENTS: readonly InstructionEvent[] = ["prompt", "tool.after", "compaction"]

function scopeLabelOf(scope: SkillScope): string {
  if (scope.kind === "general") return "general"
  if (scope.kind === "domain") return `domain:${scope.owner}`
  return scope.role === "use" ? `target:${scope.owner}:use` : `target:${scope.owner}`
}

function matchesSessionScopes(scope: SkillScope, allowed: SessionScopeIds): boolean {
  if (scope.kind === "general") return false
  if (scope.kind === "domain") return allowed.domains.includes(scope.owner)
  if (scope.role === "use") return allowed.useTargets.includes(scope.owner)
  return allowed.handbooks.includes(scope.owner)
}

/**
 * Determine which declared scope currently owns `skill` in `ctx`, or undefined when none of the
 * skill's own scopes belong to the session (focus naming is handled uniformly by the ledger).
 */
export function activeSkillScopeOf(
  skill: CompiledRegistrySkill,
  registry: TargetRegistry,
  ctx: InstructionContext,
  machineEnv: readonly string[],
): SkillScope | undefined {
  const focus = ctx.state<FocusState>(FOCUS_STATE_NAMESPACE)
  if (!focus) {
    if (skill.inGeneralAlways) return { kind: "general" }
    if (skill.inGeneralWaiting && (skill.triggers.length > 0 || skill.validationError !== undefined)) {
      return { kind: "general" }
    }
  }
  const allowed = scopesForMachineEnv(registry, scopesOfSession(ctx), machineEnv)
  for (const scope of skill.declaredScopes) {
    if (matchesSessionScopes(scope, allowed)) return scope
  }
  return undefined
}

/**
 * Compile every playbook registry skill in `catalogue` into a scope-aware, lazily-rendered
 * `ConditionalInstruction` ready for the unified per-session ledger.
 */
export function compileUnifiedSkillInstructions(
  catalogue: CompiledRegistrySkillCatalogue,
  machineEnv: readonly string[] = [],
): ConditionalInstruction[] {
  const registry = catalogue.registry
  if (!registry) return []

  const compiled: ConditionalInstruction[] = []
  const sortedSkills = [...catalogue.skills.values()].sort((a, b) => a.id.localeCompare(b.id))
  for (const skill of sortedSkills) {
    const primaryScope = skill.declaredScopes[0] ?? ({ kind: "general" } as const)
    const isRefused = skill.validationError !== undefined
    const [whenTrigger, ...anyTriggers] = skill.triggers
    const trigger =
      !isRefused && whenTrigger
        ? { when: whenTrigger, any: anyTriggers, followUpAction: `Follow the skill "${skill.id}".` }
        : undefined

    compiled.push({
      id: skill.canonicalId,
      owner: skill.owner,
      label: skill.id,
      ability: skill.ability,
      scope: scopeLabelOf(primaryScope),
      purpose: skill.situation ? `You need this skill when ${skill.situation}.` : `Playbook skill "${skill.id}".`,
      priority: skill.priority,
      on: REGISTRY_SKILL_EVENTS,
      ...(trigger ? { trigger } : {}),
      when: (ctx) => activeSkillScopeOf(skill, registry, ctx, machineEnv) !== undefined,
      render: (ctx) => {
        const chosen = activeSkillScopeOf(skill, registry, ctx, machineEnv) ?? primaryScope
        const resolved = skill.resolveForScope(chosen)
        if (resolved.kind === "missing-body") return undefined
        if (resolved.kind === "refused") throw new Error(resolved.refused.cause)
        return {
          forms: resolved.skill.forms,
          ...(resolved.skill.path ? { source: resolved.skill.path } : {}),
        }
      },
    })
  }

  return compiled
}
