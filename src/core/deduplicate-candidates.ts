import {
  defaultFormOfKind,
  makeDisposition,
  type CompositionCandidate,
  type CompositionDisposition,
  type CompositionItemKind,
  type IndexedCandidate,
} from "./composition-types.js"

/** Result of Phase 1 deduplication, cancellation, and channel separation before byte packing. */
export interface DeduplicatedCandidates {
  readonly latestDirective?: IndexedCandidate
  readonly reports: readonly IndexedCandidate[]
  readonly prompts: readonly IndexedCandidate[]
  readonly withdrawals: readonly IndexedCandidate[]
  readonly dispositions: Map<number, CompositionDisposition>
}

function formStrength(kind: CompositionItemKind): number {
  if (kind === "nudge") return 2
  if (kind === "brief") return 1
  return 0
}

/**
 * Purely deduplicate candidates by `(origin, version, kind)` and apply explicit cancellations
 * before packing so no origin is counted twice and every superseded input has one disposition.
 */
export function deduplicateCandidates(
  items: readonly CompositionCandidate[],
  cancelledOrigins: ReadonlySet<string>,
  activeOrigins: ReadonlySet<string> = new Set(),
): DeduplicatedCandidates {
  const dispositions = new Map<number, CompositionDisposition>()
  const record = (entry: CompositionDisposition): void => {
    dispositions.set(entry.inputIndex, entry)
  }

  let latestDirective: IndexedCandidate | undefined
  const activeReports = new Map<string, IndexedCandidate>()
  const activePromptByOrigin = new Map<string, IndexedCandidate>()
  const activeWithdrawalByOrigin = new Map<string, IndexedCandidate>()

  for (let inputIndex = 0; inputIndex < items.length; inputIndex += 1) {
    const candidate = items[inputIndex]!
    const indexed: IndexedCandidate = { inputIndex, candidate }

    if (candidate.kind === "compaction-directive") {
      if (latestDirective) {
        record(makeDisposition(latestDirective, "replaced", "compaction-directive", "superseded-compaction-directive"))
      }
      latestDirective = indexed
      continue
    }

    if (cancelledOrigins.has(candidate.origin)) {
      record(makeDisposition(indexed, "withdrawn", defaultFormOfKind(candidate.kind), "cancelled-unsent"))
      continue
    }

    if (candidate.kind === "missing-report") {
      const reportKey = `${candidate.missingReason ?? "text-refused"}:${candidate.id || candidate.origin}`
      if (activeReports.has(reportKey)) {
        record(makeDisposition(indexed, "replaced", "report", "duplicate-missing-report"))
      } else {
        activeReports.set(reportKey, indexed)
      }
      continue
    }

    if (candidate.kind === "withdrawal") {
      if (activeOrigins.has(candidate.origin)) {
        record(makeDisposition(indexed, "replaced", "withdrawal", "cancelled-by-reactivation"))
        continue
      }
      const prevPrompt = activePromptByOrigin.get(candidate.origin)
      if (prevPrompt) {
        const reason = prevPrompt.candidate.queued ? "cancelled-by-withdrawal" : "withdrawn-in-same-batch"
        record(makeDisposition(prevPrompt, "withdrawn", defaultFormOfKind(prevPrompt.candidate.kind), reason))
        activePromptByOrigin.delete(candidate.origin)
      }
      const prevWithdrawal = activeWithdrawalByOrigin.get(candidate.origin)
      if (prevWithdrawal) {
        record(makeDisposition(prevWithdrawal, "replaced", "withdrawal", "duplicate-withdrawal"))
      }
      activeWithdrawalByOrigin.set(candidate.origin, indexed)
      continue
    }

    // Prompt candidate (notification, full, brief, nudge, replacement).
    const prevWithdrawal = activeWithdrawalByOrigin.get(candidate.origin)
    if (prevWithdrawal) {
      record(makeDisposition(prevWithdrawal, "replaced", "withdrawal", "cancelled-by-reactivation"))
      activeWithdrawalByOrigin.delete(candidate.origin)
    }

    const prevPrompt = activePromptByOrigin.get(candidate.origin)
    if (!prevPrompt) {
      activePromptByOrigin.set(candidate.origin, indexed)
      continue
    }

    if (candidate.kind === "nudge" && prevPrompt.candidate.kind !== "nudge") {
      record(makeDisposition(indexed, "replaced", "nudge", "queued-full-beats-nudge"))
      continue
    }

    if (candidate.kind === "nudge" && prevPrompt.candidate.kind === "nudge") {
      if (candidate.version !== prevPrompt.candidate.version) {
        record(makeDisposition(prevPrompt, "replaced", "nudge", "replaced-by-newer-version"))
        activePromptByOrigin.set(candidate.origin, indexed)
      } else {
        record(makeDisposition(indexed, "replaced", "nudge", "duplicate-origin"))
      }
      continue
    }

    if (candidate.version !== prevPrompt.candidate.version || candidate.kind === "replacement") {
      record(makeDisposition(prevPrompt, "replaced", defaultFormOfKind(prevPrompt.candidate.kind), "replaced-by-newer-version"))
      activePromptByOrigin.set(candidate.origin, indexed)
      continue
    }

    if (formStrength(candidate.kind) < formStrength(prevPrompt.candidate.kind)) {
      record(makeDisposition(prevPrompt, "replaced", defaultFormOfKind(prevPrompt.candidate.kind), "replaced-by-stronger-form"))
      activePromptByOrigin.set(candidate.origin, indexed)
    } else {
      const reason =
        formStrength(candidate.kind) > formStrength(prevPrompt.candidate.kind)
          ? "superseded-by-stronger-form"
          : "duplicate-origin"
      record(makeDisposition(indexed, "replaced", defaultFormOfKind(candidate.kind), reason))
    }
  }

  return {
    ...(latestDirective ? { latestDirective } : {}),
    reports: [...activeReports.values()],
    prompts: [...activePromptByOrigin.values()],
    withdrawals: [...activeWithdrawalByOrigin.values()],
    dispositions,
  }
}
