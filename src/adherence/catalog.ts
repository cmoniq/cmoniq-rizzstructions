/**
 * Catalog of loaded rizzes (playbook and compiled rizzplay store) for adherence evaluation (SRQ-RIZ-086).
 *
 * Maps every loaded rizz to the canonical delivery identifier that session histories record,
 * alongside any valid `followUpCheck` condition and whether the rizz declares a work-condition `until`.
 */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { companionAdherenceSpecs } from "../companions/companion-catalogue.js"
import { refusalOfFollowUpCheck, refusalOfSituationCheck } from "../core/prompt-conditions.js"
import type { FollowUpCheck, SituationCheck } from "../core/prompt.js"
import { listRizzplayFiles, readStoredRizzplay } from "../rizzplays/store.js"
import type { InjectionDelivery, InjectionStepRecord } from "../service/history-protocol.js"
import { normalizeDomain, normalizeTargetScopes, readTargetRegistry } from "../targets/registry.js"
import type { TargetInstructionSpec, TargetRegistry } from "../targets/types.js"

/** Where a loaded rizz specification comes from. */
export type AdherenceRizzSource = "playbook" | "rizzplay" | "builtin"

/** What adherence evaluation needs to know about one loaded rizz. */
export interface AdherenceRizzSpec {
  readonly id: string
  readonly source: AdherenceRizzSource
  readonly followUpCheck?: FollowUpCheck
  /** Alternative follow-up checks (satisfied when any check matches), used for built-in prompts supporting both MCP and CLI calls. */
  readonly followUpChecks?: readonly FollowUpCheck[]
  readonly situationCheck?: SituationCheck
  readonly hasWorkUntil: boolean
}

/** Built-in live-state prompts contributed across the companion policy boundary (`SRQ-RIZ-086`). */
export const BUILTIN_ADHERENCE_SPECS: readonly AdherenceRizzSpec[] = companionAdherenceSpecs()

/**
 * Canonical rizz identifier behind a history delivery or transition id.
 *
 * Playbook skills record per-form ids (`skill:<id>:full`, `skill:<id>:brief`, `skill:<id>:terraform`);
 * every other rizz records its canonical rule id directly (matching Studio's mix model).
 */
export function canonicalRizzId(deliveryId: string): string {
  if (!deliveryId.startsWith("skill:")) return deliveryId
  const parts = deliveryId.split(":")
  return parts.length >= 2 ? `${parts[0]}:${parts[1]}` : deliveryId
}

/**
 * Whether a recorded delivery entry counts as an actual non-withdrawal emission that opens an
 * adherence follow-up window (`full`, `brief`, or `nudge`; excludes `notice` / `withdrawal`).
 */
export function isCountedAdherenceDelivery(delivery: InjectionDelivery): boolean {
  return (
    delivery.reason !== "withdrawal" &&
    (delivery.form === "full" || delivery.form === "brief" || delivery.form === "nudge")
  )
}

/**
 * Actual emission timestamp (UTC epoch ms) for one delivery under the `t-b75ef8` recording
 * contract, falling back to `record.emittedAt` and then `record.at` for legacy records.
 */
export function deliveryEmissionTimeOf(
  delivery: InjectionDelivery,
  record: Pick<InjectionStepRecord, "at" | "emittedAt">,
): number {
  return delivery.emittedAt ?? record.emittedAt ?? record.at
}

/** Whether an `until` value is a work-condition object (not `step-end`, `turn-end`, or `scope-end`). */
export function isWorkConditionUntil(until: unknown): boolean {
  return until !== null && typeof until === "object" && !Array.isArray(until)
}

/** Return `followUpCheck` only when valid, so broken external rizzplays never crash or match everything. */
function validFollowUpCheck(candidate: unknown): FollowUpCheck | undefined {
  if (candidate === undefined) return undefined
  return refusalOfFollowUpCheck(candidate, "") === undefined ? (candidate as FollowUpCheck) : undefined
}

/** Return valid alternative `followUpChecks` when present and non-empty. */
function validFollowUpChecks(candidate: unknown): readonly FollowUpCheck[] | undefined {
  if (!Array.isArray(candidate) || candidate.length === 0) return undefined
  const checks = candidate.map(validFollowUpCheck).filter((entry): entry is FollowUpCheck => entry !== undefined)
  return checks.length > 0 ? checks : undefined
}

/** Return `situationCheck` only when valid and paired with a valid `followUpCheck` or `followUpChecks`. */
function validSituationCheck(
  candidate: unknown,
  followUpCheck: FollowUpCheck | undefined,
  followUpChecks?: readonly FollowUpCheck[],
): SituationCheck | undefined {
  if (candidate === undefined || (followUpCheck === undefined && (followUpChecks?.length ?? 0) === 0)) return undefined
  const anchor = followUpCheck ?? followUpChecks?.[0]
  return refusalOfSituationCheck(candidate, anchor, "") === undefined ? (candidate as SituationCheck) : undefined
}

