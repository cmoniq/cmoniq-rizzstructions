import { join } from "node:path"
import type { RizzplayContribution } from "@cmoniq/cmoniq-rizzler"
import { compileCompanionCatalogueEntries } from "../companions/companion-catalogue.js"
import { createCompactionPreservationInstruction } from "../conditional-instructions/compaction-preservation.js"
import { createMapConnectionInstructions } from "../conditional-instructions/map-connections.js"
import {
  createContributionInstruction,
  loadCompiledContributions,
  mergeContributionWithLegacyRule,
} from "../contributions/contribution-catalogue.js"
import type { ContributionStore } from "../contributions/contribution-store.js"
import { refusalOfFollowUpCheck, refusalOfSituationCheck } from "../core/prompt-conditions.js"
import type { FollowUpCheck, PromptPriority, SituationCheck } from "../core/prompt.js"
import type { ConditionalInstruction } from "../core/types.js"
import { refreshRizzplays } from "../rizzplays/refresh.js"
import { toolCatalogueEntries } from "../rizzplays/tool-prompts.js"
import {
  compileRegistrySkillCatalogue,
  type CompiledRegistrySkill,
  type CompiledRegistrySkillCatalogue,
} from "../skills/registry-skill-catalogue.js"
import { compileUnifiedSkillInstructions } from "../skills/unified-skill-instruction.js"
import type { SkillScope } from "../skills/types.js"
import { compileTargetInstructions } from "../targets/conditional-instructions.js"
import { normalizeDomain, normalizeTargetScopes } from "../targets/registry.js"
import { compileGeneralReminderPrompts } from "../targets/reminders.js"
import { compileRulePrompts } from "../targets/rules.js"
import type { GeneralReminderSpec, TargetInstructionSpec, TargetRegistry } from "../targets/types.js"

/**
 * Unified internal runtime catalogue compiling playbook content, governed rizzplays, registry
 * skills, and built-in renderers into one normalized representation per `(configDir, program)`.
 *
 * Separates stable compiled definitions from per-session facts, preserves wire IDs, owners,
 * source file references, check metadata, and per-IDE surfaces, and distinguishes semantic
 * lifetime from content source without duplicating delivery or expanding the public API.
 */

export type CatalogueContentSource = "playbook" | "rizzplay" | "builtin"

export type CatalogueKind =
  | "handbook"
  | "manual"
  | "domain"
  | "reminder"
  | "instruction"
  | "skill"
  | "contribution"
  | "builtin"

export type CatalogueLifetime =
  | "always-on"
  | "while-eligible"
  | "sticky-reminder"
  | "idle-prunable-skill"
  | "momentary"
  | "compaction-directive"

export type CatalogueDeliveryPath = "engine" | "skills"

export interface CatalogueEntry {
  readonly id: string
  readonly wireId: string
  readonly owner: string
  readonly contentSource: CatalogueContentSource
  readonly kind: CatalogueKind
  readonly lifetime: CatalogueLifetime
  readonly deliveryPath: CatalogueDeliveryPath
  readonly priority: PromptPriority
  readonly scope?: string
  readonly scopes?: readonly SkillScope[]
  readonly source?: string
  readonly governedBy?: string
  readonly surface?: string
  readonly ability?: string
  readonly followUpCheck?: FollowUpCheck
  readonly situationCheck?: SituationCheck
  readonly instruction: ConditionalInstruction
}

export interface RuntimeCatalogue {
  readonly configDir: string
  readonly program: string
  readonly machineEnv: readonly string[]
  readonly registry: TargetRegistry | undefined
  readonly entries: readonly CatalogueEntry[]
  readonly byId: ReadonlyMap<string, CatalogueEntry>
  /** Engine-delivered instructions grouped by owner (never contains `deliveryPath: "skills"` to avoid double delivery). */
  readonly byOwner: ReadonlyMap<string, readonly ConditionalInstruction[]>
  /** Stable compiled playbook registry skills, ready for session evaluation without reparsing `targets.json`. */
  readonly registrySkills: ReadonlyMap<string, CompiledRegistrySkill>
  readonly registrySkillCatalogue: CompiledRegistrySkillCatalogue
  /** Compiled generic contribution templates loaded from stored rizzplays, keyed by `<owner>/<id>`. */
  readonly compiledContributions: ReadonlyMap<string, RizzplayContribution>
}

export interface CompileRuntimeCatalogueOptions {
  readonly registry: TargetRegistry | undefined
  readonly configDir: string
  readonly machineEnv?: readonly string[]
  readonly env?: NodeJS.ProcessEnv
  readonly program?: string
  readonly contributionStore?: ContributionStore
}

function validChecks(spec: { readonly followUpCheck?: FollowUpCheck; readonly situationCheck?: SituationCheck } | undefined): {
  readonly followUpCheck?: FollowUpCheck
  readonly situationCheck?: SituationCheck
} {
  if (!spec?.followUpCheck) return {}
  if (refusalOfFollowUpCheck(spec.followUpCheck, "") !== undefined) return {}
  const followUpCheck = spec.followUpCheck
  const situationCheck =
    spec.situationCheck && refusalOfSituationCheck(spec.situationCheck, followUpCheck, "") === undefined
      ? spec.situationCheck
      : undefined
  return { followUpCheck, ...(situationCheck ? { situationCheck } : {}) }
}

