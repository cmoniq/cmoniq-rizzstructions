/**
 * The validation of the registry of the project handbooks.
 *
 * The studio edits a file that the agent reads: a registry with a broken set in it is
 * worse than no registry at all, because the agent then carries a rule that no one
 * meant. The rules of the shape live here, apart from the traffic of the studio, and
 * they are the same rules whether the studio writes the file or only shows it.
 */
import { validatePromptForms } from "../core/prompt.js"
import { rizzplaySkillIds } from "../rizzplays/governed-prompts.js"
import { abilitiesOfRegistry } from "../service/focus.js"
import { declaredScopes } from "../skills/declared-scopes.js"
import type { SkillScope } from "../skills/types.js"
import type { TargetMatchHints, TargetRegistry, TargetSpec } from "../targets/types.js"
import {
  VALID_PRIORITIES,
  validateFormPlaybookPaths,
  validateInstructions,
  validateNoPlaybookPaths,
} from "./validate-instructions.js"

const VALID_COLOURS = new Set(["info", "error", "warning", "success", "accent", "base"])

/** Optional context for registry validation (used to resolve compiled rizzplay skills). */
export interface RegistryValidationOptions {
  /** Explicit local skill ids from compiled rizzplays; overrides reading from `env`. */
  readonly rizzplaySkills?: readonly string[]
  /** Environment used to locate compiled rizzplays when `rizzplaySkills` is omitted. */
  readonly env?: NodeJS.ProcessEnv
}

export function validateRegistryForSave(
  raw: unknown,
  options?: RegistryValidationOptions,
): { ok: true; registry: TargetRegistry } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Registry must be a JSON object." }
  }
  const reg = raw as TargetRegistry
  if (reg.general?.reminders) {
    if (!Array.isArray(reg.general.reminders)) return { ok: false, error: "general.reminders must be an array." }
    for (const r of reg.general.reminders) {
      if (!r || typeof r !== "object") return { ok: false, error: "Each general reminder must be an object." }
      if (!r.title?.trim()) return { ok: false, error: `General reminder "${r.id ?? "(unnamed)"}" is missing a title.` }
      if (r.enabled !== false) {
        const missing = validatePromptForms(r.forms)
        if (missing.length > 0) {
          return {
            ok: false,
            error: `Enabled reminder "${r.title}" is missing required form(s): ${missing.join(", ")}.`,
          }
        }
        const pathError = validateFormPlaybookPaths(r.forms, `reminder "${r.title}"`)
        if (pathError) return { ok: false, error: pathError }
      }
    }
  }
  if (reg.general?.conditionalInstructions) {
    const generalInstructionError = validateInstructions(reg.general.conditionalInstructions, "general")
    if (generalInstructionError) return { ok: false, error: generalInstructionError }
  }
  for (const list of ["alwaysSkills", "skills"] as const) {
    if (reg.general?.[list] !== undefined && !Array.isArray(reg.general[list])) {
      return { ok: false, error: `general.${list} must be an array.` }
    }
  }
  if (reg.targets) {
    if (typeof reg.targets !== "object" || Array.isArray(reg.targets)) {
      return { ok: false, error: "targets must be an object map." }
    }
    for (const [id, spec] of Object.entries(reg.targets)) {
      if (!/^[a-z0-9][a-z0-9_-]*$/i.test(id)) {
        return { ok: false, error: `Invalid target id "${id}".` }
      }
      if (spec.colour && !VALID_COLOURS.has(spec.colour)) {
        return { ok: false, error: `Invalid colour "${spec.colour}" on target "${id}".` }
      }
      if (spec.rules !== undefined) {
        const ruleFormError = validateRuleForms(spec.rulesBrief, spec.rulesNudge, `target "${id}"`)
        if (ruleFormError) return { ok: false, error: ruleFormError }
      }
      if (spec.skills !== undefined && !Array.isArray(spec.skills)) {
        return { ok: false, error: `The skills of the project handbook "${id}" must be an array.` }
      }
      const instructionError = validateInstructions(spec.conditionalInstructions, id)
      if (instructionError) return { ok: false, error: instructionError }
      const scopeError = validateScopes(spec, id) ?? validateCallHints(spec.match, `the project handbook "${id}"`)
      if (scopeError) return { ok: false, error: scopeError }
      const domainError = validateDomainNames(spec.domains, id, reg.domains)
      if (domainError) return { ok: false, error: domainError }
    }
  }
  if (reg.domains) {
    if (typeof reg.domains !== "object" || Array.isArray(reg.domains)) {
      return { ok: false, error: "domains must be an object map." }
    }
    for (const [id, spec] of Object.entries(reg.domains)) {
      if (!/^[a-z0-9][a-z0-9_-]*$/i.test(id)) {
        return { ok: false, error: `Invalid domain id "${id}".` }
      }
      if (spec.rules !== undefined) {
        if (typeof spec.rules !== "string") {
          return { ok: false, error: `The rules of the domain "${id}" must be a path.` }
        }
        const ruleFormError = validateRuleForms(spec.rulesBrief, spec.rulesNudge, `domain "${id}"`)
        if (ruleFormError) return { ok: false, error: ruleFormError }
      }
      if (spec.skills !== undefined && !Array.isArray(spec.skills)) {
        return { ok: false, error: `The skills of the domain "${id}" must be an array.` }
      }
      if (spec.match !== undefined && (!spec.match || typeof spec.match !== "object" || Array.isArray(spec.match))) {
        return { ok: false, error: `The match of the domain "${id}" must be an object.` }
      }
      const hintError = validateCallHints(spec.match, `the domain "${id}"`)
      if (hintError) return { ok: false, error: hintError }
      const instructionError = validateInstructions(spec.conditionalInstructions, id)
      if (instructionError) return { ok: false, error: instructionError }
    }
  }
  const attentionError = validateAttentionSettings(reg.attention)
  if (attentionError) return { ok: false, error: attentionError }
  const skillError = validateSkillEntries(reg.skills)
  if (skillError) return { ok: false, error: skillError }
  const namedSkillError = validateNamedSkills(reg, options)
  if (namedSkillError) return { ok: false, error: namedSkillError }
  const focusProfileError = validateFocusProfiles(reg, options)
  if (focusProfileError) return { ok: false, error: focusProfileError }
  return { ok: true, registry: reg }
}

