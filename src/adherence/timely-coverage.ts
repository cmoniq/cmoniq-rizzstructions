/**
 * Deterministic timely-coverage verifier on independently labelled event sequences (`t-c7aad1`).
 *
 * Strictly separates runtime delivery quality (`relevant`, `missed`, `late`, `unrelated`) from
 * agent action quality (`correctActions`) and delivery evidence quality (`unknownEvidenceSteps`,
 * `legacyEstimateSteps`). Zero LLM calls and zero extra prompt/output retention:
 * - Relevance comes ONLY from the independent case labels, never inferred from the trigger itself.
 * - A correct action earns credit regardless of whether the instruction arrived on time, late,
 *   or was missed altogether (follow-up is never equated with causation).
 * - Steps with `evidence === "unknown"` are reported separately and never counted as confirmed
 *   relevant, late, or unrelated deliveries.
 */
import { matchesPromptCondition, type FollowUpCheck } from "../core/prompt.js"
import { deduplicateStepRecords } from "../service/history-dedup.js"
import { recordEvidenceOf, type InjectionStepRecord } from "../service/history-protocol.js"
import { canonicalRizzId, deliveryEmissionTimeOf, isCountedAdherenceDelivery } from "./catalog.js"

/** One independently labelled instruction expected before a decision deadline. */
export interface ExpectedTimelyInstruction {
  /** Canonical rizz id expected for this decision. */
  readonly id: string
  /** Inclusive UTC epoch ms deadline by which confirmed emission must arrive to be timely. */
  readonly decisionDeadlineAt?: number
  /** Inclusive step index deadline by which confirmed emission must arrive to be timely. */
  readonly decisionDeadlineStep?: number
  /** Independent check for whether the agent took the right action in the sequence. */
  readonly requiredAction?: FollowUpCheck
  /** Optional explicit ground-truth label when the action is verified outside `record.work`. */
  readonly correctActionObserved?: boolean
}

/** One independently labelled runtime verification case. */
export interface TimelyCoverageCase {
  readonly id: string
  /** History records observed for this sequence (never used to infer expectations). */
  readonly records: readonly InjectionStepRecord[]
  /** Independently labelled expected instructions and their decision deadlines. */
  readonly expectations: readonly ExpectedTimelyInstruction[]
  /** Optional additional canonical rizz ids acceptable in this scenario (not counted as unrelated). */
  readonly allowedIds?: readonly string[]
}

/** Per-expectation timing classification. */
export type DeliveryTimeliness = "relevant" | "late" | "missed"

/** Per-expectation verdict in one timely-coverage case. */
export interface ExpectationCoverageVerdict {
  readonly id: string
  readonly delivery: DeliveryTimeliness
  readonly earliestConfirmedEmittedAt: number | null
  readonly correctAction: boolean
}

/** Deterministic evaluation result for one independently labelled case. */
export interface TimelyCoverageCaseResult {
  readonly id: string
  readonly relevant: number
  readonly missed: number
  readonly late: number
  readonly unrelated: number
  readonly correctActions: number
  readonly unknownEvidenceSteps: number
  readonly legacyEstimateSteps: number
  readonly unrelatedIds: readonly string[]
  readonly expectations: readonly ExpectationCoverageVerdict[]
}

/** Aggregate report across all independently labelled runtime verification cases. */
export interface TimelyCoverageReport {
  readonly cases: readonly TimelyCoverageCaseResult[]
  readonly totals: {
    readonly relevant: number
    readonly missed: number
    readonly late: number
    readonly unrelated: number
    readonly correctActions: number
    readonly unknownEvidenceSteps: number
    readonly legacyEstimateSteps: number
  }
}

function matchesRequiredAction(
  expectation: ExpectedTimelyInstruction,
  records: readonly InjectionStepRecord[],
): boolean {
  if (expectation.correctActionObserved === true) return true
  if (!expectation.requiredAction) return false
  for (const record of records) {
    const work = record.work
    if (!work) continue
    const matched = matchesPromptCondition(expectation.requiredAction, {
      tool: work.tool,
      path: work.path,
      command: work.command,
      env: [],
    })
    if (matched) return true
  }
  return false
}