function playbookInstructionSpecsById(registry: TargetRegistry): Map<string, TargetInstructionSpec> {
  const map = new Map<string, TargetInstructionSpec>()
  for (const ci of registry.general?.conditionalInstructions ?? []) map.set(`general:${ci.id}`, ci)
  for (const [targetId, spec] of Object.entries(registry.targets ?? {})) {
    const scopes = normalizeTargetScopes(spec)
    for (const ci of scopes.develop.conditionalInstructions) map.set(`${targetId}:${ci.id}`, ci)
    for (const ci of scopes.use?.conditionalInstructions ?? []) map.set(`${targetId}:use:${ci.id}`, ci)
  }
  for (const [domainId, spec] of Object.entries(registry.domains ?? {})) {
    for (const ci of normalizeDomain(spec).conditionalInstructions) map.set(`domain:${domainId}:${ci.id}`, ci)
  }
  return map
}

function playbookReminderSpecsById(registry: TargetRegistry): Map<string, GeneralReminderSpec> {
  const map = new Map<string, GeneralReminderSpec>()
  for (const reminder of registry.general?.reminders ?? []) map.set(`reminder:${reminder.id}`, reminder)
  return map
}

function kindOfScopeRule(id: string): "handbook" | "manual" | "domain" {
  if (id.startsWith("rule:use:")) return "manual"
  if (id.startsWith("rule:domain:")) return "domain"
  return "handbook"
}

/**
 * Compile handbooks, usage manuals, domains, general reminders, conditional instructions,
 * registry skills, governed rizzplays, and built-in renderers into one runtime catalogue.
 */
