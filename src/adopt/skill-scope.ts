/**
 * The place an adopted skill belongs to, and the registry that carries it.
 *
 * A skill lives in one of three places: the general layer, a craft domain or a project
 * handbook. The scope says where the body of the skill is written and which list of the
 * registry names it.
 *
 * The scope is read from the command line here, so that the flags that name it are read in
 * one place and a flag that carries no value cannot pass for a scope that was never named.
 */
import { existsSync } from "node:fs"
import { ADOPT_VALUE_FLAGS, tokenize } from "../cli-levels.js"
import { allSkillFilePaths } from "../skills/registry.js"
import type { SkillRegistryEntry, SkillScope } from "../skills/types.js"
import type { TargetRegistry } from "../targets/types.js"

/**
 * The flags that name the scope of an adopted skill.
 *
 * Each row carries the kind of scope the flag names, the flag itself and the name a
 * refusal speaks of.
 */
const SCOPE_FLAGS: readonly { kind: "domain" | "target"; flag: string; name: string }[] = [
  { kind: "domain", flag: "--domain", name: "domain" },
  { kind: "target", flag: "--target", name: "project handbook" },
]

/** The scope of an adopted skill, or the refusal that says why there is none. */
export type ScopeRead =
  | { readonly ok: true; readonly scope: SkillScope }
  | { readonly ok: false; readonly error: string }

/**
 * The scope the flags name: a craft domain, a project handbook, or the general layer.
 *
 * A flag that carries no value and a flag that carries an empty value are refused: the
 * reader wrote the flag, and the general layer in its place would hide what was written.
 */
export function readScope(args: readonly string[], registry: TargetRegistry): ScopeRead {
  const tokens = tokenize(args, ADOPT_VALUE_FLAGS)
  const scopes: { kind: "domain" | "target"; flag: string; value: string }[] = []
  for (const { kind, flag, name } of SCOPE_FLAGS) {
    const at = tokens.findIndex((token) => token.kind === "flag" && token.text === flag)
    if (at < 0) continue
    const value = tokens[at + 1]
    if (value === undefined || value.kind !== "value") {
      return {
        ok: false,
        error:
          `REFUSED: the skill was not taken: the flag ${flag} carries no value.\n` +
          `  The flag was: ${flag}\n` +
          `  The way out: rizzstructions adopt <path-to-SKILL.md> ${flag} <value>.`,
      }
    }
    if (value.text === "") {
      return {
        ok: false,
        error:
          `REFUSED: the skill was not taken: the ${name} is empty.\n` +
          `  The ${name} was: ""\n` +
          `  The way out: rizzstructions adopt <path-to-SKILL.md> ${flag} <value>.`,
      }
    }
    scopes.push({ kind, flag, value: value.text })
  }
  if (scopes.length > 1) {
    const flags = scopes.map((scope) => `${scope.flag} "${scope.value}"`).join(" and ")
    return {
      ok: false,
      error:
        `REFUSED: the skill was not taken: it needs one scope.\n` +
        `  The flags were: ${flags}\n` +
        "  The way out: give one scope: --domain <domain>, or --target <target>.",
    }
  }
  const scope = scopes[0]
  if (!scope) return { ok: true, scope: { kind: "general" } }
  if (scope.kind === "domain") {
    if (!registry.domains?.[scope.value]) {
      const domains = Object.keys(registry.domains ?? {})
      return {
        ok: false,
        error:
          `REFUSED: the skill was not taken: the domain is not a domain of the registry.\n` +
          `  The domain was: "${scope.value}"\n` +
          `  The domains of the registry: ${domains.length > 0 ? domains.join(", ") : "(none)"}\n` +
          "  The way out: rizzstructions adopt <path-to-SKILL.md> --domain <domain>.",
      }
    }
    return { ok: true, scope: { kind: "domain", owner: scope.value } }
  }
  if (!registry.targets?.[scope.value]) {
    const targets = Object.keys(registry.targets ?? {})
    return {
      ok: false,
      error:
        `REFUSED: the skill was not taken: the project handbook is not a project handbook of the registry.\n` +
        `  The project handbook was: "${scope.value}"\n` +
        `  The project handbooks of the registry: ${targets.length > 0 ? targets.join(", ") : "(none)"}\n` +
        "  The way out: rizzstructions adopt <path-to-SKILL.md> --target <target>.",
    }
  }
  return { ok: true, scope: { kind: "target", owner: scope.value, role: "develop" } }
}