/** The ids of the skills that the compiled rizzplays bring along. */
function rizzplaySkillsOf(options: RegistryValidationOptions | undefined): readonly string[] {
  return options?.rizzplaySkills ?? rizzplaySkillIds(options?.env ?? process.env)
}

/**
 * Check the named focus profiles of the registry.
 *
 * Every focus profile must carry a non-empty list of valid abilities registered in the playbook
 * registry or in the compiled rizzplays loaded by rizzstructions.
 */
function validateFocusProfiles(
  registry: TargetRegistry,
  options?: RegistryValidationOptions,
): string | undefined {
  const profiles = registry.focusProfiles
  if (profiles === undefined) return undefined
  if (!profiles || typeof profiles !== "object" || Array.isArray(profiles)) {
    return "focusProfiles must be an object map."
  }
  const validAbilities = new Set(abilitiesOfRegistry(registry, rizzplaySkillsOf(options)))
  for (const [name, list] of Object.entries(profiles)) {
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(name)) {
      return `Invalid focus profile id "${name}".`
    }
    if (!Array.isArray(list)) {
      return `The focus profile "${name}" must be an array of abilities.`
    }
    if (list.length === 0) {
      return `The focus profile "${name}" must not be empty.`
    }
    for (const ability of list) {
      if (typeof ability !== "string" || !ability.trim()) {
        return `The focus profile "${name}" must contain non-empty ability names.`
      }
      if (!validAbilities.has(ability)) {
        return `The focus profile "${name}" names the unknown ability "${ability}".`
      }
    }
  }
  return undefined
}

/**
 * Check the entries the registry holds about the skills.
 *
 * The entry describes how the skill is served: its priority against the other skills, the
 * conditions under which it is needed now and the two forms that the full skill does not
 * answer. A broken entry would make the scheduler pace a skill nobody can serve.
 */
