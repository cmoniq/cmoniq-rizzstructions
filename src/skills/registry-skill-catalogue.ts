import {
  PromptFormValidationError,
  type FollowUpCheck,
  type PromptPriority,
  type SituationCheck,
} from "../core/prompt.js"
import {
  refusalOfFollowUpCheck,
  refusalOfSituationCheck,
  refusalOfTriggers,
  SKILL_CONDITIONS,
} from "../core/prompt-conditions.js"
import { refusalOfSituation, waitForTriggers } from "../core/situation.js"
import type { ConditionalInstruction } from "../core/types.js"
import type { TargetRegistry } from "../targets/types.js"
import { declaredScopes } from "./declared-scopes.js"
import { readSkillBody, resolveSessionSkill, type SkillBody } from "./registry.js"
import { situationOf } from "./skill-list.js"
import {
  DEFAULT_SKILL_PRIORITY,
  type SessionSkill,
  type SkillRegistryEntry,
  type SkillScope,
  type SkillTrigger,
} from "./types.js"

/**
 * Stable compiled definitions for playbook registry skills.
 *
 * Separates immutable registry definitions (declared scopes in layer order, triggers, check
 * metadata, semantic lifetime, static trigger validation) from per-session facts (active scopes,
 * focus, work, joined/idle sets) while keeping `SKILL.md` body reads strictly lazy.
 */

/** Semantic lifetime of a skill, independent of whether it comes from the playbook or a rizzplay. */
export type SkillSemanticLifetime = "always-on" | "while-eligible" | "idle-prunable-skill"

/** Refusal metadata produced when a skill's definition or forms fail SRQ-RIZ-044 validation. */
export interface CompiledSkillRefusal {
  readonly id: string
  readonly cause: string
}

/** Result of lazily resolving one compiled registry skill for a selected scope. */
export type LazySkillResolution =
  | { readonly kind: "ok"; readonly skill: SessionSkill }
  | { readonly kind: "refused"; readonly refused: CompiledSkillRefusal }
  | { readonly kind: "missing-body" }

/** Stable compiled definition of one deduplicated registry skill across all scopes that name it. */
export interface CompiledRegistrySkill {
  readonly id: string
  readonly canonicalId: string
  readonly wireId: string
  readonly owner: "skills"
  readonly ability: string
  readonly priority: PromptPriority
  readonly situation?: string
  readonly triggers: readonly SkillTrigger[]
  readonly lifetime: SkillSemanticLifetime
  /** All scopes naming this skill, deduplicated in canonical layer order (`general -> target:develop -> target:use -> domain`). */
  readonly declaredScopes: readonly SkillScope[]
  readonly inGeneralAlways: boolean
  readonly inGeneralWaiting: boolean
  readonly followUpCheck?: FollowUpCheck
  readonly situationCheck?: SituationCheck
  /** Static validation error on triggers, situation, or check metadata; evaluated lazily when eligible. */
  readonly validationError?: string
  /** Normalized lazy engine instruction representation for unified catalogue inspection and future state-machine cutover. */
  readonly instruction: ConditionalInstruction
  /** Lazily read `SKILL.md` from the owning scope (falling back to general skill store). */
  readBody(scope: SkillScope): SkillBody | undefined
  /** Lazily read `SKILL.md`, validate triggers/forms, and return the resolved `SessionSkill` or refusal. */
  resolveForScope(scope: SkillScope): LazySkillResolution
}

/** Compiled registry-skill index separated from per-session facts. */
export interface CompiledRegistrySkillCatalogue {
  readonly configDir: string
  readonly registry: TargetRegistry | undefined
  readonly skills: ReadonlyMap<string, CompiledRegistrySkill>
  readonly declaredScopes: ReadonlyMap<string, readonly SkillScope[]>
  readonly generalAlwaysIds: readonly string[]
  readonly generalWaitingIds: readonly string[]
}

function validFollowUpCheck(entry: SkillRegistryEntry | undefined): FollowUpCheck | undefined {
  if (!entry?.followUpCheck) return undefined
  return refusalOfFollowUpCheck(entry.followUpCheck, "") === undefined ? entry.followUpCheck : undefined
}

function validSituationCheck(
  entry: SkillRegistryEntry | undefined,
  followUpCheck: FollowUpCheck | undefined,
): SituationCheck | undefined {
  if (!entry?.situationCheck || !followUpCheck) return undefined
  return refusalOfSituationCheck(entry.situationCheck, followUpCheck, "") === undefined
    ? entry.situationCheck
    : undefined
}

function lifetimeOfRegistrySkill(
  entry: SkillRegistryEntry | undefined,
  inGeneralAlways: boolean,
  inGeneralWaiting: boolean,
): SkillSemanticLifetime {
  const hasWaitingCondition =
    situationOf(entry) !== undefined ||
    (entry?.triggers?.length ?? 0) > 0 ||
    inGeneralWaiting
  if (hasWaitingCondition) return "idle-prunable-skill"
  return inGeneralAlways ? "always-on" : "while-eligible"
}

function readLazyBody(configDir: string, id: string, scope: SkillScope): SkillBody | undefined {
  return readSkillBody(configDir, id, scope) ?? readSkillBody(configDir, id, { kind: "general" })
}