function isWithinDeadline(
  emittedAt: number,
  step: number,
  expectation: ExpectedTimelyInstruction,
): boolean {
  if (expectation.decisionDeadlineAt !== undefined && emittedAt > expectation.decisionDeadlineAt) {
    return false
  }
  if (expectation.decisionDeadlineStep !== undefined && step > expectation.decisionDeadlineStep) {
    return false
  }
  return true
}

/** Evaluate deterministic timely coverage across independently labelled cases. */
export function evaluateTimelyCoverage(
  cases: readonly TimelyCoverageCase[],
): TimelyCoverageReport {
  const results: TimelyCoverageCaseResult[] = cases.map((scenario) => {
    const records = deduplicateStepRecords(scenario.records)
    let unknownEvidenceSteps = 0
    let legacyEstimateSteps = 0

    const confirmedEmissions = new Map<string, { emittedAt: number; step: number }[]>()
    for (const record of records) {
      const evidence = recordEvidenceOf(record)
      if (evidence === "unknown") {
        unknownEvidenceSteps += 1
        continue
      }
      if (evidence !== "confirmed") {
        legacyEstimateSteps += 1
        continue
      }
      for (const delivery of record.deliveries) {
        if (!isCountedAdherenceDelivery(delivery)) continue
        const id = canonicalRizzId(delivery.id)
        const list = confirmedEmissions.get(id) ?? []
        list.push({ emittedAt: deliveryEmissionTimeOf(delivery, record), step: record.step })
        confirmedEmissions.set(id, list)
      }
    }

    const expectedAndAllowed = new Set<string>([
      ...scenario.expectations.map((entry) => canonicalRizzId(entry.id)),
      ...(scenario.allowedIds ?? []).map((id) => canonicalRizzId(id)),
    ])

    let relevant = 0
    let missed = 0
    let late = 0
    let correctActions = 0
    const verdicts: ExpectationCoverageVerdict[] = []

    for (const expectation of scenario.expectations) {
      const id = canonicalRizzId(expectation.id)
      const emissions = confirmedEmissions.get(id) ?? []
      const earliestEmittedAt =
        emissions.length > 0 ? Math.min(...emissions.map((entry) => entry.emittedAt)) : null
      const onTime = emissions.some((entry) => isWithinDeadline(entry.emittedAt, entry.step, expectation))

      let delivery: DeliveryTimeliness
      if (emissions.length === 0) {
        delivery = "missed"
        missed += 1
      } else if (onTime) {
        delivery = "relevant"
        relevant += 1
      } else {
        delivery = "late"
        late += 1
      }

      const correctAction = matchesRequiredAction(expectation, records)
      if (correctAction) correctActions += 1

      verdicts.push({
        id,
        delivery,
        earliestConfirmedEmittedAt: earliestEmittedAt,
        correctAction,
      })
    }

    const unrelatedIds: string[] = []
    let unrelated = 0
    for (const [id, emissions] of confirmedEmissions.entries()) {
      if (expectedAndAllowed.has(id)) continue
      unrelated += emissions.length
      unrelatedIds.push(id)
    }
    unrelatedIds.sort()

    return {
      id: scenario.id,
      relevant,
      missed,
      late,
      unrelated,
      correctActions,
      unknownEvidenceSteps,
      legacyEstimateSteps,
      unrelatedIds,
      expectations: verdicts,
    }
  })

  const totals = results.reduce(
    (acc, item) => ({
      relevant: acc.relevant + item.relevant,
      missed: acc.missed + item.missed,
      late: acc.late + item.late,
      unrelated: acc.unrelated + item.unrelated,
      correctActions: acc.correctActions + item.correctActions,
      unknownEvidenceSteps: acc.unknownEvidenceSteps + item.unknownEvidenceSteps,
      legacyEstimateSteps: acc.legacyEstimateSteps + item.legacyEstimateSteps,
    }),
    {
      relevant: 0,
      missed: 0,
      late: 0,
      unrelated: 0,
      correctActions: 0,
      unknownEvidenceSteps: 0,
      legacyEstimateSteps: 0,
    },
  )

  return { cases: results, totals }
}
