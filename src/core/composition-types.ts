import { digestText } from "./known-text.js"
import { priorityRank, type PromptDeliveryForm, type PromptPriority } from "./prompt.js"
import type { MissingReason, ServiceDelivery, ServiceMissing } from "../service/protocol.js"

/** Byte budget at a tool call (`SRQ-RIZ-037`). */
export const ROOM_AT_TOOL_CALL = 9_500
/** Byte budget at a developer prompt (`SRQ-RIZ-037`). */
export const ROOM_AT_PROMPT = 7_500
/** Default separator placed between sections in a composed message. */
export const DEFAULT_MESSAGE_SEPARATOR = "\n\n"
/** Single-line fallback emitted when the formatted list of missing reports exceeds a prompt budget. */
export const LONG_MISSING_REPORT =
  "Too many instructions are missing to name them in a message. Run `rizzstructions doctor`."

/** Semantic kind of one input candidate to `composeMessage`. */
export type CompositionItemKind =
  | "notification"
  | "full"
  | "brief"
  | "nudge"
  | "missing-report"
  | "withdrawal"
  | "replacement"
  | "compaction-directive"

/** Actual form emitted or evaluated for a candidate. */
export type CompositionActualForm =
  | "full"
  | "brief"
  | "nudge"
  | "withdrawal"
  | "report"
  | "compaction-directive"

/** Final per-input accounting outcome. */
export type CompositionDispositionKind = "placed" | "deferred" | "replaced" | "withdrawn" | "refused"

/** One candidate input to `composeMessage`, carrying explicit origin, version, and kind. */
export interface CompositionCandidate {
  readonly id: string
  readonly origin: string
  readonly version: string
  readonly kind: CompositionItemKind
  readonly owner: string
  readonly label: string
  readonly text: string
  readonly brief?: string
  readonly source?: string
  readonly scope?: string
  readonly priority?: PromptPriority
  readonly reason?: string
  readonly missingReason?: MissingReason
  readonly metadata?: Record<string, unknown>
  readonly queued?: boolean
}

/** Exact recorded outcome for one input candidate (aligned 1-to-1 with input array). */
export interface CompositionDisposition {
  readonly inputIndex: number
  readonly id: string
  readonly origin: string
  readonly version: string
  readonly kind: CompositionItemKind
  readonly disposition: CompositionDispositionKind
  readonly actualForm: CompositionActualForm
  readonly text: string
  readonly bytes: number
  readonly attemptedBytes?: number
  readonly reason: string
}

/** A prompt section placed into the composed message. */
export interface PlacedPrompt {
  readonly inputIndex: number
  readonly id: string
  readonly origin: string
  readonly version: string
  readonly owner: string
  readonly label: string
  readonly form: "full" | "brief" | "nudge"
  readonly text: string
  readonly bytes: number
  readonly brief?: string
  readonly source?: string
  readonly scope?: string
  readonly priority?: PromptPriority
  readonly reason?: string
  readonly metadata?: Record<string, unknown>
  readonly downgradedFromFull: boolean
}

/** A withdrawal notice placed into the composed message's withdrawal actions. */
export interface PlacedWithdrawal {
  readonly inputIndex: number
  readonly id: string
  readonly origin: string
  readonly version: string
  readonly owner: string
  readonly label: string
  readonly text: string
  readonly bytes: number
}

/** A compaction preservation directive routed to the dedicated summarizer channel. */
export interface PlacedCompactionDirective {
  readonly inputIndex: number
  readonly id: string
  readonly origin: string
  readonly version: string
  readonly text: string
  readonly bytes: number
}

/** Input options for `composeMessage`. */
export interface ComposeMessageInput {
  readonly items: readonly CompositionCandidate[]
  readonly byteLimit: number
  readonly separator?: string
  readonly includeContextMarks: boolean
  readonly availableSource?: string
  readonly toolEventByteLimit?: number
  readonly promptEventByteLimit?: number
  readonly promptOnlyHost?: boolean
  readonly isToolEvent?: boolean
  readonly cancelledOrigins?: ReadonlySet<string>
  /** Origins currently active after this step; queued withdrawals for these origins are cancelled as reactivated. */
  readonly activeOrigins?: ReadonlySet<string>
}

/** Complete, deterministic output of `composeMessage`. */
export interface CompositionResult {
  readonly dispositions: readonly CompositionDisposition[]
  readonly placedPrompts: readonly PlacedPrompt[]
  readonly placedWithdrawals: readonly PlacedWithdrawal[]
  readonly placedReports: readonly ServiceMissing[]
  readonly reportText: string
  readonly compactionDirective?: PlacedCompactionDirective
  readonly remainingQueue: readonly CompositionCandidate[]
  readonly text: string
  readonly textBytes: number
  readonly totalBytes: number
}

