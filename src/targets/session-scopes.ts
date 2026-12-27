import { FOCUS_STATE_NAMESPACE, namedIds, type FocusContext, type FocusState } from "../core/focus.js"
import { matchesEnvFilter } from "../core/prompt.js"
import { normalizeDomain, normalizeTargetScopes } from "./registry.js"
import type { TargetRegistry, TargetSessionSnapshot } from "./types.js"

/**
 * The scopes a session wears, named by their ids.
 *
 * The ids are enough: which scopes a session wears is decided by the work and by the focus, and
 * the scopes themselves are named by the registry.
 */
export interface SessionScopeIds {
  /** The project handbooks that are worked on. */
  readonly handbooks: readonly string[]
  /** The usage manuals the session carries. */
  readonly useTargets: readonly string[]
  /** The domains that join the session. */
  readonly domains: readonly string[]
}

/** The state namespace of the usage manuals that a session with a focus has. */
export const MANUALS_STATE_NAMESPACE = "manuals"

/** The scopes the work of a session selected. */
export function selectedScopes(snapshot: TargetSessionSnapshot | undefined): SessionScopeIds {
  return {
    handbooks: snapshot?.handbooks ?? [],
    useTargets: snapshot?.useTargets?.map((use) => use.id) ?? [],
    domains: snapshot?.activeDomains?.map((domain) => domain.id) ?? [],
  }
}

/** Two lists of ids as one, every id once. */
function together(selected: readonly string[], named: readonly string[]): readonly string[] {
  return [...new Set([...selected, ...named])]
}

/**
 * The scopes that belong to a session (SRQ-RIZ-003).
 *
 * Which project is worked on and which ones are used are facts, so the work selects the project
 * handbooks, the tool calls select the usage manuals, and the focus may name further ones. What
 * kind of work it is, is a judgement, and the agent makes it: with a focus, the craft domains are
 * the ones it names, whatever the work matched. A session without a focus wears what the work
 * selected, its words included.
 *
 * @param calledManuals The usage manuals that the tool calls of the session selected.
 */
export function scopesUnderFocus(
  focus: FocusState | undefined,
  selected: SessionScopeIds,
  calledManuals: readonly string[],
): SessionScopeIds {
  if (!focus) return selected
  return {
    handbooks: together(selected.handbooks, namedIds(focus, "target")),
    useTargets: manualsUnderFocus(focus, calledManuals),
    domains: namedIds(focus, "domain"),
  }
}

/** The usage manuals of a session with a focus: the ones its tool calls selected and the ones the focus names. */
export function manualsUnderFocus(focus: FocusState, calledManuals: readonly string[]): readonly string[] {
  return together(calledManuals, namedIds(focus, "use"))
}

/** The scopes that belong to the session of a prompt. */
export function scopesOfSession(ctx: FocusContext): SessionScopeIds {
  return scopesUnderFocus(
    ctx.state<FocusState>(FOCUS_STATE_NAMESPACE),
    selectedScopes(ctx.state<TargetSessionSnapshot>("target")),
    ctx.state<readonly string[]>(MANUALS_STATE_NAMESPACE) ?? [],
  )
}

/**
 * The scopes of a session that belong to the environment of this machine (SRQ-RIZ-048).
 *
 * A scope whose `env` filter does not match `machineEnv` stays out of the session completely —
 * its rules, conditional instructions, and skills are all excluded on other machines.
 */
export function scopesForMachineEnv(
  registry: TargetRegistry,
  scopes: SessionScopeIds,
  machineEnv: readonly string[],
): SessionScopeIds {
  return {
    handbooks: scopes.handbooks.filter((id) => {
      const spec = registry.targets?.[id]
      return !spec || matchesEnvFilter(normalizeTargetScopes(spec).develop.env, machineEnv)
    }),
    useTargets: scopes.useTargets.filter((id) => {
      const spec = registry.targets?.[id]
      if (!spec) return true
      const use = normalizeTargetScopes(spec).use
      return matchesEnvFilter(use?.env ?? spec.env, machineEnv)
    }),
    domains: scopes.domains.filter((id) => {
      const spec = registry.domains?.[id]
      return !spec || matchesEnvFilter(normalizeDomain(spec).env, machineEnv)
    }),
  }
}
