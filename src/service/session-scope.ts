import { writeSessionTargets } from "@cmoniq/cmoniq-ide-adapter"
import { readTargetRegistry } from "../targets/registry.js"
import type { TargetIdentificationResult, TargetRegistry, TargetSessionSnapshot } from "../targets/types.js"
import { contractSummaryOf, type IdentificationOutcome } from "./identification.js"
import type { ServiceEventRequest } from "./protocol.js"
import { identifiedSnapshot, refreshScopeDomains, resolveFallbackScopeSnapshot } from "./scope.js"

/**
 * How long a moment waits for the identification of the work before it answers without it.
 *
 * The model of the machine may take longer than the turn that waits for it: the turn answers
 * with what the service knows already, and the identification that comes late belongs to the
 * session from then on.
 */
const IDENTIFICATION_WAIT_MS = 400

/**
 * The reading of the request contract, as the model reads it.
 *
 * The service holds the state of the contract namespace, so the reading of the contract
 * travels with the work into the question.
 */
export function contractReadingOf(state: unknown): string | undefined {
  return contractSummaryOf(state)
}

/**
 * The identification of the work of a session, as far as the moment that waits for it goes.
 *
 * The answer that comes late still belongs to the session: `onLateAnswer` publishes it. A
 * failure of the publication never breaks the session — the scope arrives with the next turn.
 */
export async function identifyWithinTheMoment(
  running: Promise<IdentificationOutcome | undefined> | undefined,
  onLateAnswer: (identification: TargetIdentificationResult) => void,
): Promise<IdentificationOutcome | undefined> {
  if (!running) return undefined
  void running
    .then((outcome) => {
      if (outcome?.ok) onLateAnswer(outcome.identification)
    })
    .catch(() => undefined)
  let timer: NodeJS.Timeout | undefined
  const deadline = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), IDENTIFICATION_WAIT_MS)
    timer.unref?.()
  })
  try {
    return await Promise.race([running, deadline])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * The scope the service identified for a session, published as the scope of the session.
 *
 * The program that publishes its own scope overwrites it — the program decides, and the
 * service speaks for it.
 */
/** Persist non-empty active project handbooks for cross-IDE focus preservation. */
export function persistActiveSessionTargets(
  session: string,
  handbooks: readonly string[] | undefined,
  env?: NodeJS.ProcessEnv,
): void {
  if (!handbooks || handbooks.length === 0) return
  try {
    writeSessionTargets(session, handbooks, env)
  } catch {
    // Best-effort state persistence must never fail event delivery.
  }
}

export function publishIdentifiedScope(
  engine: { setState(key: string, namespace: string, value: unknown): void } | undefined,
  key: string,
  request: ServiceEventRequest,
  identification: TargetIdentificationResult,
  configDir: string,
  env?: NodeJS.ProcessEnv,
): void {
  if (!engine) return
  const registry = readTargetRegistry(request.configDir ?? configDir)
  const snapshot = identifiedSnapshot(registry, request, identification)
  engine.setState(key, "target", snapshot)
  persistActiveSessionTargets(request.session, snapshot.handbooks, env)
}

/** Resolve and sync the active `target` scope snapshot for one evaluated session event. */
export function resolveEvaluatedSessionScope(input: {
  readonly engine: { setState(key: string, namespace: string, value: unknown): void; deleteState(key: string, namespace: string): void }
  readonly key: string
  readonly registry: TargetRegistry | undefined
  readonly configDir: string
  readonly request: ServiceEventRequest
  readonly published: TargetSessionSnapshot | undefined
  readonly currentPublished: TargetSessionSnapshot | undefined
  readonly decided: boolean
  readonly identified: TargetIdentificationResult | undefined
  readonly recentPaths: readonly string[]
  readonly fallbackScopes: Set<string>
  readonly env?: NodeJS.ProcessEnv
}): TargetSessionSnapshot | undefined {
  const { engine, key, registry, configDir, request, published, currentPublished, decided, identified, recentPaths, fallbackScopes, env } = input
  const baseScope = decided
    ? currentPublished
    : identified
      ? identifiedSnapshot(registry, request, identified)
      : currentPublished
  let scope: TargetSessionSnapshot | undefined
  if (baseScope && !fallbackScopes.has(key)) {
    fallbackScopes.delete(key)
    scope = refreshScopeDomains(registry, baseScope, request, recentPaths)
  } else if (identified) {
    fallbackScopes.delete(key)
    scope = refreshScopeDomains(registry, identifiedSnapshot(registry, request, identified), request, recentPaths)
  } else {
    const fallback = resolveFallbackScopeSnapshot(registry, configDir, request, recentPaths)
    if (fallback) {
      fallbackScopes.add(key)
      scope = fallback
    } else if (fallbackScopes.delete(key)) {
      engine.deleteState(key, "target")
    }
  }
  if (scope && scope !== published) {
    engine.setState(key, "target", scope)
    if (scope.handbooks.length > 0) persistActiveSessionTargets(request.session, scope.handbooks, env)
  }
  return scope
}

/** Sync a published `target` namespace snapshot into handbooks, active targets, and moment log. */
export function recordPublishedTargetSnapshot(input: {
  readonly key: string
  readonly publication: { readonly program: string; readonly session: string; readonly value: unknown }
  readonly fallbackScopes: Set<string>
  readonly targets: Map<string, readonly string[]>
  readonly syncPublished: (key: string, snapshot: TargetSessionSnapshot | undefined) => void
  readonly recordMoment: (
    session: { readonly program: string; readonly session: string },
    name: string,
    payload: Readonly<Record<string, unknown>>,
  ) => void
  readonly keepMemory: () => void
  readonly env?: NodeJS.ProcessEnv
}): void {
  const { key, publication, fallbackScopes, targets, syncPublished, recordMoment, keepMemory, env } = input
  fallbackScopes.delete(key)
  const snapshot = publication.value as TargetSessionSnapshot | undefined
  syncPublished(key, snapshot)
  const handbooks = snapshot?.handbooks ?? []
  const known = targets.get(key) ?? []
  targets.set(key, [...handbooks])
  persistActiveSessionTargets(publication.session, handbooks, env)
  for (const handbook of handbooks) {
    if (known.includes(handbook)) continue
    recordMoment(publication, "target.loaded", { target: handbook })
  }
  keepMemory()
}