function validateSkillEntries(skills: TargetRegistry["skills"]): string | undefined {
  if (skills === undefined) return undefined
  if (typeof skills !== "object" || Array.isArray(skills)) {
    return "skills must be an object map."
  }
  for (const [id, entry] of Object.entries(skills)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return `The skill "${id}" must be an object.`
    }
    if (entry.priority !== undefined && !VALID_PRIORITIES.has(entry.priority)) {
      return `Invalid priority "${entry.priority}" on the skill "${id}".`
    }
    if (typeof entry.brief !== "string" || !entry.brief.trim()) {
      return `The brief of the skill "${id}" must be a non-empty text.`
    }
    const briefPathError = validateNoPlaybookPaths(entry.brief, `brief of skill "${id}"`)
    if (briefPathError) return briefPathError
    if (typeof entry.nudge !== "string" || !entry.nudge.trim()) {
      return `The nudge of the skill "${id}" must be a non-empty text.`
    }
    const nudgePathError = validateNoPlaybookPaths(entry.nudge, `nudge of skill "${id}"`)
    if (nudgePathError) return nudgePathError
    if (entry.triggers === undefined) continue
    if (!Array.isArray(entry.triggers)) {
      return `The triggers of the skill "${id}" must be an array.`
    }
    for (const trigger of entry.triggers) {
      const error = validateSkillTrigger(trigger, id)
      if (error) return error
    }
  }
  return undefined
}

/**
 * Check that every skill a scope names has the entry that holds its brief and its nudge.
 *
 * Without the entry the skill has its full form alone, and every session of the scope has to go
 * without it (SRQ-RIZ-044). A skill of a compiled rizzplay brings its three forms along.
 */
function validateNamedSkills(
  registry: TargetRegistry,
  options: RegistryValidationOptions | undefined,
): string | undefined {
  const withoutEntry = [...declaredScopes(registry)].filter(([id]) => !registry.skills?.[id])
  if (withoutEntry.length === 0) return undefined
  const ofRizzplays = new Set(rizzplaySkillsOf(options))
  const gap = withoutEntry.find(([id]) => !ofRizzplays.has(id))
  if (!gap) return undefined
  const [id, [scope]] = gap
  return `The skill "${id}" of ${nameOfScope(scope)} has no entry in skills: its brief and its nudge are missing.`
}

/** The scope as the refusals of the registry name it. */
function nameOfScope(scope: SkillScope): string {
  if (scope.kind === "general") return "the general layer"
  if (scope.kind === "domain") return `the domain "${scope.owner}"`
  return `the ${scope.role ?? "develop"} scope of the project handbook "${scope.owner}"`
}

/** Check one trigger of a skill: the conditions under which the full skill is needed now. */
function validateSkillTrigger(trigger: unknown, id: string): string | undefined {
  if (!trigger || typeof trigger !== "object" || Array.isArray(trigger)) {
    return `Each trigger of the skill "${id}" must be an object.`
  }
  const conditions = trigger as Record<string, unknown>
  for (const key of ["tools", "pathContains"]) {
    const value = conditions[key]
    if (value === undefined) continue
    if (!Array.isArray(value) || value.some((word) => typeof word !== "string")) {
      return `The ${key} of a trigger of the skill "${id}" must be a list of words.`
    }
  }
  for (const key of ["commandMatches", "outputMatches", "promptMatches"]) {
    const value = conditions[key]
    if (value === undefined) continue
    if (typeof value !== "string") {
      return `The ${key} of a trigger of the skill "${id}" must be a pattern.`
    }
  }
  return undefined
}

/**
 * Check the domains a project handbook carries along.
 *
 * A project handbook may only carry a domain that the registry declares: a domain that is not declared
 * would be an overlay that nothing can activate, and the reader of the file would not know
 * what it is.
 */
function validateDomainNames(
  domains: TargetSpec["domains"],
  targetId: string,
  declared: TargetRegistry["domains"],
): string | undefined {
  if (domains === undefined) return undefined
  if (!Array.isArray(domains)) {
    return `The domains of the project handbook "${targetId}" must be an array.`
  }
  for (const id of domains) {
    if (typeof id !== "string") {
      return `The domains of the project handbook "${targetId}" must be names.`
    }
    if (!declared || !(id in declared)) {
      return `The project handbook "${targetId}" carries the unknown domain "${id}".`
    }
  }
  return undefined
}

