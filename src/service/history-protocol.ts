import type { PromptPriority } from "../core/prompt.js"

/**
 * The protocol of the injection history: the neutral record of what rizzstructions did.
 *
 * The record is the one shape every interface reads — the live view of a session, the time axis
 * of a heatmap, the swimlane of a timeline. It carries the state of the session and the
 * instructions that were delivered, and it stays neutral: the programs, the harnesses and the
 * interfaces read the same record, so that a new view needs no change of the service.
 */

/** The form of a prompt, as the history tells it. */
export type InjectionForm = "full" | "brief" | "nudge" | "notice"

/** Why a prompt spoke. */
export type InjectionReason = "activation" | "trigger" | "compaction" | "withdrawal"

/**
 * Evidence quality for a step record's deliveries.
 *
 * - `"confirmed"`: finalized from a `POST /handoff` outcome at the last observable host boundary.
 * - `"unconfirmed-legacy"`: recorded synchronously by a legacy caller that did not negotiate `commitMode: "handoff"`.
 * - `"unknown"`: handoff-mode event finalized without confirmation (dropped client, shutdown, or superseded by next event); carries zero emitted deliveries.
 * - `"selection-only"`: historical JSONL record predating the `evidence` field; establishes engine selection only, never confirmed hook emission.
 */
export type DeliveryEvidence = "confirmed" | "unconfirmed-legacy" | "unknown" | "selection-only"

/** Evidence value persisted on newly written records (`"selection-only"` is derived on read for older files). */
export type StoredDeliveryEvidence = Exclude<DeliveryEvidence, "selection-only">

/** Compact accounting of what was selected versus actually emitted on a step (never holds raw prompt text). */
export interface InjectionSelectionSummary {
  /** Total UTF-8 bytes of candidate items newly selected on this step before budget packing. */
  readonly selectedBytes: number
  /** Total UTF-8 bytes of delivery sections actually confirmed emitted on this step. */
  readonly emittedBytes: number
  /** Exact UTF-8 byte length of the composed host message confirmed emitted on this step (including separators when present). */
  readonly emittedMessageBytes?: number
  /** Number of candidate items newly selected on this step. */
  readonly selectedCount: number
  /** Number of delivery sections actually emitted on this step. */
  readonly emittedCount: number
  /** Number of items deferred to the pending queue due to byte limits or unconfirmed/observe-only handoff. */
  readonly deferredCount: number
  /** Number of items refused (e.g. `too-long` or `text-refused`) on this step. */
  readonly refusedCount: number
  /** Number of items downgraded from full to brief on this step. */
  readonly downgradedCount: number
}

/** Whether a prompt belongs to its scope or waits for its trigger. */
export type InjectionWindowState = "scope" | "triggered"

/** Whether a prompt came into the session or left it. */
export type InjectionTransitionKind = "activated" | "deactivated"

/** Why a prompt came into the session or left it. */
export type InjectionTransitionReason =
  | "scope"
  | "trigger"
  | "until"
  | "step-end"
  | "turn-end"
  | "when-false"
  | "focus"
  | "compaction"
  | "session-deleted"

/** The scopes of a session: the project handbooks, the usage manuals and the craft domains. */
export interface InjectionScopes {
  /** The project handbooks the work belongs to. */
  readonly projectHandbooks: readonly string[]
  /** The usage manuals that belong to the work. */
  readonly usageManuals: readonly string[]
  /** The craft domains that belong to the work. */
  readonly craftDomains: readonly string[]
}

/** A prompt that is active in the session. */
export interface InjectionActivePrompt {
  /** The id of the prompt. */
  readonly id: string
  /** The scope the prompt belongs to. */
  readonly scope?: string
  /** The priority of the prompt. */
  readonly priority: PromptPriority
  /** Whether the prompt belongs to its scope or waits for its trigger. */
  readonly windowState: InjectionWindowState
}

