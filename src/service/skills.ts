import { contextSectionText } from "../core/context-sections.js"
import { namedIds, type FocusState } from "../core/focus.js"
import { terraformSection, terraformText } from "../core/terraform.js"
import type { SkillStep } from "../skills/held-skills.js"
import { compileRegistrySkillCatalogue } from "../skills/registry-skill-catalogue.js"
import {
  joinCatalogueCalledSkills,
  resolveCatalogueSessionSkills,
  type RefusedSkill,
  type SessionSkillContext,
} from "../skills/session.js"
import type { SkillWork } from "../skills/triggers.js"
import type { SessionSkill } from "../skills/types.js"
import { resolveScopes } from "../targets/scopes.js"
import { scopesForMachineEnv, scopesUnderFocus, selectedScopes } from "../targets/session-scopes.js"
import type { TargetRegistry, TargetSessionSnapshot } from "../targets/types.js"
import type { ServiceDelivery, ServiceEventRequest, ServiceWithdrawal } from "./protocol.js"

/**
 * Public skill-resolution and formatting helpers.
 *
 * Production session evaluation runs skills through the unified per-session ledger inside
 * `RizzstructionsEngine`; these exports remain for external callers and preview utilities.
 */

/** The skills of a session. */
export interface ServiceSkills {
  /** The skills that belong to the session. */
  readonly skills: readonly SessionSkill[]
  /** The skills the session has to go without, because they cannot be served. */
  readonly refused: readonly RefusedSkill[]
  /** The skills whose trigger brought them into the session. */
  readonly joined: readonly string[]
}

/** What the service knows about a session when it resolves the skills of the session. */
export interface ServiceSkillSession {
  /** The scopes the program published. */
  readonly published: TargetSessionSnapshot | undefined
  /** The skills whose trigger already brought them into the session; the step adds the new ones. */
  readonly joined: Set<string>
  /** The joined skills that no trigger called for since the last compaction; the step takes the needed ones out. */
  readonly idle?: Set<string>
  /** The files the session touched last. */
  readonly recentPaths?: readonly string[]
  readonly focus?: FocusState
  /** The usage manuals the tool calls of the session selected. */
  readonly calledManuals?: readonly string[]
  /** The agent's reading of every open request, one text per request. */
  readonly requests?: readonly string[]
  /** Project files written by the current call (for example a shell command). */
  readonly changedPaths?: readonly string[]
  /** The environment of the machine the service runs on (SRQ-RIZ-048). */
  readonly machineEnv?: readonly string[]
}

/** The work of the moment: the last tool call, the last thing the user said and the open requests. */
export function workOfFacts(
  facts: ServiceEventRequest["overrides"],
  requests: readonly string[] = [],
  changedPaths: readonly string[] = [],
): SkillWork {
  return {
    ...(facts?.tool ? { tool: facts.tool } : {}),
    ...(facts?.path ? { filePath: facts.path } : {}),
    ...(changedPaths.length > 0 ? { changedPaths } : {}),
    ...(facts?.command ? { command: facts.command } : {}),
    ...(facts?.output !== undefined ? { output: facts.output } : {}),
    ...(facts?.prompt ? { prompt: facts.prompt } : {}),
    ...(requests.length > 0 ? { requests } : {}),
  }
}

/** How many recently touched file paths a session keeps for path-matched scopes. */
export const MAX_RECENT_PATHS = 12

/** Remember the file path touched by this step in the session's bounded sliding window. */
export function rememberRecentPath(
  store: Map<string, string[]>,
  key: string,
  path: string | undefined,
): readonly string[] {
  const current = store.get(key) ?? []
  const trimmed = path?.trim()
  if (!trimmed) return current
  const next = current.filter((entry) => entry !== trimmed)
  next.push(trimmed)
  if (next.length > MAX_RECENT_PATHS) next.splice(0, next.length - MAX_RECENT_PATHS)
  store.set(key, next)
  return next
}

/** Resolve the skills of a session using the compiled registry skill catalogue. */
export function resolveServiceSkills(
  request: ServiceEventRequest,
  registry: TargetRegistry | undefined,
  configDir: string,
  {
    published,
    joined,
    idle,
    recentPaths = [],
    focus,
    calledManuals = [],
    requests,
    changedPaths = [],
    machineEnv = [],
  }: ServiceSkillSession,
): ServiceSkills {
  const catalogue = compileRegistrySkillCatalogue(registry, configDir)
  if (!catalogue.registry) return { skills: [], refused: [], joined: [...joined] }

  const work = workOfFacts(request.overrides, requests, changedPaths)
  const facts = request.overrides ?? {}
  const selected = published
    ? selectedScopes(published)
    : (() => {
        const paths = recentPaths.length > 0 ? [...recentPaths] : facts.path ? [facts.path] : []
        const resolved = resolveScopes(catalogue.registry, configDir, {
          text: facts.prompt ?? "",
          paths,
          ...(facts.repo ?? facts.cwd ? { repo: facts.repo ?? facts.cwd } : {}),
        })
        return {
          handbooks: resolved.handbooks.map((handbook) => handbook.id),
          useTargets: resolved.useTargets.map((use) => use.id),
          domains: resolved.domains.map((domain) => domain.id),
        }
      })()

  const scopes = scopesForMachineEnv(catalogue.registry, scopesUnderFocus(focus, selected, calledManuals), machineEnv)
  joinCatalogueCalledSkills(catalogue, scopes, work, joined, machineEnv, idle)
  const context: SessionSkillContext = {
    work,
    joined: [...joined],
    machineEnv,
    ...(focus ? { named: namedIds(focus, "skill") } : {}),
  }
  const { skills, refused } = resolveCatalogueSessionSkills(catalogue, scopes, context)
  return { skills, refused, joined: [...joined] }
}

/** The withdrawals and deliveries that one step of the skills brings. */
export function formatSkillStepDeliveries(step: SkillStep): {
  readonly withdrawals: ServiceWithdrawal[]
  readonly deliveries: ServiceDelivery[]
  readonly reasons: Map<string, string>
} {
  const withdrawals: ServiceWithdrawal[] = []
  const deliveries: ServiceDelivery[] = []
  for (const id of step.withdrawn) {
    const text = terraformText(`skill:${id}`, id)
    withdrawals.push({ id, owner: "skills", text, reason: "not-belonging" })
    deliveries.push({
      id: `skill:${id}:terraform`,
      owner: "skills",
      label: `${id} (terraform)`,
      form: "withdrawal",
      text: terraformSection(`skill:${id}`, `SKILL: ${id} (terraform)`, id),
    })
  }
  const reasons = new Map<string, string>()
  for (const { skill, reason } of step.deliveries) {
    const id = `skill:${skill.id}:full`
    reasons.set(id, reason)
    deliveries.push({
      id,
      owner: "skills",
      label: `${skill.id} (full skill)`,
      form: "full",
      text: contextSectionText(`skill:${skill.id}`, `SKILL: ${skill.id} (full)`, skill.forms.full),
      brief: skill.forms.brief,
      ...(skill.path ? { source: skill.path } : {}),
      priority: skill.priority,
    })
  }
  return { withdrawals, deliveries, reasons }
}
