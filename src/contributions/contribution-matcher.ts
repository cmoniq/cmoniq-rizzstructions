/**
 * Pure generic matching, expiry, confirmed-output settlement, and literal template rendering for
 * owner-defined contributions (`SRQ-RIZ-109`).
 *
 * Zero companion-specific branches, zero executable evaluation, and single-pass `{{factKey}}`
 * interpolation so substituted values can never trigger nested template expansion.
 */
import type { RizzdeckFactCondition, RizzplayContribution } from "@cmoniq/cmoniq-rizzler"
import { matchesPromptCondition, type PromptFacts, type PromptForms } from "../core/prompt.js"
import type {
  ContributionFactValue,
  ContributionSessionFacts,
  StoredContribution,
} from "./contribution-types.js"

const PLACEHOLDER_PATTERN = /\{\{\s*([^{}\s]+)\s*\}\}/g

/** Whether a stored contribution has expired based on `expiresAt` or compiled `maxAgeMs`. */
export function isContributionExpired(
  stored: StoredContribution,
  compiled: RizzplayContribution,
  nowMs: number,
): boolean {
  if (stored.expiresAtMs !== undefined && stored.expiresAtMs <= nowMs) return true
  if (compiled.maxAgeMs !== undefined && stored.observedAtMs !== undefined) {
    if (nowMs - stored.observedAtMs >= compiled.maxAgeMs) return true
    if (stored.observedAtMs - nowMs > compiled.maxAgeMs) return true
  }
  return false
}

function matchesRegexSafe(pattern: string, text: string): boolean {
  try {
    return new RegExp(pattern, "i").test(text)
  } catch {
    return false
  }
}

function matchesStringAllowAndDeny(
  value: string | undefined,
  allow: readonly string[] | undefined,
  deny: readonly string[] | undefined,
): boolean {
  const lower = (value ?? "").trim().toLowerCase()
  if (allow && allow.length > 0) {
    if (!lower || !allow.some((entry) => entry.trim().toLowerCase() === lower)) return false
  }
  if (deny && deny.length > 0) {
    if (lower && deny.some((entry) => entry.trim().toLowerCase() === lower)) return false
  }
  return true
}

function matchesAnyIntersection(
  actual: readonly string[],
  required: readonly string[] | undefined,
): boolean {
  if (!required || required.length === 0) return true
  const actualSet = new Set(actual.map((item) => item.trim().toLowerCase()))
  return required.some((item) => actualSet.has(item.trim().toLowerCase()))
}

/** Evaluate one declarative fact predicate against published `contribute.facts`. */
export function matchesFactCondition(
  condition: RizzdeckFactCondition,
  facts: Readonly<Record<string, ContributionFactValue>>,
): boolean {
  const hasKey = Object.hasOwn(facts, condition.fact)
  const actual = hasKey ? facts[condition.fact] : undefined
  switch (condition.op) {
    case "exists": {
      const expected = condition.value === undefined ? true : Boolean(condition.value)
      return hasKey === expected
    }
    case "eq":
      return actual === condition.value
    case "neq":
      return actual !== condition.value
    case "gt":
      return typeof actual === "number" && typeof condition.value === "number" && actual > condition.value
    case "gte":
      return typeof actual === "number" && typeof condition.value === "number" && actual >= condition.value
    case "lt":
      return typeof actual === "number" && typeof condition.value === "number" && actual < condition.value
    case "lte":
      return typeof actual === "number" && typeof condition.value === "number" && actual <= condition.value
    case "in":
      return (
        Array.isArray(condition.value) &&
        !Array.isArray(actual) &&
        actual !== undefined &&
        condition.value.includes(actual)
      )
    case "includes":
      if (Array.isArray(actual)) return actual.includes(condition.value as string | number | boolean)
      if (typeof actual === "string" && typeof condition.value === "string") {
        return actual.toLowerCase().includes(condition.value.toLowerCase())
      }
      return false
    case "matches":
      return typeof actual === "string" && typeof condition.value === "string" && matchesRegexSafe(condition.value, actual)
    default:
      return false
  }
}

