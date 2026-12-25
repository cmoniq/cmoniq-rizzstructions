import { contextSectionText } from "../core/context-sections.js"
import { namedIds, type FocusState } from "../core/focus.js"
import { terraformSection, terraformText } from "../core/terraform.js"
import { normalizeAttentionBudget } from "../skills/registry.js"
import {
  joinCalledSkills,
  resolveSessionSkills,
  type RefusedSkill,
  type SessionSkillContext,
  type SessionSkillStep,
} from "../skills/session.js"
import type { SkillWork } from "../skills/triggers.js"
import type { SessionSkill } from "../skills/types.js"
import { resolveScopes } from "../targets/scopes.js"
import { scopesUnderFocus, selectedScopes } from "../targets/session-scopes.js"
import type { TargetRegistry, TargetSessionSnapshot } from "../targets/types.js"
import type { ServiceDelivery, ServiceEventRequest, ServiceWithdrawal } from "./protocol.js"

/**
 * The skills of a session, as the service resolves them.
 *
 * The service is the one that resolves the skills of a session: it knows the state the
 * program published and the work that is at hand. The program receives the forms of the
 * skills and the entries that hold them.
 */

/** The skills of a session and the budget that paces them. */
export interface ServiceSkills {
  /** The skills that belong to the session. */
  readonly skills: readonly SessionSkill[]
  /** The skills the session has to go without, because they cannot be served. */
  readonly refused: readonly RefusedSkill[]
  /** The budget the forms of the skills are paced by. */
  readonly budget: ReturnType<typeof normalizeAttentionBudget>
  /** The work of the moment, as the triggers of the skills answer to it. */
  readonly work: SkillWork
  /** The skills whose trigger brought them into the session. */
  readonly joined: readonly string[]
}

/** What the service knows about a session when it resolves the skills of the session. */
export interface ServiceSkillSession {
  /** The scopes the program published. */
  readonly published: TargetSessionSnapshot | undefined
  /** The skills whose trigger already brought them into the session; the step adds the new ones. */
  readonly joined: Set<string>
  /** The files the session touched last. */
  readonly recentPaths?: readonly string[]
  readonly focus?: FocusState
  /** The usage manuals the tool calls of the session selected. */
  readonly calledManuals?: readonly string[]
  /** The agent's reading of every open request, one text per request. */
  readonly requests?: readonly string[]
}

/**
 * The work of the moment: the last tool call, the last thing the user said and the open requests.
 *
 * The prompt of the work is the last thing the user said: a trigger answers to what the
 * agent is asked to do now, not to the request of the whole session.
 */
export function workOfFacts(facts: ServiceEventRequest["overrides"], requests: readonly string[] = []): SkillWork {
  return {
    ...(facts?.tool ? { tool: facts.tool } : {}),
    ...(facts?.path ? { filePath: facts.path } : {}),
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

/**
 * The skills of a session, with the scopes the work leads to.
 *
 * The scopes come from the state the program published (SRQ-RIZ-040): the service uses
 * what the program knows about the session, not a second derivation of its own. A program
 * that published nothing falls back to the deterministic resolution. With a focus, the tool calls
 * select the usage manuals, and the focus adds the scopes and the skills it names (SRQ-RIZ-003).
 */
export function resolveServiceSkills(
  request: ServiceEventRequest,
  registry: TargetRegistry | undefined,
  configDir: string,
  { published, joined, recentPaths = [], focus, calledManuals = [], requests }: ServiceSkillSession,
): ServiceSkills {
  const budget = normalizeAttentionBudget(registry?.attention)
  const work = workOfFacts(request.overrides, requests)
  if (!registry) return { skills: [], refused: [], budget, work, joined: [...joined] }

  const facts = request.overrides ?? {}
  const selected = published
    ? selectedScopes(published)
    : (() => {
        const paths = recentPaths.length > 0 ? [...recentPaths] : facts.path ? [facts.path] : []
        const resolved = resolveScopes(registry, configDir, {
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

  const scopes = scopesUnderFocus(focus, selected, calledManuals)
  joinCalledSkills(registry, scopes, work, joined)

  const context: SessionSkillContext = {
    work,
    joined: [...joined],
    ...(focus ? { named: namedIds(focus, "skill") } : {}),
  }
  const { skills, refused } = resolveSessionSkills(configDir, registry, scopes, budget, context)
  return { skills, refused, budget, work, joined: [...joined] }
}

/** Format the withdrawals and deliveries produced by one skill scheduler step. */
export function formatSkillStepDeliveries(
  step: SessionSkillStep,
  skills: readonly SessionSkill[],
): {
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
  for (const delivery of step.deliveries) {
    const skill = skills.find((entry) => entry.id === delivery.skillId)
    const id = `skill:${delivery.skillId}:${delivery.form}`
    const isNewToContext = delivery.reason === "start" || delivery.reason === "compaction"
    const arrives = delivery.form === "full" && isNewToContext
    reasons.set(id, delivery.reason === "start" ? "activation" : delivery.reason)
    deliveries.push({
      id,
      owner: "skills",
      label: `${delivery.skillId} (${delivery.form} skill)`,
      form: delivery.form,
      text: contextSectionText(`skill:${delivery.skillId}`, `SKILL: ${delivery.skillId} (${delivery.form})`, delivery.text),
      ...(arrives ? { arrives, ...(skill?.path ? { source: skill.path } : {}) } : {}),
      ...(skill ? { priority: skill.priority, shorter: { brief: skill.forms.brief, nudge: skill.forms.nudge } } : {}),
    })
  }
  return { withdrawals, deliveries, reasons }
}
