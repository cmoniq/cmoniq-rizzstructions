import { FOCUS_STATE_NAMESPACE, namedIds, type FocusContext, type FocusState } from "../core/focus.js"
import type { TargetSessionSnapshot } from "./types.js"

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
 * Which project is worked on is a fact, so the work selects the project handbooks and the usage
 * manuals, and the focus may name further ones. What kind of work it is, is a judgement, and the
 * agent makes it: with a focus, the craft domains are the ones it names, whatever the work
 * matched. A session without a focus wears what the work selected.
 */
export function scopesUnderFocus(focus: FocusState | undefined, selected: SessionScopeIds): SessionScopeIds {
  if (!focus) return selected
  return {
    handbooks: together(selected.handbooks, namedIds(focus, "target")),
    useTargets: together(selected.useTargets, namedIds(focus, "use")),
    domains: namedIds(focus, "domain"),
  }
}

/** The scopes that belong to the session of a prompt. */
export function scopesOfSession(ctx: FocusContext): SessionScopeIds {
  return scopesUnderFocus(
    ctx.state<FocusState>(FOCUS_STATE_NAMESPACE),
    selectedScopes(ctx.state<TargetSessionSnapshot>("target")),
  )
}