/**
 * Evaluate whether a published contribution matches the current session facts and event moment.
 *
 * Fault-isolated: any unexpected runtime failure returns `false` rather than breaking evaluation.
 */
export function matchesContributionSession(
  compiled: RizzplayContribution,
  stored: StoredContribution,
  sessionFacts: ContributionSessionFacts,
  event: string,
  stepFacts: PromptFacts,
): boolean {
  try {
    if (compiled.match?.events && compiled.match.events.length > 0) {
      if (!(compiled.match.events as readonly string[]).includes(event)) return false
    }

    const compiledMatch = compiled.match
    const pubMatch = stored.match

    if (!matchesStringAllowAndDeny(sessionFacts.program, compiledMatch?.programs, compiledMatch?.excludePrograms)) return false
    if (!matchesStringAllowAndDeny(sessionFacts.program, pubMatch?.programs, pubMatch?.excludePrograms)) return false

    if (!matchesStringAllowAndDeny(sessionFacts.model, compiledMatch?.models, compiledMatch?.excludeModels)) return false
    if (!matchesStringAllowAndDeny(sessionFacts.model, pubMatch?.models, pubMatch?.excludeModels)) return false

    if (compiledMatch?.modelMatches) {
      if (!sessionFacts.model || !matchesRegexSafe(compiledMatch.modelMatches, sessionFacts.model)) return false
    }

    if (pubMatch?.idePids && pubMatch.idePids.length > 0) {
      if (sessionFacts.idePid === undefined || !pubMatch.idePids.includes(sessionFacts.idePid)) return false
    }

    if (!matchesAnyIntersection(sessionFacts.projects, compiledMatch?.projects)) return false
    if (!matchesAnyIntersection(sessionFacts.projects, pubMatch?.projects)) return false
    if (!matchesAnyIntersection(sessionFacts.scopes, compiledMatch?.scopes)) return false
    if (!matchesAnyIntersection(sessionFacts.scopes, pubMatch?.scopes)) return false

    if (compiledMatch?.when && !matchesPromptCondition(compiledMatch.when, stepFacts)) return false
    if (compiledMatch?.any && compiledMatch.any.length > 0) {
      if (!compiledMatch.any.some((cond) => matchesPromptCondition(cond, stepFacts))) return false
    }

    for (const factCond of compiledMatch?.factConditions ?? []) {
      if (!matchesFactCondition(factCond, stored.facts)) return false
    }

    return true
  } catch {
    return false
  }
}

/** Check whether a confirmed `tool.after` step satisfies compiled `settledBy` conditions. */
export function matchesContributionSettledBy(
  compiled: RizzplayContribution,
  stepFacts: PromptFacts,
): boolean {
  if (!compiled.settledBy || compiled.settledBy.length === 0) return false
  try {
    return compiled.settledBy.some((condition) => matchesPromptCondition(condition, stepFacts))
  } catch {
    return false
  }
}

function formatFactValue(value: ContributionFactValue | undefined, separator = ", "): string {
  if (value === undefined) return ""
  if (Array.isArray(value)) return value.map((item) => String(item)).join(separator)
  return String(value)
}

function interpolateTemplate(
  template: string,
  facts: Readonly<Record<string, ContributionFactValue>>,
  factJoin?: Readonly<Record<string, string>>,
): string {
  return template.replace(PLACEHOLDER_PATTERN, (_full, key: string) =>
    Object.hasOwn(facts, key) ? formatFactValue(facts[key], factJoin?.[key]) : "",
  )
}

/** Render all three static forms of a compiled contribution via single-pass literal substitution. */
export function renderContributionForms(
  compiled: RizzplayContribution,
  facts: Readonly<Record<string, ContributionFactValue>>,
): PromptForms {
  return {
    full: interpolateTemplate(compiled.forms.full, facts, compiled.factJoin),
    brief: interpolateTemplate(compiled.forms.brief, facts, compiled.factJoin),
    nudge: interpolateTemplate(compiled.forms.nudge, facts, compiled.factJoin),
  }
}