/** A prompt that came into the session or left it. */
export interface InjectionTransition {
  /** The id of the prompt. */
  readonly id: string
  /** Whether the prompt came or went. */
  readonly kind: InjectionTransitionKind
  /** Why the prompt came or went. */
  readonly reason: InjectionTransitionReason
  /** The action the prompt asks for after its trigger fired. */
  readonly followUpAction?: string
}

/** An instruction that was delivered. */
export interface InjectionDelivery {
  /** The id of the instruction. */
  readonly id: string
  /** The scope the instruction belongs to. */
  readonly scope?: string
  /** The form of the instruction. */
  readonly form: InjectionForm
  /** Why the instruction was delivered. */
  readonly reason: InjectionReason
  /** The size of the text of the instruction, in tokens. */
  readonly tokens: number
  /** Exact UTF-8 byte length of the emitted section text when recorded at handoff. */
  readonly bytes?: number
  /** Wall-clock ms when actual emission was confirmed at the host boundary (distinct from `record.at` on delayed handoffs). */
  readonly emittedAt?: number
  /** Last observable IDE host boundary reported by `ide-adapter` (for example `stdout-write` or `replaced`). */
  readonly boundary?: string
  /** True when the section was downgraded from `full` to `brief` due to message byte limits. */
  readonly downgradedFromFull?: boolean
  /** The text of the instruction — left out when a view does not need it. */
  readonly text?: string
}

/** A prompt that failed or was refused in a step. */
export interface InjectionFailure {
  /** The id of the prompt. */
  readonly id: string
  /** Why the prompt failed or was refused. */
  readonly reason: string
}

/** The work of a step, as far as a view can use it. */
export interface InjectionWork {
  readonly tool?: string
  readonly path?: string
  readonly command?: string
}

/** The record of one evaluated step of a session. */
export interface InjectionStepRecord {
  /** The sequence number of the record in its session — the id of the stream. */
  readonly seq: number
  /** The wall clock of the step, in milliseconds since the epoch. */
  readonly at: number
  /** The program that owns the session. */
  readonly program: string
  /** The id of the session inside its program. */
  readonly session: string
  /** The step the session was in. */
  readonly step: number
  /** The moment that was evaluated. */
  readonly moment: string
  /** Correlation id of the evaluated event when provided or generated in handoff mode. */
  readonly eventId?: string
  /** 0-based index of this moment inside a multi-moment request. */
  readonly momentIndex?: number
  /** Explicit delivery evidence quality; omitted on older historical records on disk (normalized to `"selection-only"` on read). */
  readonly evidence?: DeliveryEvidence
  /** Wall-clock ms when handoff confirmation finalized emission on this step. */
  readonly emittedAt?: number
  /** Selected-versus-emitted accounting for this step (carries no prompt text). */
  readonly selection?: InjectionSelectionSummary
  /** The work of the step. */
  readonly work?: InjectionWork
  /** The scopes of the session. */
  readonly scopes: InjectionScopes
  /** The prompts that were active in the step. */
  readonly activePrompts: readonly InjectionActivePrompt[]
  /** The prompts that came into the session or left it in the step. */
  readonly transitions: readonly InjectionTransition[]
  /** The instructions that were delivered in the step. */
  readonly deliveries: readonly InjectionDelivery[]
  /** The prompts that failed or were refused in the step, omitted when none failed. */
  readonly failures?: readonly InjectionFailure[]
}

/** Breakdown of step records in a session by delivery evidence quality. */
export interface SessionEvidenceCounts {
  readonly confirmed: number
  readonly unconfirmedLegacy: number
  readonly selectionOnly: number
  readonly unknown: number
}

/** Aggregate evidence quality of a session across all its step records. */
export type SessionEvidenceQuality = "confirmed" | "mixed" | "unconfirmed-legacy" | "selection-only" | "unknown"