/** The name of the scope, as the answer of the command names it. */
export function scopeName(scope: SkillScope): string {
  if (scope.kind === "general") return "general"
  return `${scope.kind}:${scope.owner}`
}

/**
 * Whether the id is taken in the playbook.
 *
 * An id is taken when the registry knows it, when a body of that id lies somewhere on the
 * disk, or when a scope of the registry already lists it. A body without an entry would
 * make every later adoption of the same skill refuse it as taken.
 */
export function skillIdTaken(registry: TargetRegistry, configDir: string, id: string): boolean {
  if (registry.skills?.[id]) return true
  for (const path of allSkillFilePaths(configDir, id)) {
    if (existsSync(path)) return true
  }
  if (registry.general?.skills?.includes(id)) return true
  if (registry.general?.alwaysSkills?.includes(id)) return true
  for (const spec of Object.values(registry.targets ?? {})) {
    if (spec.skills?.includes(id)) return true
    if (spec.scopes?.develop?.skills?.includes(id)) return true
    if (spec.scopes?.use?.skills?.includes(id)) return true
  }
  for (const spec of Object.values(registry.domains ?? {})) {
    if (spec.skills?.includes(id)) return true
  }
  return false
}

/**
 * The registry with the skill in the list of its scope.
 *
 * The scope says which list of the registry names the skill: the skills of the general
 * layer, the skills of the domain or the skills the project handbook develops.
 */
export function registryWithSkill(
  registry: TargetRegistry,
  scope: SkillScope,
  id: string,
  entry: SkillRegistryEntry,
): TargetRegistry {
  const skills = { ...registry.skills, [id]: entry }
  if (scope.kind === "domain") {
    const owner = scope.owner
    const spec = registry.domains?.[owner]
    return {
      ...registry,
      skills,
      domains: { ...registry.domains, [owner]: { ...spec, skills: [...(spec?.skills ?? []), id] } },
    }
  }
  if (scope.kind === "target") {
    const owner = scope.owner
    const spec = registry.targets?.[owner]
    const develop = spec?.scopes?.develop
    const target = develop
      ? {
          ...spec,
          scopes: {
            ...spec?.scopes,
            // When develop has no list of its own, seed it from the older flat list so those skills keep counting.
            develop: { ...develop, skills: [...(develop.skills ?? spec?.skills ?? []), id] },
          },
        }
      : { ...spec, skills: [...(spec?.skills ?? []), id] }
    return { ...registry, skills, targets: { ...registry.targets, [owner]: target } }
  }
  return {
    ...registry,
    skills,
    general: { ...registry.general, skills: [...(registry.general?.skills ?? []), id] },
  }
}

/** The registry without the skill: neither an entry nor a scope names it any more. */
export function registryWithoutSkill(registry: TargetRegistry, id: string): TargetRegistry {
  const others = (named: readonly string[]): string[] => named.filter((skill) => skill !== id)
  const without = <T extends { readonly skills?: readonly string[] }>(owner: T): T =>
    owner.skills ? { ...owner, skills: others(owner.skills) } : owner
  const inEach = <T>(owners: Readonly<Record<string, T>>, change: (owner: T) => T): Record<string, T> =>
    Object.fromEntries(Object.entries(owners).map(([name, owner]) => [name, change(owner)]))

  const { general, targets, domains, skills } = registry
  const { alwaysSkills } = general ?? {}
  return {
    ...registry,
    ...(general && { general: { ...without(general), ...(alwaysSkills && { alwaysSkills: others(alwaysSkills) }) } }),
    ...(targets && {
      targets: inEach(targets, (target) => ({
        ...without(target),
        ...(target.scopes && { scopes: inEach({ ...target.scopes }, without) }),
      })),
    }),
    ...(domains && { domains: inEach(domains, without) }),
    ...(skills && { skills: Object.fromEntries(Object.entries(skills).filter(([known]) => known !== id)) }),
  }
}
