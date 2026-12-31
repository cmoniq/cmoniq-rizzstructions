/**
 * Session-level bridge connecting `ServiceSessions` to `ContributionStore` (`SRQ-RIZ-109`).
 *
 * Keeps `sessions.ts` focused on session orchestration while handling compiled-content lookup,
 * validation, status queries, session-fact syncing, and confirmed `tool.after` settlement.
 */
import type { RizzplayContribution } from "@cmoniq/cmoniq-rizzler"
import type { CompanionSessionCoordinator } from "../companions/companion-session-coordinator.js"
import type { RizzstructionsEngine } from "../core/engine.js"
import type { PromptFacts } from "../core/prompt.js"
import { sessionKey, type ServiceEventRequest } from "../service/protocol.js"
import type { SessionScopeIds } from "../targets/session-scopes.js"
import type { TargetSessionSnapshot } from "../targets/types.js"
import { loadCompiledContributions } from "./contribution-catalogue.js"
import type { ContributionPublishOutcome, ContributionStore } from "./contribution-store.js"
import type { ContributionSessionFacts, ContributionStatusView } from "./contribution-types.js"
import { validateContributionRequest } from "./validate-contribution.js"

function compiledMapFor(env: NodeJS.ProcessEnv, program: string): Map<string, RizzplayContribution> {
  const loaded = loadCompiledContributions(env, program)
  const map = new Map<string, RizzplayContribution>()
  for (const [ref, entry] of loaded) map.set(ref, entry.compiled)
  return map
}

/** Extract `{ program, session }` from a session-scoped contribution request body, or undefined. */
export function sessionTargetOfContribution(
  body: unknown,
): { readonly program: string; readonly session: string } | undefined {
  if (!body || typeof body !== "object" || Array.isArray(body)) return undefined
  const rec = body as { scope?: unknown; program?: unknown; session?: unknown }
  if (rec.scope === "machine") return undefined
  if (typeof rec.program !== "string" || rec.program.trim() === "") return undefined
  if (typeof rec.session !== "string" || rec.session.trim() === "") return undefined
  return { program: rec.program, session: rec.session }
}

/** Validate and publish one per-session or machine-wide generic contribution. */
export function publishSessionOrMachineContribution(
  store: ContributionStore,
  body: unknown,
  env: NodeJS.ProcessEnv,
  nowMs: number = Date.now(),
): ContributionPublishOutcome {
  const program =
    body && typeof body === "object" && typeof (body as { program?: unknown }).program === "string"
      ? (body as { program: string }).program
      : ""
  const compiledByRef = compiledMapFor(env, program)
  const checked = validateContributionRequest(body, compiledByRef, nowMs)
  if (!checked.ok) return checked
  const { validated } = checked
  const key =
    validated.scope === "session" && validated.session !== undefined
      ? sessionKey({ program: validated.program, session: validated.session })
      : undefined
  return store.publish(validated, key, compiledByRef, env, nowMs)
}

/** Query the current lifecycle status of one contribution without cross-session disclosure. */
export function readContributionStatus(
  store: ContributionStore,
  query:
    | { readonly scope: "machine"; readonly canonicalId: string }
    | { readonly scope: "session"; readonly program: string; readonly session: string; readonly canonicalId: string },
  env: NodeJS.ProcessEnv,
  nowMs: number = Date.now(),
): ContributionStatusView | undefined {
  const program = query.scope === "session" ? query.program : ""
  const compiledByRef = compiledMapFor(env, program)
  return store.statusOf(
    query.scope === "machine"
      ? { scope: "machine", canonicalId: query.canonicalId }
      : { scope: "session", sessionKey: sessionKey(query), canonicalId: query.canonicalId },
    compiledByRef,
    env,
    nowMs,
  )
}

/** Build `PromptFacts` from current event overrides + changed paths for settlement evaluation. */
function settlementStepFacts(
  request: ServiceEventRequest,
  changedPaths: readonly string[],
  machineEnv: readonly string[],
): PromptFacts {
  const facts = request.overrides ?? {}
  return {
    ...(facts.tool ? { tool: facts.tool } : {}),
    ...(facts.path ? { path: facts.path } : {}),
    ...(changedPaths.length > 0 ? { changedPaths } : {}),
    ...(facts.command ? { command: facts.command } : {}),
    ...(facts.output ? { output: facts.output } : {}),
    ...(facts.prompt ? { prompt: facts.prompt } : {}),
    env: machineEnv,
  }
}

/** Sync session facts, legacy-rule supersession, and confirmed `tool.after` settlement before evaluation. */
export function syncSessionContributions(input: {
  readonly companions: CompanionSessionCoordinator
  readonly engine: RizzstructionsEngine
  readonly key: string
  readonly request: ServiceEventRequest
  readonly compiledContributions: ReadonlyMap<string, RizzplayContribution>
  readonly scope: TargetSessionSnapshot | undefined
  readonly activeScopes: SessionScopeIds
  readonly changedPaths: readonly string[]
  readonly machineEnv: readonly string[]
  readonly env: NodeJS.ProcessEnv
  readonly nowMs?: number
}): void {
  const nowMs = input.nowMs ?? Date.now()
  const overrides = input.request.overrides ?? {}
  const turn = input.engine.turnOf(input.key)
  const scopeTokens: string[] = [
    ...input.activeScopes.handbooks.map((id) => `target:${id}`),
    ...input.activeScopes.useTargets.map((id) => `use:${id}`),
    ...input.activeScopes.domains.map((id) => `domain:${id}`),
  ]
  const sessionFacts: ContributionSessionFacts = {
    program: input.request.program,
    ...(overrides.model ? { model: overrides.model } : {}),
    ...(input.request.idePid !== undefined ? { idePid: input.request.idePid } : {}),
    projects: input.activeScopes.handbooks,
    scopes: scopeTokens,
    turn,
    nowMs,
  }
  input.companions.syncContributionsForEvaluation(
    input.engine,
    input.key,
    input.compiledContributions,
    sessionFacts,
    input.env,
  )
  if (input.request.moments.includes("post-tool")) {
    const stepFacts = settlementStepFacts(input.request, input.changedPaths, input.machineEnv)
    input.companions.contributions.observeConfirmedToolAfter(
      input.key,
      stepFacts,
      input.compiledContributions,
      input.env,
      nowMs,
    )
  }
}
