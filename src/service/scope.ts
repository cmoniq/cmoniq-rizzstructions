import { matchDomainScopes, matchUseScopes } from "../classifier/identify.js"
import { developSkillsOf, handbooksOf, sameHandbooks } from "../targets/join.js"
import { namesOfHint } from "../targets/match-hints.js"
import { extractDomainSignals, extractUseScopeSignals, normalizeDomain } from "../targets/registry.js"
import { resolveScopes } from "../targets/scopes.js"
import type { TargetIdentificationResult, TargetRegistry, TargetSessionSnapshot } from "../targets/types.js"
import type { ServiceEventRequest } from "./protocol.js"

/**
 * The scope of a session that the service identified on its own.
 *
 * A program that publishes its own project handbook has decided it, and the service speaks
 * for it. A program that publishes nothing is identified by the service — and the scope of
 * that identification is published as well, so that the rules of the project handbook and of
 * the craft domains travel with the transcript of the session.
 */
export function identifiedSnapshot(
  registry: TargetRegistry | undefined,
  request: ServiceEventRequest,
  identification: TargetIdentificationResult,
): TargetSessionSnapshot {
  const facts = request.overrides ?? {}
  const matchInput = {
    text: facts.prompt ?? "",
    paths: [facts.path, facts.cwd].filter((value): value is string => Boolean(value)),
    repo: facts.repo,
  }
  const useTargets = registry
    ? matchUseScopes(matchInput, extractUseScopeSignals(registry)).map((match) => ({ id: match.id, skills: [] }))
    : []
  const domainIds = registry
    ? matchDomainScopes(matchInput, extractDomainSignals(registry)).map((match) => match.id)
    : []
  const named = identification.domains?.map((domain) => domain.id) ?? []
  // The craft that the project handbooks bring with them belongs to the session as well.
  const handbooks = identification.handbooks ?? (identification.unmatched ? [] : [identification.target])
  const declared = handbooks.flatMap((id) => registry?.targets?.[id]?.domains ?? [])
  const activeDomains = [
    ...declared.map((id) => ({ id, source: "project" as const })),
    ...named.map((id) => ({ id, source: "llm" as const })),
    ...domainIds.map((id) => ({ id, source: "match" as const })),
  ]
    .filter((domain, index, all) => all.findIndex((other) => other.id === domain.id) === index)
    .map((domain) => ({ ...domain, skills: [] }))

  return {
    handbooks,
    derived: true,
    unmatched: identification.unmatched ?? false,
    skills: registry ? developSkillsOf(registry, handbooks) : [],
    lastPrompt: facts.prompt ?? "",
    useTargets,
    activeDomains,
  }
}

/** Merge a newly resolved handbook set into an existing session snapshot, preserving overlays and non-project domains. */
export function mergeScopeHandbooks(
  registry: TargetRegistry | undefined,
  published: TargetSessionSnapshot | undefined,
  request: ServiceEventRequest,
  identification: TargetIdentificationResult,
): TargetSessionSnapshot | undefined {
  const next = handbooksOf(identification)
  if (published && published.derived && sameHandbooks(published.handbooks, next)) return undefined
  if (!published) return identifiedSnapshot(registry, request, identification)
  const keptDomains = (published.activeDomains ?? []).filter((d) => d.source !== "project")
  const projectDomains = next
    .flatMap((id) => registry?.targets?.[id]?.domains ?? [])
    .filter((id, i, all) => all.indexOf(id) === i && !keptDomains.some((d) => d.id === id))
    .map((id) => {
      const spec = registry?.domains?.[id]
      const dom = spec ? normalizeDomain(spec) : undefined
      return { id, source: "project" as const, ...(dom?.rules ? { rules: dom.rules } : {}), skills: [...(dom?.skills ?? [])] }
    })
  return {
    ...published,
    handbooks: next,
    derived: true,
    unmatched: identification.unmatched ?? false,
    skills: registry ? developSkillsOf(registry, next) : [],
    lastPrompt: request.overrides?.prompt ?? published.lastPrompt,
    activeDomains: [...keptDomains, ...projectDomains],
  }
}

/** Refresh deterministic path-matched craft domains on an active session snapshot using recent paths. */
export function refreshScopeDomains(
  registry: TargetRegistry | undefined,
  snapshot: TargetSessionSnapshot | undefined,
  request: ServiceEventRequest,
  recentPaths: readonly string[],
): TargetSessionSnapshot | undefined {
  if (!registry || !snapshot) return snapshot
  const facts = request.overrides ?? {}
  const paths = [...recentPaths, facts.path].filter((value): value is string => Boolean(value))
  if (paths.length === 0) return snapshot
  const matchedIds = new Set(
    matchDomainScopes({ text: "", paths, repo: facts.repo }, extractDomainSignals(registry)).map((match) => match.id),
  )
  const kept = (snapshot.activeDomains ?? []).filter((domain) => {
    if (domain.source !== "match") return true
    const hasPathHints = namesOfHint(registry.domains?.[domain.id]?.match?.paths).length > 0
    return !hasPathHints || matchedIds.has(domain.id)
  })
  const seen = new Set(kept.map((domain) => domain.id))
  const added = [...matchedIds]
    .filter((id) => !seen.has(id))
    .map((id) => {
      const dom = registry.domains?.[id] ? normalizeDomain(registry.domains[id]!) : undefined
      return {
        id,
        source: "match" as const,
        ...(dom?.rules ? { rules: dom.rules } : {}),
        skills: [...(dom?.skills ?? [])],
      }
    })
  const nextDomains = [...kept, ...added]
  const prevIds = (snapshot.activeDomains ?? []).map((d) => `${d.id}:${d.source}`).join(",")
  const nextIds = nextDomains.map((d) => `${d.id}:${d.source}`).join(",")
  if (prevIds === nextIds) return snapshot
  return { ...snapshot, activeDomains: nextDomains }
}

/**
 * Deterministic fallback scope snapshot used when neither a program nor handbook identification
 * has established a `"target"` snapshot for the session (for example standalone domain/path signals).
 */
export function resolveFallbackScopeSnapshot(
  registry: TargetRegistry | undefined,
  configDir: string,
  request: ServiceEventRequest,
  recentPaths: readonly string[],
): TargetSessionSnapshot | undefined {
  if (!registry) return undefined
  const facts = request.overrides ?? {}
  const paths = recentPaths.length > 0 ? [...recentPaths] : facts.path ? [facts.path] : []
  const resolved = resolveScopes(registry, configDir, {
    text: facts.prompt ?? "",
    paths,
    ...(facts.repo ?? facts.cwd ? { repo: facts.repo ?? facts.cwd } : {}),
  })
  const handbooks = resolved.handbooks.map((h) => h.id)
  const useTargets = resolved.useTargets.map((u) => ({ id: u.id, skills: [] as string[] }))
  const activeDomains = resolved.domains.map((d) => {
    const dom = registry.domains?.[d.id] ? normalizeDomain(registry.domains[d.id]!) : undefined
    return {
      id: d.id,
      source: "match" as const,
      ...(dom?.rules ? { rules: dom.rules } : {}),
      skills: [] as string[],
    }
  })
  if (handbooks.length === 0 && useTargets.length === 0 && activeDomains.length === 0) return undefined
  return {
    handbooks,
    derived: false,
    unmatched: handbooks.length === 0,
    skills: developSkillsOf(registry, handbooks),
    lastPrompt: facts.prompt ?? "",
    useTargets,
    activeDomains,
  }
}
