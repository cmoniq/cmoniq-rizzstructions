import { matchDomainScopes, matchUseScopes } from "../classifier/identify.js"
import { extractDomainSignals, extractUseScopeSignals } from "../targets/registry.js"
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
    skills: [],
    lastPrompt: facts.prompt ?? "",
    useTargets,
    activeDomains,
  }
}