function addInstructionSpecs(
  catalog: Map<string, AdherenceRizzSpec>,
  instructions: readonly TargetInstructionSpec[] | undefined,
  idOf: (instruction: TargetInstructionSpec) => string,
): void {
  for (const instruction of instructions ?? []) {
    if (!instruction.id?.trim()) continue
    const id = idOf(instruction)
    const followUpCheck = validFollowUpCheck(instruction.followUpCheck)
    const situationCheck = validSituationCheck(instruction.situationCheck, followUpCheck)
    catalog.set(id, {
      id,
      source: "playbook",
      ...(followUpCheck ? { followUpCheck } : {}),
      ...(situationCheck ? { situationCheck } : {}),
      hasWorkUntil: isWorkConditionUntil(instruction.until),
    })
  }
}

function mergeRizzplaySpec(
  catalog: Map<string, AdherenceRizzSpec>,
  id: string,
  followUpCheck: FollowUpCheck | undefined,
  followUpChecks: readonly FollowUpCheck[] | undefined,
  situationCheck: SituationCheck | undefined,
  hasWorkUntil: boolean,
): void {
  const existing = catalog.get(id)
  if (!existing) {
    catalog.set(id, {
      id,
      source: "rizzplay",
      ...(followUpCheck ? { followUpCheck } : {}),
      ...(followUpChecks ? { followUpChecks } : {}),
      ...(situationCheck ? { situationCheck } : {}),
      hasWorkUntil,
    })
    return
  }
  const mergedCheck = existing.followUpCheck ?? followUpCheck
  const mergedChecks = existing.followUpChecks ?? followUpChecks
  const mergedSituation = existing.situationCheck ?? situationCheck
  catalog.set(id, {
    id,
    source: existing.source,
    ...(mergedCheck ? { followUpCheck: mergedCheck } : {}),
    ...(mergedChecks ? { followUpChecks: mergedChecks } : {}),
    ...(mergedSituation ? { situationCheck: mergedSituation } : {}),
    hasWorkUntil: existing.hasWorkUntil || hasWorkUntil,
  })
}

function loadPlaybookSpecs(
  registry: TargetRegistry,
  catalog: Map<string, AdherenceRizzSpec>,
  rizzplaySkillIds: ReadonlySet<string>,
): void {
  for (const reminder of registry.general?.reminders ?? []) {
    if (!reminder.id?.trim()) continue
    const id = `reminder:${reminder.id}`
    const followUpCheck = validFollowUpCheck(reminder.followUpCheck)
    const situationCheck = validSituationCheck(reminder.situationCheck, followUpCheck)
    catalog.set(id, {
      id,
      source: "playbook",
      ...(followUpCheck ? { followUpCheck } : {}),
      ...(situationCheck ? { situationCheck } : {}),
      hasWorkUntil: false,
    })
  }
  addInstructionSpecs(catalog, registry.general?.conditionalInstructions, (ci) => `general:${ci.id}`)

  for (const [skillId, entry] of Object.entries(registry.skills ?? {})) {
    const id = `skill:${skillId}`
    const followUpCheck = validFollowUpCheck(entry.followUpCheck)
    const situationCheck = validSituationCheck(entry.situationCheck, followUpCheck)
    catalog.set(id, {
      id,
      source: "playbook",
      ...(followUpCheck ? { followUpCheck } : {}),
      ...(situationCheck ? { situationCheck } : {}),
      hasWorkUntil: false,
    })
  }

  const addScopeSkillIds = (skills: readonly string[] | undefined): void => {
    for (const skillId of skills ?? []) {
      const trimmed = skillId.trim()
      if (!trimmed || rizzplaySkillIds.has(trimmed)) continue
      const id = `skill:${trimmed}`
      if (!catalog.has(id)) {
        catalog.set(id, { id, source: "playbook", hasWorkUntil: false })
      }
    }
  }

  addScopeSkillIds(registry.general?.alwaysSkills)
  addScopeSkillIds(registry.general?.skills)

  for (const [targetId, spec] of Object.entries(registry.targets ?? {})) {
    const scopes = normalizeTargetScopes(spec)
    if (scopes.develop.rules) {
      catalog.set(`rule:target:${targetId}`, { id: `rule:target:${targetId}`, source: "playbook", hasWorkUntil: false })
    }
    if (scopes.use?.rules) {
      catalog.set(`rule:use:${targetId}`, { id: `rule:use:${targetId}`, source: "playbook", hasWorkUntil: false })
    }
    addScopeSkillIds(scopes.develop.skills)
    addScopeSkillIds(scopes.use?.skills)
    addInstructionSpecs(catalog, scopes.develop.conditionalInstructions, (ci) => `${targetId}:${ci.id}`)
    addInstructionSpecs(catalog, scopes.use?.conditionalInstructions, (ci) => `${targetId}:use:${ci.id}`)
  }

  for (const [domainId, spec] of Object.entries(registry.domains ?? {})) {
    const domain = normalizeDomain(spec)
    if (domain.rules) {
      catalog.set(`rule:domain:${domainId}`, { id: `rule:domain:${domainId}`, source: "playbook", hasWorkUntil: false })
    }
    addScopeSkillIds(domain.skills)
    addInstructionSpecs(catalog, domain.conditionalInstructions, (ci) => `domain:${domainId}:${ci.id}`)
  }
}

