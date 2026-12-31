import {
  emptyScopes,
  recordEvidenceOf,
  stepIdentityOf,
  summarizeEvidence,
  type DeliveryEvidence,
  type InjectionStepRecord,
  type SessionSummary,
} from "./history-protocol.js"

const EVIDENCE_RANK: Readonly<Record<DeliveryEvidence, number>> = {
  confirmed: 3,
  "unconfirmed-legacy": 2,
  "selection-only": 1,
  unknown: 0,
}

/** Deduplicate step records by canonical step identity in order, preferring higher-evidence records. */
export function deduplicateStepRecords(records: readonly InjectionStepRecord[]): InjectionStepRecord[] {
  const indexByKey = new Map<string, number>()
  const unique: InjectionStepRecord[] = []
  for (const record of records) {
    const key = stepIdentityOf(record)
    const existingIndex = indexByKey.get(key)
    if (existingIndex === undefined) {
      indexByKey.set(key, unique.length)
      unique.push(record)
      continue
    }
    const prior = unique[existingIndex]!
    if (EVIDENCE_RANK[recordEvidenceOf(record)] > EVIDENCE_RANK[recordEvidenceOf(prior)]) {
      unique[existingIndex] = record
    }
  }
  return unique
}

/** Return the record without full instruction text (the compact shape for timeline/heatmap readers). */
export function withoutDeliveryText(record: InjectionStepRecord): InjectionStepRecord {
  if (!record.deliveries || record.deliveries.length === 0) return record
  return {
    ...record,
    deliveries: record.deliveries.map((delivery) => {
      const { text: _text, ...rest } = delivery
      return rest
    }),
  }
}

/** Build a `SessionSummary` (without `live`) from deduplicated records of one session history file. */
export function summarizeSessionRecords(
  program: string,
  session: string,
  records: readonly InjectionStepRecord[],
): Omit<SessionSummary, "live"> | undefined {
  if (records.length === 0) return undefined
  const last = records[records.length - 1]!
  let deliveries = 0
  let tokens = 0
  let deliveredBytes = 0
  for (const record of records) {
    if (recordEvidenceOf(record) === "unknown") continue
    deliveries += record.deliveries.length
    for (const delivery of record.deliveries) {
      tokens += delivery.tokens
      deliveredBytes += delivery.bytes ?? (delivery.text ? Buffer.byteLength(delivery.text, "utf8") : 0)
    }
  }
  const { evidence, evidenceCounts } = summarizeEvidence(records)
  return {
    program,
    session,
    startedAt: records[0]!.at,
    lastAt: last.at,
    steps: records.length,
    totalDeliveries: deliveries,
    totalTokens: tokens,
    totalDeliveredBytes: deliveredBytes,
    evidence,
    evidenceCounts,
    scopes: last.scopes ?? emptyScopes(),
  }
}
