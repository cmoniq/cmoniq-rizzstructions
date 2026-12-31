import type { RizzstructionsEngine } from "../core/engine.js"
import type { SessionScopeIds } from "../targets/session-scopes.js"
import { deliveriesOf, failureKey, scopesOf, type DeliveryRecordMeta } from "./history-record.js"
import type {
  InjectionFailure,
  InjectionSelectionSummary,
  InjectionStepRecord,
  InjectionWork,
  StoredDeliveryEvidence,
} from "./history-protocol.js"
import type { HistoryStore } from "./history-store.js"
import type { ServiceDelivery, ServiceEventRequest } from "./protocol.js"
import type { RegistryDeliveryGroup } from "./registry-deliveries.js"

/**
 * The writer of the history: one record per evaluated step of a session.
 *
 * A step that delivered nothing is written as well: a view that draws a time axis needs the
 * empty steps, because they are the spacing of the axis.
 */

/** What the writer needs to write the records of a moment. */
export interface HistoryWriterInput {
  /** Retained for caller compatibility; snapshots come from each group directly. */
  readonly engine?: RizzstructionsEngine
  /** Retained for caller compatibility; snapshots come from each group directly. */
  readonly key?: string
  /** The moment that was evaluated. */
  readonly request: ServiceEventRequest
  /** The scopes that belong to the session. */
  readonly scopes: SessionScopeIds
  /** What every moment of the request produced, with each moment's captured step and active snapshot. */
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
  /** The clock of the writer (anchored to step evaluation time so delayed handoffs never skew step order). */
  readonly now?: () => number
  /** Correlation id of the evaluated event (`POST /event` / `POST /handoff`). */
  readonly eventId?: string
  /** Explicit delivery evidence quality for every record produced by this write. */
  readonly evidence?: StoredDeliveryEvidence
  /** Actual emission confirmation timestamp attached to records that emitted at least one delivery. */
  readonly emittedAt?: number
  /** Per-delivery handoff metadata keyed by `ServiceDelivery` reference. */
  readonly deliveryMeta?: ReadonlyMap<ServiceDelivery, DeliveryRecordMeta>
  /** Selected-versus-emitted summary aligned 1-to-1 with `groups`. */
  readonly groupSelections?: readonly InjectionSelectionSummary[]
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
    const selection = input.groupSelections?.[index]
    const stepEmittedAt = deliveries.length > 0 ? input.emittedAt : undefined
    const record = input.history.append({
      seq: 0,
      at: now(),
      program: input.request.program,
      session: input.request.session,
      step: group.step,
      moment: group.moment,
      ...(input.eventId ? { eventId: input.eventId } : {}),
      ...(groups.length > 1 || input.eventId ? { momentIndex: index } : {}),
      ...(input.evidence ? { evidence: input.evidence } : {}),
      ...(stepEmittedAt !== undefined ? { emittedAt: stepEmittedAt } : {}),
      ...(selection ? { selection } : {}),
      ...(workOf(input.request) ? { work: workOf(input.request) } : {}),
      scopes: scopesOf(input.scopes),
      activePrompts: [...group.activePrompts],
      transitions: [...group.transitions],
      deliveries: deliveriesOf(deliveries, reasons, input.deliveryMeta),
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