/**
 * Check the `develop` and `use` scopes of a target.
 *
 * A scope names the rules file, the skills, the conditional instructions and the MCP servers it carries; a
 * scope that names one of them must name it in the shape the loader expects.
 */
function validateScopes(spec: TargetSpec, id: string): string | undefined {
  const scopes = spec.scopes
  if (!scopes) return undefined
  if (typeof scopes !== "object" || Array.isArray(scopes)) {
    return `The scopes of the project handbook "${id}" must be an object.`
  }
  for (const kind of ["develop", "use"] as const) {
    const scope = scopes[kind]
    if (scope === undefined) continue
    if (!scope || typeof scope !== "object" || Array.isArray(scope)) {
      return `The ${kind} scope of the project handbook "${id}" must be an object.`
    }
    if (scope.rules !== undefined) {
      if (typeof scope.rules !== "string") {
        return `The rules of the ${kind} scope of the project handbook "${id}" must be a path.`
      }
      const ruleFormError = validateRuleForms(
        scope.rulesBrief,
        scope.rulesNudge,
        `${kind} scope of target "${id}"`,
      )
      if (ruleFormError) return ruleFormError
    }
    for (const list of ["skills", "conditionalInstructions", "mcpServers"] as const) {
      const value = scope[list]
      if (value !== undefined && !Array.isArray(value)) {
        return `The ${list} of the ${kind} scope of the project handbook "${id}" must be an array.`
      }
    }
    if (scope.match !== undefined && (!scope.match || typeof scope.match !== "object" || Array.isArray(scope.match))) {
      return `The match of the ${kind} scope of the project handbook "${id}" must be an object.`
    }
    const hintError = validateCallHints(scope.match, `the ${kind} scope of the project handbook "${id}"`, kind === "use")
    if (hintError) return hintError
    const instructionError = validateInstructions(scope.conditionalInstructions, `${id}:${kind}`)
    if (instructionError) return instructionError
  }
  return undefined
}

/** Check the hints that only a tool call answers to: a usage manual names them, and it names them in lists. */
function validateCallHints(match: TargetMatchHints | undefined, place: string, ofManual = false): string | undefined {
  for (const hint of ["commands", "mcpServers"] as const) {
    const names: unknown = match?.[hint]
    if (names === undefined) continue
    if (!ofManual) {
      return (
        `Only the use scope of a project may name commands or mcpServers in its match, because tool calls select usage manuals. ` +
        `The match of ${place} names ${hint}. The way out: move them to scopes.use.match.`
      )
    }
    if (!Array.isArray(names) || names.some((name) => typeof name !== "string" || !name.trim())) {
      return `The ${hint} in the match of ${place} must be a list of names, for example "${hint}": ["name"].`
    }
  }
  return undefined
}

/** Validate optional `attention` budget settings such as `heartbeatInterval`. */
function validateAttentionSettings(attention: TargetRegistry["attention"]): string | undefined {
  if (attention === undefined) return undefined
  if (!attention || typeof attention !== "object" || Array.isArray(attention)) {
    return "attention must be an object."
  }
  if (attention.heartbeatInterval !== undefined) {
    if (
      typeof attention.heartbeatInterval !== "number" ||
      !Number.isInteger(attention.heartbeatInterval) ||
      attention.heartbeatInterval < 1
    ) {
      return `attention.heartbeatInterval must be a positive integer (got ${JSON.stringify(attention.heartbeatInterval)}).`
    }
  }
  return undefined
}

/**
 * Validate that a scope or domain declaring a rules markdown file also defines its brief
 * and nudge forms explicitly (SRQ-RIZ-044).
 */
function validateRuleForms(
  brief: string | undefined,
  nudge: string | undefined,
  ownerLabel: string,
): string | undefined {
  const missing: string[] = []
  if (typeof brief !== "string" || !brief.trim()) missing.push("rulesBrief")
  if (typeof nudge !== "string" || !nudge.trim()) missing.push("rulesNudge")
  if (missing.length > 0) {
    return `Rules of ${ownerLabel} are missing required form(s): ${missing.join(", ")}.`
  }
  return (
    validateNoPlaybookPaths(brief, `rulesBrief of ${ownerLabel}`) ??
    validateNoPlaybookPaths(nudge, `rulesNudge of ${ownerLabel}`)
  )
}