/** Load every rizz declared in the playbook and in the compiled rizzplay store. */
export function loadAdherenceCatalog(options: {
  readonly configDir?: string
  readonly env?: NodeJS.ProcessEnv
} = {}): Map<string, AdherenceRizzSpec> {
  const env = options.env ?? process.env
  const catalog = new Map<string, AdherenceRizzSpec>()
  const rizzplaySkillIds = new Set<string>()

  for (const path of listRizzplayFiles(env)) {
    const stored = readStoredRizzplay(path)
    if (!stored?.rizzplay) continue
    for (const skill of stored.rizzplay.skills ?? []) {
      rizzplaySkillIds.add(skill.id)
      const followUpCheck = validFollowUpCheck(skill.followUpCheck)
      const followUpChecks = validFollowUpChecks(skill.followUpChecks)
      mergeRizzplaySpec(
        catalog,
        `rizzplay:${stored.tool}:skill:${skill.id}`,
        followUpCheck,
        followUpChecks,
        validSituationCheck(skill.situationCheck, followUpCheck, followUpChecks),
        false,
      )
    }
    for (const reminder of stored.rizzplay.reminders ?? []) {
      const followUpCheck = validFollowUpCheck(reminder.followUpCheck)
      const followUpChecks = validFollowUpChecks(reminder.followUpChecks)
      mergeRizzplaySpec(
        catalog,
        `rizzplay:${stored.tool}:reminder:${reminder.id}`,
        followUpCheck,
        followUpChecks,
        validSituationCheck(reminder.situationCheck, followUpCheck, followUpChecks),
        isWorkConditionUntil(reminder.until),
      )
    }
    for (const instruction of stored.rizzplay.conditionalInstructions ?? []) {
      const followUpCheck = validFollowUpCheck(instruction.followUpCheck)
      const followUpChecks = validFollowUpChecks(instruction.followUpChecks)
      mergeRizzplaySpec(
        catalog,
        `rizzplay:${stored.tool}:instruction:${instruction.id}`,
        followUpCheck,
        followUpChecks,
        validSituationCheck(instruction.situationCheck, followUpCheck, followUpChecks),
        isWorkConditionUntil(instruction.until),
      )
    }
    for (const contribution of stored.rizzplay.contributions ?? []) {
      const followUpCheck = validFollowUpCheck(contribution.followUpCheck)
      const followUpChecks = validFollowUpChecks(contribution.followUpChecks ?? contribution.settledBy)
      mergeRizzplaySpec(
        catalog,
        contribution.wireId ?? contribution.ref,
        followUpCheck,
        followUpChecks,
        validSituationCheck(contribution.situationCheck, followUpCheck, followUpChecks),
        false,
      )
    }
  }

  if (options.configDir && existsSync(join(options.configDir, "targets.json"))) {
    try {
      const registry = readTargetRegistry(options.configDir)
      if (registry) loadPlaybookSpecs(registry, catalog, rizzplaySkillIds)
    } catch {
      // Unreadable playbook leaves rizzplay specs intact; history-only rizzes remain reported as unmeasurable.
    }
  }

  for (const builtin of BUILTIN_ADHERENCE_SPECS) {
    if (!catalog.has(builtin.id)) catalog.set(builtin.id, builtin)
  }

  return catalog
}

/**
 * Load generic `canonicalRef -> wireId` aliases from compiled rizzplay `contributions[]`.
 *
 * Allows both historical stable `wireId` deliveries and canonical `<owner>/<id>` deliveries
 * to resolve to the same owner-declared `followUpChecks` without any companion-specific branch.
 */
export function loadAdherenceContributionAliases(
  env: NodeJS.ProcessEnv = process.env,
): Map<string, string> {
  const aliases = new Map<string, string>()
  for (const path of listRizzplayFiles(env)) {
    const stored = readStoredRizzplay(path)
    if (!stored?.rizzplay) continue
    for (const contribution of stored.rizzplay.contributions ?? []) {
      if (contribution.wireId && contribution.wireId !== contribution.ref) {
        aliases.set(contribution.ref, contribution.wireId)
      }
    }
  }
  return aliases
}
