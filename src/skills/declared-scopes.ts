import { normalizeDomain, normalizeTargetScopes } from "../targets/registry.js"
import type { TargetRegistry } from "../targets/types.js"
import type { SkillScope } from "./types.js"

/**
 * Two places are the same when they name the same owner and the same role.
 *
 * The general layer has no owner and no role: two scopes of it are the same place.
 */
export function sameScope(a: SkillScope, b: SkillScope): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === "general" && b.kind === "general") return true
  if (a.kind === "domain" && b.kind === "domain") return a.owner === b.owner
  if (a.kind === "target" && b.kind === "target") {
    return a.owner === b.owner && (a.role ?? "") === (b.role ?? "")
  }
  return false
}

/**
 * Every place the registry names the skills.
 *
 * The order of the places is the order of the layers: the general layer first, then the
 * project handbook that is worked on, then the usage manuals, then the domains. The first
 * place of a skill is the place it is edited in; the others are shown as well, because a
 * skill that several scopes carry is carried by all of them.
 */
export function declaredScopes(registry: TargetRegistry): Map<string, SkillScope[]> {
  const out = new Map<string, SkillScope[]>()
  const add = (id: string, scope: SkillScope): void => {
    const list = out.get(id) ?? []
    if (!list.some((known) => sameScope(known, scope))) list.push(scope)
    out.set(id, list)
  }

  for (const id of registry.general?.alwaysSkills ?? []) add(id, { kind: "general" })
  // The skills of the general layer that a trigger brings into a session: the registry names
  // them, so they are not orphans.
  for (const id of registry.general?.skills ?? []) add(id, { kind: "general" })
  for (const [targetId, spec] of Object.entries(registry.targets ?? {})) {
    const scopes = normalizeTargetScopes(spec)
    for (const id of scopes.develop.skills) add(id, { kind: "target", owner: targetId, role: "develop" })
    for (const id of scopes.use?.skills ?? []) add(id, { kind: "target", owner: targetId, role: "use" })
  }
  for (const [domainId, spec] of Object.entries(registry.domains ?? {})) {
    for (const id of normalizeDomain(spec).skills) add(id, { kind: "domain", owner: domainId })
  }
  return out
}
