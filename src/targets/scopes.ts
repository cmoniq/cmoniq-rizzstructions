/**
 * The scopes of a session, resolved from an example of the work.
 *
 * Every program asks the same question: which project handbooks would this session work on,
 * which usage manuals would it carry and which domains would join it. The answer belongs to
 * one place, so that the studio, the service and the adapters of the hosts never drift
 * apart.
 */
import {
  matchDomainScopes,
  matchUseScopes,
  scoreDeterministicTargets,
} from "../classifier/identify.js"
import {
  extractAllTargetSignals,
  extractDomainSignals,
  extractUseScopeSignals,
  normalizeTargetScopes,
} from "./registry.js"
import { handbookCandidatesOf, joinHandbooks } from "./join.js"
import type {
  CompetingHandbook,
  JoinedHandbook,
  TargetRegistry,
  TargetScoreBreakdown,
} from "./types.js"

/** The example of the work the scopes are resolved from. */
export interface ScopeInput {
  readonly text: string
  readonly paths: readonly string[]
  readonly repo?: string
}

/** A usage manual that joined the session. */
interface ResolvedUseTarget {
  readonly id: string
  readonly name?: string
  readonly source: "match"
  readonly score: number
  readonly reasons: string[]
}

/** A domain that joined the session, and where it comes from. */
interface ResolvedDomain {
  readonly id: string
  readonly source: "project" | "match"
  readonly score?: number
  readonly reasons?: readonly string[]
}

/** Everything the scopes of a session are made of. */
export interface ResolvedScopes {
  /** The project handbooks that join the session, with the reason why each of them joined. */
  readonly handbooks: readonly JoinedHandbook[]
  /** The project handbooks that competed with them and stayed out. */
  readonly competitors: readonly CompetingHandbook[]
  readonly useTargets: ResolvedUseTarget[]
  readonly domains: ResolvedDomain[]
  /** The score of every project handbook that matched at all. */
  readonly scores: TargetScoreBreakdown[]
}

/**
 * The domains a session would carry, and where each of them comes from.
 *
 * Every project handbook brings its declared domains along, and the work itself matches the
 * hints of a domain.
 */
function resolveDomains(
  registry: TargetRegistry,
  input: ScopeInput,
  handbookTargets: readonly string[],
): ResolvedDomain[] {
  const out: ResolvedDomain[] = []

  const add = (id: string, source: ResolvedDomain["source"], score?: number, reasons?: readonly string[]): void => {
    if (out.some((d) => d.id === id)) return
    out.push({
      id,
      source,
      ...(score !== undefined ? { score } : {}),
      ...(reasons ? { reasons: [...reasons] } : {}),
    })
  }

  for (const target of handbookTargets) {
    for (const id of registry.targets?.[target]?.domains ?? []) add(id, "project")
  }
  for (const match of matchDomainScopes(input, extractDomainSignals(registry))) {
    add(match.id, "match", match.score, match.reasons)
  }
  return out
}

/**
 * Resolve the scopes of a session from an example of the work.
 *
 * The project handbooks are resolved to the handbook of the repository that is worked on and
 * the handbook of one project nested in it; the usage manuals are overlays, and a domain joins both.
 */
export function resolveScopes(
  registry: TargetRegistry,
  configDir: string,
  input: ScopeInput,
): ResolvedScopes {
  const signals = extractAllTargetSignals(registry, configDir)
  const useSignals = extractUseScopeSignals(registry)
  const ids = Object.keys(registry.targets ?? {})

  // A named scope is reached by its name: `use backend api` reaches the API MCP
  // server, `use backend` alone does not.
  const useScopeNames: Record<string, string | undefined> = Object.fromEntries(
    ids.map((id) => {
      const spec = registry.targets?.[id]
      const scope = spec ? normalizeTargetScopes(spec).use : undefined
      return [id, scope?.name]
    }),
  )

  const det = scoreDeterministicTargets({ text: input.text, paths: input.paths, repo: input.repo }, signals)
  const join = joinHandbooks(handbookCandidatesOf(det.scores, signals))
  const handbookIds = join.handbooks.map((handbook) => handbook.id)

  const useTargets: ResolvedUseTarget[] = []
  for (const match of matchUseScopes({ text: input.text, paths: input.paths, repo: input.repo }, useSignals)) {
    if (handbookIds.includes(match.id)) continue
    if (useTargets.some((u) => u.id === match.id)) continue
    const name = useScopeNames[match.id]
    useTargets.push({
      id: match.id,
      ...(name ? { name } : {}),
      source: "match",
      score: match.score,
      reasons: [...match.reasons],
    })
  }

  return {
    handbooks: join.handbooks,
    competitors: join.competitors,
    useTargets,
    domains: resolveDomains(registry, input, handbookIds),
    scores: det.scores,
  }
}