/** The summary of a session, live or historic. */
export interface SessionSummary {
  /** The program that owns the session. */
  readonly program: string
  /** The id of the session inside its program. */
  readonly session: string
  /** When the session began. */
  readonly startedAt: number
  /** When the session was last seen. */
  readonly lastAt: number
  /** How many steps the session has. */
  readonly steps: number
  /** How many instructions were delivered in the session. */
  readonly totalDeliveries: number
  /** How many tokens the delivered instructions weigh. */
  readonly totalTokens: number
  /** Total UTF-8 bytes of recorded deliveries when byte lengths or texts are present. */
  readonly totalDeliveredBytes?: number
  /** Aggregate evidence quality distinguishing confirmed deliveries from legacy selection-only records. */
  readonly evidence?: SessionEvidenceQuality
  /** Per-evidence record counts across the session. */
  readonly evidenceCounts?: SessionEvidenceCounts
  /** The scopes of the session. */
  readonly scopes: InjectionScopes
  /** Whether the session is running in this service. */
  readonly live: boolean
}

/** The scopes of a session that has none. */
export function emptyScopes(): InjectionScopes {
  return { projectHandbooks: [], usageManuals: [], craftDomains: [] }
}

/**
 * The name of the file the records of a session live in.
 *
 * The name holds the program and the session, so that a reader finds the records of a session
 * without an index. The characters that a path cannot carry are replaced, because the id of a
 * session comes from the program that owns it.
 */
export function historyFileName(program: string, session: string): string {
  const safe = (value: string): string => value.replace(/[^A-Za-z0-9._-]/g, "_")
  return `${safe(program)}__${safe(session)}.jsonl`
}

/** The key a session is known under in the history. */
export function historyKey(program: string, session: string): string {
  return `${program}/${session}`
}

/** Resolve the explicit delivery evidence quality of any history record (legacy records classify as `"selection-only"`). */
export function recordEvidenceOf(record: Pick<InjectionStepRecord, "evidence">): DeliveryEvidence {
  return record.evidence ?? "selection-only"
}

/** Summarize delivery evidence counts and overall session evidence quality across step records. */
export function summarizeEvidence(
  records: readonly Pick<InjectionStepRecord, "evidence">[],
): { readonly evidence: SessionEvidenceQuality; readonly evidenceCounts: SessionEvidenceCounts } {
  let confirmed = 0
  let unconfirmedLegacy = 0
  let selectionOnly = 0
  let unknown = 0
  for (const record of records) {
    const kind = recordEvidenceOf(record)
    if (kind === "confirmed") confirmed += 1
    else if (kind === "unconfirmed-legacy") unconfirmedLegacy += 1
    else if (kind === "unknown") unknown += 1
    else selectionOnly += 1
  }
  const presentKinds = [
    confirmed > 0 ? "confirmed" : undefined,
    unconfirmedLegacy > 0 ? "unconfirmed-legacy" : undefined,
    selectionOnly > 0 ? "selection-only" : undefined,
    unknown > 0 ? "unknown" : undefined,
  ].filter((entry): entry is DeliveryEvidence => entry !== undefined)
  const evidence: SessionEvidenceQuality =
    presentKinds.length === 0
      ? "confirmed"
      : presentKinds.length === 1
        ? presentKinds[0]!
        : "mixed"
  return {
    evidence,
    evidenceCounts: { confirmed, unconfirmedLegacy, selectionOnly, unknown },
  }
}

/** Canonical per-step identity used for idempotent deduplication across retries, replay, and archive rollover. */
export function stepIdentityOf(
  record: Pick<InjectionStepRecord, "program" | "session" | "seq" | "step" | "at" | "eventId" | "momentIndex" | "moment">,
): string {
  const base = historyKey(record.program, record.session)
  if (record.eventId) {
    const slot = record.momentIndex !== undefined ? String(record.momentIndex) : record.moment
    return `${base}#ev:${record.eventId}:${slot}`
  }
  if (record.seq > 0) return `${base}#seq:${record.seq}:${record.at}:${record.moment}`
  return `${base}#step:${record.step}:${record.at}:${record.moment}`
}
