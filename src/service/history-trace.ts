import { recordEvidenceOf, type DeliveryEvidence, type InjectionStepRecord } from "./history-protocol.js"
import { HistoryStore } from "./history-store.js"

/**
 * The trace of the sessions, read from the history the service keeps.
 *
 * The history holds one record per evaluated step. The trace turns it into one entry per
 * instruction that was delivered, per prompt that came or went, and per prompt that failed,
 * without the texts. The store is opened for reading only, so no history is moved into the
 * archive and no file is written.
 */

/** One entry of the trace. */
export interface HistoryTraceEntry {
  /** The wall clock of the step, in milliseconds since the epoch. */
  readonly at: number
  readonly sessionID: string
  readonly program: string
  readonly ruleId: string
  /** The moment of the step. */
  readonly event: string
  /** `delivered`, the kind of the transition, or `error`. */
  readonly action: string
  /** The form of a delivered instruction. */
  readonly form?: string
  readonly reason?: string
  /** Delivery evidence quality (`confirmed`, `unconfirmed-legacy`, `unknown`, or `selection-only`). */
  readonly evidence?: DeliveryEvidence
}

/** What the reader of the trace asks for. */
export interface HistoryTraceFilter {
  /** Only the entries of this session. */
  readonly session?: string
  /** Only the last entries. */
  readonly tail: number
}

/** The entries of the trace produced by a list of step records, in record order. */
function entriesOfRecords(records: readonly InjectionStepRecord[]): HistoryTraceEntry[] {
  const entries: HistoryTraceEntry[] = []
  for (const record of records) {
    const evidence = recordEvidenceOf(record)
    const step = { at: record.at, sessionID: record.session, program: record.program, evidence }
    if (evidence !== "unknown") {
      for (const delivery of record.deliveries ?? []) {
        entries.push({ ...step, ruleId: delivery.id, event: record.moment, action: "delivered", form: delivery.form, reason: delivery.reason })
      }
    }
    for (const transition of record.transitions ?? []) {
      entries.push({ ...step, ruleId: transition.id, event: record.moment, action: transition.kind, reason: transition.reason })
    }
    for (const failure of record.failures ?? []) {
      entries.push({ ...step, ruleId: failure.id, event: record.moment, action: "error", reason: failure.reason })
    }
  }
  return entries
}

/**
 * The last entries of the trace of a history folder, oldest first, or nothing when the folder
 * holds no history.
 *
 * The store lists the session histories from the one that changed last. A history that changed
 * before the oldest entry that is kept holds no entry of the tail, so the reading stops there:
 * the tail of a history of hundreds of sessions reads a few files.
 */
export function readHistoryTrace(dir: string, filter: HistoryTraceFilter): HistoryTraceEntry[] | undefined {
  const store = new HistoryStore({ dir, readOnly: true })
  const histories = store.recentHistories()
  if (histories.length === 0) return undefined
  if (filter.tail <= 0) return []

  const recordFilter = filter.session !== undefined ? { session: filter.session } : {}
  let kept: HistoryTraceEntry[] = []
  for (const history of histories) {
    if (kept.length >= filter.tail && history.changedAt < kept[0]!.at) break
    const entries = entriesOfRecords(history.read(recordFilter))
    if (entries.length === 0) continue
    // The sort is stable: the entries of one step keep the order of their record.
    kept = [...kept, ...entries].sort((a, b) => a.at - b.at).slice(-filter.tail)
  }
  return kept
}
