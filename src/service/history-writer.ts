import type { RizzstructionsEngine } from "../core/engine.js"
import type { SessionScopeIds } from "../targets/session-scopes.js"
import { activePromptsOf, deliveriesOf, failureKey, scopesOf, transitionsOf } from "./history-record.js"
import type { InjectionFailure, InjectionStepRecord, InjectionWork } from "./history-protocol.js"
import type { HistoryStore } from "./history-store.js"
import type { ServiceDelivery, ServiceEventRequest } from "./protocol.js"
import type { RegistryDeliveryGroup } from "./registry-deliveries.js"
import { stepOf } from "./session-step.js"

/**
 * The writer of the history: one record per evaluated step of a session.
 *
 * A step that delivered nothing is written as well: a view that draws a time axis needs the
 * empty steps, because they are the spacing of the axis.
 */

/** What the writer needs to write the records of a moment. */
export interface HistoryWriterInput {
  /** The engine that holds the state of the session. */
  readonly engine: RizzstructionsEngine
  /** The key of the session inside the engine. */
  readonly key: string
  /** The moment that was evaluated. */
  readonly request: ServiceEventRequest
  /** The scopes that belong to the session. */
  readonly scopes: SessionScopeIds
  /** What every moment of the request produced. */
  readonly groups: readonly RegistryDeliveryGroup[]
  /** The instructions of the skills, which the session delivers once for the whole request. */
  readonly skillDeliveries: readonly ServiceDelivery[]
  /** Why each skill delivery spoke (keyed by delivery id), because skills are paced outside the rule engine. */
  readonly skillReasons?: ReadonlyMap<string, string>
  /** Refused skills of the request, resolved outside the rule engine and attached to the last step. */
  readonly skillFailures?: readonly InjectionFailure[]
  /**
   * Failures already written into the history of this session (`failureKey(id, reason)`).
   *
   * Any failure already present is skipped and each newly written failure is added, so the same
   * failure of the same prompt is written once per session rather than on every event.
   */
  readonly recordedFailures?: Set<string>
  /** The store the records go to. */
  readonly history: HistoryStore
  /** The clock of the writer. */
  readonly now?: () => number
}

/** The records of the steps of a request, in the order the steps happened. */
export function writeHistory(input: HistoryWriterInput): InjectionStepRecord[] {
  const now = input.now ?? (() => Date.now())
  const recordedFailures = input.recordedFailures ?? new Set<string>()
  const records: InjectionStepRecord[] = []
  const groups = input.groups
  for (const [index, group] of groups.entries()) {
    // The skills of the session are delivered once for the whole request, so they belong to
    // the last step of it: the view of a step shows what the agent heard in that step.
    const last = index === groups.length - 1
    const deliveries = last ? [...group.deliveries, ...input.skillDeliveries] : group.deliveries
    const reasons =
      last && input.skillReasons && input.skillReasons.size > 0
        ? new Map([...group.reasons, ...input.skillReasons])
        : group.reasons
    const candidateFailures =
      last && input.skillFailures && input.skillFailures.length > 0
        ? [...group.failures, ...input.skillFailures]
        : group.failures
    const failures = newFailuresOf(candidateFailures, recordedFailures)
    const record = input.history.append({
      seq: 0,
      at: now(),
      program: input.request.program,
      session: input.request.session,
      step: stepOf(input.engine, input.key),
      moment: group.moment,
      ...(workOf(input.request) ? { work: workOf(input.request) } : {}),
      scopes: scopesOf(input.scopes),
      activePrompts: activePromptsOf(input.engine, input.key),
      transitions: transitionsOf(input.engine, group.before, group.after, group.moment, group.withdrawalReasons),
      deliveries: deliveriesOf(deliveries, reasons),
      ...(failures.length > 0 ? { failures } : {}),
    })
    records.push(record)
  }
  return records
}

/** Return failures not yet written for this session and mark them as recorded. */
function newFailuresOf(
  candidates: readonly InjectionFailure[],
  recorded: Set<string>,
): InjectionFailure[] {
  const fresh: InjectionFailure[] = []
  for (const failure of candidates) {
    const key = failureKey(failure.id, failure.reason)
    if (recorded.has(key)) continue
    recorded.add(key)
    fresh.push(failure)
  }
  return fresh
}

/** The work of a step, as far as the history carries it. */
function workOf(request: ServiceEventRequest): InjectionWork | undefined {
  const facts = request.overrides
  if (!facts) return undefined
  const work: InjectionWork = {
    ...(facts.tool ? { tool: facts.tool } : {}),
    ...(facts.path ? { path: facts.path } : {}),
    ...(facts.command ? { command: facts.command } : {}),
  }
  return Object.keys(work).length > 0 ? work : undefined
}