/** Internal input wrapper pairing each candidate with its original index. */
export interface IndexedCandidate {
  readonly inputIndex: number
  readonly candidate: CompositionCandidate
}

/** Canonical origin key of a delivery id (stripping skill form suffixes). */
export function deliveryOriginOf(id: string): string {
  return id.startsWith("skill:") ? id.replace(/:(full|brief|nudge|terraform)$/, "") : id
}

const FORM_ORDER: Readonly<Record<string, number>> = { full: 0, brief: 1, nudge: 2, withdrawal: 3 }

/** Compute deterministic ordering rank: priority -> semantic group -> form strength. */
export function deliveryPriorityOrder(item: {
  readonly id: string
  readonly priority?: PromptPriority
  readonly form?: PromptDeliveryForm
}): number {
  const group = item.id.startsWith("rule:")
    ? 1
    : item.id.startsWith("skill:") || item.id.includes(":skill:")
      ? 2
      : item.id.startsWith("reminder:") || /^rizzplay:[^:]+:reminder:/.test(item.id)
        ? 3
        : 0
  return priorityRank(item.priority ?? "normal") * 100 + group * 10 + (FORM_ORDER[item.form ?? "nudge"] ?? 9)
}

/** Byte budget allowed for an IDE event (`0` for `compaction.before`, `9,500` for `tool.*`, `7,500` otherwise). */
export function byteLimitForEvent(event: string): number {
  if (event === "compaction.before") return 0
  return event.startsWith("tool.") ? ROOM_AT_TOOL_CALL : ROOM_AT_PROMPT
}

/** UTF-8 byte length helper. */
export function utf8Bytes(text: string): number {
  return Buffer.byteLength(text, "utf8")
}

/** Default actual form associated with a candidate kind. */
export function defaultFormOfKind(kind: CompositionItemKind): CompositionActualForm {
  if (kind === "withdrawal") return "withdrawal"
  if (kind === "missing-report") return "report"
  if (kind === "compaction-directive") return "compaction-directive"
  if (kind === "brief") return "brief"
  if (kind === "nudge") return "nudge"
  return "full"
}

/** Build a `CompositionDisposition` entry without repeating candidate boilerplate. */
export function makeDisposition(
  indexed: IndexedCandidate,
  disposition: CompositionDispositionKind,
  actualForm: CompositionActualForm,
  reason: string,
  extra: { readonly id?: string; readonly text?: string; readonly attemptedBytes?: number } = {},
): CompositionDisposition {
  const text = extra.text ?? ""
  return {
    inputIndex: indexed.inputIndex,
    id: extra.id ?? indexed.candidate.id,
    origin: indexed.candidate.origin,
    version: indexed.candidate.version,
    kind: indexed.candidate.kind,
    disposition,
    actualForm,
    text,
    bytes: utf8Bytes(text),
    ...(extra.attemptedBytes !== undefined ? { attemptedBytes: extra.attemptedBytes } : {}),
    reason,
  }
}

/** Convert a `ServiceDelivery` into a `CompositionCandidate`. */
export function candidateFromDelivery(
  delivery: ServiceDelivery,
  options: { readonly kind?: CompositionItemKind; readonly queued?: boolean; readonly version?: string; readonly reason?: string } = {},
): CompositionCandidate {
  const kind: CompositionItemKind =
    options.kind ??
    (delivery.form === "withdrawal"
      ? "withdrawal"
      : delivery.form === "brief"
        ? "brief"
        : delivery.form === "nudge"
          ? "nudge"
          : "full")
  return {
    id: delivery.id,
    origin: deliveryOriginOf(delivery.id),
    version: options.version ?? digestText(delivery.text),
    kind,
    owner: delivery.owner,
    label: delivery.label,
    text: delivery.text,
    ...(delivery.brief !== undefined ? { brief: delivery.brief } : {}),
    ...(delivery.source !== undefined ? { source: delivery.source } : {}),
    ...(delivery.scope !== undefined ? { scope: delivery.scope } : {}),
    ...(delivery.priority !== undefined ? { priority: delivery.priority } : {}),
    ...(options.reason !== undefined ? { reason: options.reason } : {}),
    ...(delivery.metadata !== undefined ? { metadata: delivery.metadata } : {}),
    ...(options.queued === true ? { queued: true } : {}),
  }
}

/** Convert a `ServiceMissing` report into a `CompositionCandidate`. */
export function candidateFromMissing(
  report: ServiceMissing,
  options: { readonly queued?: boolean } = {},
): CompositionCandidate {
  const key = `${report.reason}:${report.id ?? ""}`
  return {
    id: report.id ?? "",
    origin: `missing:${key}`,
    version: digestText(report.detail),
    kind: "missing-report",
    owner: report.owner ?? "rizzstructions",
    label: report.id ?? report.reason,
    text: report.detail,
    missingReason: report.reason,
    ...(options.queued === true ? { queued: true } : {}),
  }
}