export async function compileRuntimeCatalogue(
  options: CompileRuntimeCatalogueOptions,
): Promise<RuntimeCatalogue> {
  const { registry, configDir } = options
  const machineEnv = options.machineEnv ?? []
  const env = options.env ?? process.env
  const program = options.program ?? ""

  const entries: CatalogueEntry[] = []
  const byOwnerMutable = new Map<string, ConditionalInstruction[]>()

  const addEngineEntry = (entry: CatalogueEntry): void => {
    entries.push(entry)
    const list = byOwnerMutable.get(entry.owner) ?? []
    list.push(entry.instruction)
    byOwnerMutable.set(entry.owner, list)
  }

  const registrySource = join(configDir, "targets.json")
  const withDefaultSource = (instruction: ConditionalInstruction): ConditionalInstruction => ({
    source: registrySource,
    ...instruction,
  })

  if (registry) {
    const ciSpecs = playbookInstructionSpecsById(registry)
    for (const raw of compileTargetInstructions(registry, "project-handbooks", machineEnv)) {
      const instruction = withDefaultSource(raw)
      const checks = validChecks(ciSpecs.get(instruction.id))
      addEngineEntry({
        id: instruction.id,
        wireId: instruction.id,
        owner: instruction.owner,
        contentSource: "playbook",
        kind: "instruction",
        lifetime: instruction.trigger ? "momentary" : "while-eligible",
        deliveryPath: "engine",
        priority: instruction.priority ?? "normal",
        ...(instruction.scope ? { scope: instruction.scope } : {}),
        ...(instruction.source ? { source: instruction.source } : {}),
        ...checks,
        instruction,
      })
    }

    for (const raw of compileRulePrompts(registry, configDir, "project-handbooks", machineEnv)) {
      const instruction = withDefaultSource(raw)
      addEngineEntry({
        id: instruction.id,
        wireId: instruction.id,
        owner: instruction.owner,
        contentSource: "playbook",
        kind: kindOfScopeRule(instruction.id),
        lifetime: "while-eligible",
        deliveryPath: "engine",
        priority: instruction.priority ?? "normal",
        ...(instruction.scope ? { scope: instruction.scope } : {}),
        ...(instruction.source ? { source: instruction.source } : {}),
        instruction,
      })
    }

    const reminderSpecs = playbookReminderSpecsById(registry)
    for (const raw of compileGeneralReminderPrompts(registry, { owner: "rizzstructions" })) {
      const instruction = withDefaultSource(raw)
      const spec = reminderSpecs.get(instruction.id)
      const checks = validChecks(spec)
      addEngineEntry({
        id: instruction.id,
        wireId: instruction.id,
        owner: instruction.owner,
        contentSource: "playbook",
        kind: "reminder",
        lifetime: spec?.situation !== undefined ? "sticky-reminder" : "always-on",
        deliveryPath: "engine",
        priority: instruction.priority ?? "high",
        ...(instruction.scope ? { scope: instruction.scope } : {}),
        ...(instruction.source ? { source: instruction.source } : {}),
        ...(instruction.ability ? { ability: instruction.ability } : {}),
        ...checks,
        instruction,
      })
    }
  }

  // Registry skills are compiled with lazy SKILL.md reads and registered after governed tool
  // rizzplays so deterministic equal-priority ordering remains `governed skills -> registry skills`.
  const registrySkillCatalogue = compileRegistrySkillCatalogue(registry, configDir)

  // Core runtime directive and live-state companion boundary contributions.
  const addBuiltin = (instruction: ConditionalInstruction, lifetime: CatalogueLifetime): void => {
    addEngineEntry({
      id: instruction.id,
      wireId: instruction.id,
      owner: instruction.owner,
      contentSource: "builtin",
      kind: "builtin",
      lifetime,
      deliveryPath: "engine",
      priority: instruction.priority ?? "normal",
      ...(instruction.scope ? { scope: instruction.scope } : {}),
      instruction,
    })
  }

  addBuiltin(createCompactionPreservationInstruction({ owner: "rizzstructions" }), "compaction-directive")
  for (const instruction of createMapConnectionInstructions({
    owner: "rizzstructions",
    env,
  })) {
    addBuiltin(instruction, "momentary")
  }
  for (const contribution of compileCompanionCatalogueEntries({ configDir, env })) {
    addBuiltin(contribution.instruction, contribution.lifetime)
  }

  // Governed tool rizzplays, refreshed and loaded for the session's IDE surface.
  await refreshRizzplays(env)
  for (const item of toolCatalogueEntries(env, program)) {
    addEngineEntry({
      id: item.instruction.id,
      wireId: item.instruction.id,
      owner: item.tool,
      contentSource: "rizzplay",
      kind: item.kind,
      lifetime: item.lifetime,
      deliveryPath: "engine",
      priority: item.instruction.priority ?? "normal",
      ...(item.instruction.scope ? { scope: item.instruction.scope } : {}),
      source: item.source,
      governedBy: item.tool,
      surface: item.surface,
      ...(item.instruction.ability ? { ability: item.instruction.ability } : {}),
      ...(item.followUpCheck ? { followUpCheck: item.followUpCheck } : {}),
      ...(item.situationCheck ? { situationCheck: item.situationCheck } : {}),
      instruction: item.instruction,
    })
  }

  // Generic owner-defined live-guidance contributions compiled into stored rizzplays (`SRQ-RIZ-109`).
  const loadedContributions = loadCompiledContributions(env, program)
  const compiledContributions = new Map<string, RizzplayContribution>()
  for (const [ref, loaded] of loadedContributions) {
    compiledContributions.set(ref, loaded.compiled)
    if (!options.contributionStore) continue
    const rawInstruction = createContributionInstruction(loaded, options.contributionStore, machineEnv, env)
    const legacyIndex = entries.findIndex(
      (existing) => existing.contentSource === "builtin" && existing.id === rawInstruction.id,
    )
    let instruction = rawInstruction
    if (legacyIndex >= 0) {
      const legacy = entries[legacyIndex]!
      instruction = mergeContributionWithLegacyRule(rawInstruction, legacy.instruction)
      entries.splice(legacyIndex, 1)
      const legacyList = byOwnerMutable.get(legacy.owner)
      if (legacyList) {
        const filtered = legacyList.filter((item) => item.id !== legacy.id)
        if (filtered.length > 0) byOwnerMutable.set(legacy.owner, filtered)
        else byOwnerMutable.delete(legacy.owner)
      }
    }
    addEngineEntry({
      id: instruction.id,
      wireId: instruction.id,
      owner: loaded.compiled.owner,
      contentSource: "rizzplay",
      kind: "contribution",
      lifetime: "while-eligible",
      deliveryPath: "engine",
      priority: loaded.compiled.priority,
      source: loaded.source,
      governedBy: loaded.compiled.owner,
      surface: loaded.surface,
      ...(loaded.compiled.followUpCheck ? { followUpCheck: loaded.compiled.followUpCheck } : {}),
      ...(loaded.compiled.situationCheck ? { situationCheck: loaded.compiled.situationCheck } : {}),
      instruction,
    })
  }

  const unifiedSkillById = new Map(
    compileUnifiedSkillInstructions(registrySkillCatalogue, machineEnv).map((instruction) => [instruction.id, instruction]),
  )
  for (const skill of [...registrySkillCatalogue.skills.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const instruction = unifiedSkillById.get(skill.canonicalId) ?? skill.instruction
    addEngineEntry({
      id: skill.canonicalId,
      wireId: skill.wireId,
      owner: skill.owner,
      contentSource: "playbook",
      kind: "skill",
      lifetime: skill.lifetime,
      deliveryPath: "engine",
      priority: skill.priority,
      scopes: skill.declaredScopes,
      ability: skill.ability,
      ...(skill.followUpCheck ? { followUpCheck: skill.followUpCheck } : {}),
      ...(skill.situationCheck ? { situationCheck: skill.situationCheck } : {}),
      instruction,
    })
  }

  const byId = new Map<string, CatalogueEntry>()
  for (const entry of entries) byId.set(entry.id, entry)

  return {
    configDir,
    program,
    machineEnv,
    registry,
    entries,
    byId,
    byOwner: byOwnerMutable,
    registrySkills: registrySkillCatalogue.skills,
    registrySkillCatalogue,
    compiledContributions,
  }
}