function buildLazySkillInstruction(
  id: string,
  entry: SkillRegistryEntry | undefined,
  scopes: readonly SkillScope[],
  validationError: string | undefined,
  resolveForScope: (scope: SkillScope) => LazySkillResolution,
): ConditionalInstruction {
  const primaryScope = scopes[0] ?? ({ kind: "general" } as const)
  const priority = entry?.priority ?? DEFAULT_SKILL_PRIORITY
  const ability = `skill:${id}`
  const triggers = entry?.triggers ?? []
  const waiting =
    triggers.length > 0
      ? waitForTriggers(ability, triggers, `Follow the skill "${id}".`)
      : { ability, on: ["prompt", "tool.after", "compaction"] as const }

  return {
    id: ability,
    owner: "skills",
    label: id,
    purpose: entry?.situation ? `You need this skill when ${entry.situation}.` : `Playbook skill "${id}".`,
    scope:
      primaryScope.kind === "general"
        ? "general"
        : primaryScope.kind === "domain"
          ? `domain:${primaryScope.owner}`
          : primaryScope.role === "use"
            ? `target:${primaryScope.owner}:use`
            : `target:${primaryScope.owner}`,
    priority,
    ...waiting,
    render: () => {
      if (validationError) throw new Error(validationError)
      const resolved = resolveForScope(primaryScope)
      if (resolved.kind === "missing-body") return undefined
      if (resolved.kind === "refused") throw new Error(resolved.refused.cause)
      return { forms: resolved.skill.forms }
    },
  }
}

/**
 * Compile every playbook registry skill into a stable, deduplicated, lazy catalogue index.
 *
 * Multiple scopes naming the same skill produce exactly one `CompiledRegistrySkill` entry whose
 * `declaredScopes` preserves canonical layer order. No `SKILL.md` file is read during compilation.
 */
export function compileRegistrySkillCatalogue(
  registry: TargetRegistry | undefined,
  configDir: string,
): CompiledRegistrySkillCatalogue {
  const skills = new Map<string, CompiledRegistrySkill>()
  if (!registry) {
    return {
      configDir,
      registry,
      skills,
      declaredScopes: new Map(),
      generalAlwaysIds: [],
      generalWaitingIds: [],
    }
  }

  const declared = declaredScopes(registry)
  const generalAlwaysIds = [...new Set((registry.general?.alwaysSkills ?? []).filter(Boolean))]
  const generalWaitingIds = [...new Set((registry.general?.skills ?? []).filter(Boolean))]
  const generalAlwaysSet = new Set(generalAlwaysIds)
  const generalWaitingSet = new Set(generalWaitingIds)

  const allSkillIds = new Set<string>([
    ...Object.keys(registry.skills ?? {}),
    ...declared.keys(),
  ])

  for (const id of allSkillIds) {
    if (!id.trim()) continue
    const entry = registry.skills?.[id]
    const scopes = declared.get(id) ?? []
    const inGeneralAlways = generalAlwaysSet.has(id)
    const inGeneralWaiting = generalWaitingSet.has(id)
    const ownerLabel = `the skill "${id}"`
    const validationError =
      refusalOfTriggers(entry?.triggers, ownerLabel, SKILL_CONDITIONS) ??
      refusalOfSituation({ situation: entry?.situation, triggers: entry?.triggers }, ownerLabel) ??
      refusalOfFollowUpCheck(entry?.followUpCheck, ownerLabel) ??
      refusalOfSituationCheck(entry?.situationCheck, entry?.followUpCheck, ownerLabel)

    const followUpCheck = validFollowUpCheck(entry)
    const situationCheck = validSituationCheck(entry, followUpCheck)
    const readBody = (scope: SkillScope): SkillBody | undefined => readLazyBody(configDir, id, scope)
    const resolveForScope = (scope: SkillScope): LazySkillResolution => {
      const body = readBody(scope)
      if (!body) return { kind: "missing-body" }
      if (validationError) return { kind: "refused", refused: { id, cause: validationError } }
      try {
        return { kind: "ok", skill: resolveSessionSkill(id, entry, body) }
      } catch (error) {
        if (!(error instanceof PromptFormValidationError)) throw error
        return { kind: "refused", refused: { id, cause: error.message } }
      }
    }

    const instruction = buildLazySkillInstruction(id, entry, scopes, validationError, resolveForScope)
    const situation = situationOf(entry)
    skills.set(id, {
      id,
      canonicalId: `skill:${id}`,
      wireId: `skill:${id}:full`,
      owner: "skills",
      ability: `skill:${id}`,
      priority: entry?.priority ?? DEFAULT_SKILL_PRIORITY,
      ...(situation ? { situation } : {}),
      triggers: entry?.triggers ?? [],
      lifetime: lifetimeOfRegistrySkill(entry, inGeneralAlways, inGeneralWaiting),
      declaredScopes: scopes,
      inGeneralAlways,
      inGeneralWaiting,
      ...(followUpCheck ? { followUpCheck } : {}),
      ...(situationCheck ? { situationCheck } : {}),
      ...(validationError ? { validationError } : {}),
      instruction,
      readBody,
      resolveForScope,
    })
  }

  return {
    configDir,
    registry,
    skills,
    declaredScopes: declared,
    generalAlwaysIds,
    generalWaitingIds,
  }
}
