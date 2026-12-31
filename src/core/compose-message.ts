import { COMPACTION_PRESERVATION_ID } from "../conditional-instructions/compaction-preservation.js"
import { renderMissingReports } from "../service/missing.js"
import type { ServiceDelivery, ServiceMissing } from "../service/protocol.js"
import {
  byteLimitForEvent,
  candidateFromDelivery,
  candidateFromMissing,
  DEFAULT_MESSAGE_SEPARATOR,
  deliveryOriginOf,
  deliveryPriorityOrder,
  LONG_MISSING_REPORT,
  makeDisposition,
  ROOM_AT_PROMPT,
  ROOM_AT_TOOL_CALL,
  utf8Bytes,
  type ComposeMessageInput,
  type CompositionCandidate,
  type CompositionDisposition,
  type CompositionItemKind,
  type CompositionResult,
  type IndexedCandidate,
  type PlacedCompactionDirective,
  type PlacedPrompt,
  type PlacedWithdrawal,
} from "./composition-types.js"
import { MARK_PREFIX, stripContextMarks } from "./context-marks.js"
import { contextSectionText } from "./context-sections.js"
import { deduplicateCandidates } from "./deduplicate-candidates.js"
import { digestText } from "./known-text.js"

export * from "./composition-types.js"

/** Shared online and deterministic-fallback composition input over service-shaped deliveries. */
export interface ComposeEventDeliveriesInput {
  readonly event: string
  readonly queuedPrompts?: readonly ServiceDelivery[]
  readonly queuedWithdrawals?: readonly Pick<ServiceDelivery, "id" | "text" | "owner" | "label">[]
  readonly incomingDeliveries: readonly ServiceDelivery[]
  readonly incomingMissing?: readonly ServiceMissing[]
  readonly includeContextMarks: boolean
  readonly promptOnlyHost?: boolean
  readonly availableSource?: string
  readonly separator?: string
  readonly cancelledOrigins?: ReadonlySet<string>
  readonly activeOrigins?: ReadonlySet<string>
  readonly deliveryReasons?: ReadonlyMap<string, string>
}

interface EvaluatedPrompt {
  readonly indexed: IndexedCandidate
  readonly effectiveId: string
  readonly effectiveForm: "full" | "brief" | "nudge"
  readonly effectiveText: string
  readonly downgradedFromFull: boolean
  readonly isTooLong: boolean
  readonly tooLongBudgetBytes: number
}

function promptDeliveryFormOf(kind: CompositionItemKind): "full" | "brief" | "nudge" {
  if (kind === "brief") return "brief"
  if (kind === "nudge") return "nudge"
  return "full"
}

function formatDirectiveText(raw: string): string {
  return raw.split("\n").filter((line) => !line.startsWith(MARK_PREFIX)).join("\n").trim()
}

function buildBriefWithSource(
  candidate: CompositionCandidate,
  availableSource: string | undefined,
  includeContextMarks: boolean,
): { readonly id: string; readonly text: string } {
  const origin = candidate.origin || deliveryOriginOf(candidate.id)
  const isSkill = origin.startsWith("skill:") && origin !== candidate.id
  const source = candidate.source ?? availableSource
  const fileLine = source ? `The full text is too long for a message. Read it before you go on: ${source}` : ""
  const title = isSkill ? `SKILL: ${origin.slice("skill:".length)} (brief)` : candidate.label.toUpperCase()
  const raw = contextSectionText(origin, title, [candidate.brief, fileLine].filter(Boolean).join("\n"))
  return { id: isSkill ? `${origin}:brief` : candidate.id, text: includeContextMarks ? raw : stripContextMarks(raw) }
}

function buildTooLongReport(
  candidate: CompositionCandidate,
  bytes: number,
  limit: number,
  availableSource: string | undefined,
): ServiceMissing {
  const source = candidate.source ?? availableSource
  const hasBrief = candidate.brief !== undefined && candidate.brief.trim().length > 0
  const subject = hasBrief ? "its brief form" : "its content"
  const wayOut = source
    ? hasBrief
      ? `read ${source}, and shorten the brief form there`
      : `read ${source}, and shorten the instruction or add a shorter brief form there`
    : hasBrief
      ? "shorten the brief form"
      : "shorten the instruction or provide a brief form"
  return {
    id: candidate.id,
    owner: candidate.owner,
    reason: "too-long",
    detail:
      `REFUSED: the instruction "${candidate.id}" is left out of this session; every other instruction arrives.\n` +
      `  The cause was: ${subject} takes ${bytes} bytes, and a message has room for ${limit}.\n` +
      `  The way out: ${wayOut}`,
  }
}

/** Pure, deterministic message packer returning the exact disposition of every input item. */
export function composeMessage(input: ComposeMessageInput): CompositionResult {
  const separator = input.separator ?? DEFAULT_MESSAGE_SEPARATOR
  const separatorBytes = utf8Bytes(separator)
  const byteLimit = Math.max(0, input.byteLimit)
  const promptLimit = input.promptEventByteLimit ?? ROOM_AT_PROMPT
  const toolLimit = input.toolEventByteLimit ?? ROOM_AT_TOOL_CALL
  const promptOnlyHost = input.promptOnlyHost === true
  const isToolEvent = input.isToolEvent ?? (byteLimit >= toolLimit && byteLimit > 0)
  const includeContextMarks = input.includeContextMarks
  const budgetSizeOf = (text: string): number => utf8Bytes(text) + separatorBytes

  const dedup = deduplicateCandidates(input.items, input.cancelledOrigins ?? new Set(), input.activeOrigins ?? new Set())
  const record = (entry: CompositionDisposition): void => {
    dedup.dispositions.set(entry.inputIndex, entry)
  }

  let compactionDirective: PlacedCompactionDirective | undefined
  if (dedup.latestDirective) {
    const text = formatDirectiveText(dedup.latestDirective.candidate.text)
    compactionDirective = {
      inputIndex: dedup.latestDirective.inputIndex,
      id: dedup.latestDirective.candidate.id,
      origin: dedup.latestDirective.candidate.origin,
      version: dedup.latestDirective.candidate.version,
      text,
      bytes: utf8Bytes(text),
    }
    record(makeDisposition(dedup.latestDirective, "placed", "compaction-directive", "compaction-channel", { text }))
  }

  const sortedPrompts = [...dedup.prompts].sort((a, b) => {
    const rank =
      deliveryPriorityOrder({ id: a.candidate.id, priority: a.candidate.priority, form: promptDeliveryFormOf(a.candidate.kind) }) -
      deliveryPriorityOrder({ id: b.candidate.id, priority: b.candidate.priority, form: promptDeliveryFormOf(b.candidate.kind) })
    return rank !== 0 ? rank : a.inputIndex - b.inputIndex
  })

  const evaluatedPrompts: EvaluatedPrompt[] = sortedPrompts.map((indexed) => {
    const { candidate } = indexed
    const intendedForm = promptDeliveryFormOf(candidate.kind)
    const rawText = includeContextMarks ? candidate.text : stripContextMarks(candidate.text)
    const waitsInVain = !isToolEvent && candidate.queued === true
    const maxLimit =
      byteLimit === 0
        ? promptOnlyHost ? promptLimit : toolLimit
        : promptOnlyHost || isToolEvent || waitsInVain ? byteLimit : Math.max(byteLimit, toolLimit)
    const rawBudget = budgetSizeOf(rawText)
    if (rawBudget <= maxLimit) {
      return { indexed, effectiveId: candidate.id, effectiveForm: intendedForm, effectiveText: rawText, downgradedFromFull: false, isTooLong: false, tooLongBudgetBytes: rawBudget }
    }
    if (intendedForm === "full" && candidate.brief !== undefined && candidate.brief.trim().length > 0) {
      const brief = buildBriefWithSource(candidate, input.availableSource, includeContextMarks)
      const briefBudget = budgetSizeOf(brief.text)
      return { indexed, effectiveId: brief.id, effectiveForm: "brief", effectiveText: brief.text, downgradedFromFull: true, isTooLong: briefBudget > maxLimit, tooLongBudgetBytes: briefBudget }
    }
    return { indexed, effectiveId: candidate.id, effectiveForm: intendedForm, effectiveText: rawText, downgradedFromFull: false, isTooLong: true, tooLongBudgetBytes: rawBudget }
  })

  let remainingRoom = byteLimit
  const take = (text: string): boolean => {
    const needed = budgetSizeOf(text)
    if (needed > remainingRoom) return false
    remainingRoom -= needed
    return true
  }

  const inputServiceReports: ServiceMissing[] = dedup.reports.map(({ candidate }) => ({
    ...(candidate.id ? { id: candidate.id } : {}),
    ...(candidate.owner ? { owner: candidate.owner } : {}),
    reason: candidate.missingReason ?? "text-refused",
    detail: candidate.text,
  }))
  const tooLongReports = evaluatedPrompts
    .filter((entry) => entry.isTooLong)
    .map((entry) => buildTooLongReport(entry.indexed.candidate, entry.tooLongBudgetBytes, promptLimit, input.availableSource))
  const allReports = [...inputServiceReports, ...tooLongReports]
  const namedReports = renderMissingReports(allReports)
  const reportSummarized = allReports.length > 0 && budgetSizeOf(namedReports) > promptLimit
  const candidateReportText = reportSummarized ? LONG_MISSING_REPORT : namedReports
  const hasReports = candidateReportText !== "" && take(candidateReportText)
  const remainingQueue: CompositionCandidate[] = []

  for (const entry of dedup.reports) {
    if (hasReports) {
      const rendered = reportSummarized
        ? LONG_MISSING_REPORT
        : renderMissingReports([{ ...(entry.candidate.id ? { id: entry.candidate.id } : {}), ...(entry.candidate.owner ? { owner: entry.candidate.owner } : {}), reason: entry.candidate.missingReason ?? "text-refused", detail: entry.candidate.text }])
      record(makeDisposition(entry, "placed", "report", reportSummarized ? "placed-in-summary-report" : "placed", { text: rendered }))
    } else {
      record(makeDisposition(entry, "deferred", "report", byteLimit === 0 ? "event-has-no-budget" : "budget-exceeded", { attemptedBytes: utf8Bytes(entry.candidate.text) }))
      remainingQueue.push({ ...entry.candidate, queued: true })
    }
  }

  const survivingWithdrawals = dedup.withdrawals.map((indexed) => ({
    indexed,
    text: includeContextMarks ? indexed.candidate.text : stripContextMarks(indexed.candidate.text),
  }))
  const placedWithdrawals: PlacedWithdrawal[] = []
  const placeWithdrawal = (item: { readonly indexed: IndexedCandidate; readonly text: string }): void => {
    const bytes = utf8Bytes(item.text)
    placedWithdrawals.push({ inputIndex: item.indexed.inputIndex, id: item.indexed.candidate.id, origin: item.indexed.candidate.origin, version: item.indexed.candidate.version, owner: item.indexed.candidate.owner, label: item.indexed.candidate.label, text: item.text, bytes })
    record(makeDisposition(item.indexed, "placed", "withdrawal", "placed", { text: item.text }))
  }
  const deferWithdrawal = (item: { readonly indexed: IndexedCandidate; readonly text: string }): void => {
    record(makeDisposition(item.indexed, "deferred", "withdrawal", byteLimit === 0 ? "event-has-no-budget" : "budget-exceeded", { attemptedBytes: utf8Bytes(item.text) }))
    remainingQueue.push({ ...item.indexed.candidate, queued: true })
  }

  const [firstWithdrawal, ...otherWithdrawals] = survivingWithdrawals
  const firstWithdrawalPlaced = firstWithdrawal !== undefined && take(firstWithdrawal.text)
  if (firstWithdrawal && firstWithdrawalPlaced) placeWithdrawal(firstWithdrawal)

  const placedPrompts: PlacedPrompt[] = []
  for (const entry of evaluatedPrompts) {
    const { indexed, effectiveId, effectiveForm, effectiveText, downgradedFromFull, isTooLong } = entry
    const { candidate, inputIndex } = indexed
    if (isTooLong) {
      if (hasReports) {
        record(makeDisposition(indexed, "refused", effectiveForm, "too-long", { attemptedBytes: utf8Bytes(effectiveText) }))
      } else {
        record(makeDisposition(indexed, "deferred", effectiveForm, byteLimit === 0 ? "event-has-no-budget" : "report-budget-exceeded", { attemptedBytes: utf8Bytes(effectiveText) }))
        remainingQueue.push({ ...candidate, queued: true })
      }
      continue
    }
    if (take(effectiveText)) {
      const bytes = utf8Bytes(effectiveText)
      placedPrompts.push({
        inputIndex,
        id: effectiveId,
        origin: candidate.origin,
        version: candidate.version,
        owner: candidate.owner,
        label: candidate.label,
        form: effectiveForm,
        text: effectiveText,
        bytes,
        ...(candidate.brief !== undefined ? { brief: candidate.brief } : {}),
        ...(candidate.source !== undefined ? { source: candidate.source } : {}),
        ...(candidate.scope !== undefined ? { scope: candidate.scope } : {}),
        ...(candidate.priority !== undefined ? { priority: candidate.priority } : {}),
        ...(candidate.reason !== undefined ? { reason: candidate.reason } : {}),
        ...(candidate.metadata !== undefined ? { metadata: candidate.metadata } : {}),
        downgradedFromFull,
      })
      record(makeDisposition(indexed, "placed", effectiveForm, downgradedFromFull ? "downgraded-oversized-full" : "placed", { id: effectiveId, text: effectiveText }))
    } else {
      const waitsForTool = byteLimit > 0 && !isToolEvent && !promptOnlyHost && candidate.queued !== true && budgetSizeOf(effectiveText) > byteLimit && budgetSizeOf(effectiveText) <= toolLimit
      const reason = byteLimit === 0 ? "event-has-no-budget" : waitsForTool ? "waits-for-tool-event" : "budget-exceeded"
      record(makeDisposition(indexed, "deferred", effectiveForm, reason, { attemptedBytes: utf8Bytes(effectiveText) }))
      remainingQueue.push({ ...candidate, queued: true })
    }
  }

  if (firstWithdrawal && !firstWithdrawalPlaced) {
    for (const item of survivingWithdrawals) deferWithdrawal(item)
  } else {
    let draining = true
    for (const item of otherWithdrawals) {
      if (draining && take(item.text)) placeWithdrawal(item)
      else {
        draining = false
        deferWithdrawal(item)
      }
    }
  }

  const orderedDispositions = input.items.map((_, i) => dedup.dispositions.get(i)!)
  const reportText = hasReports ? candidateReportText : ""
  const textParts = [...placedPrompts.map((p) => p.text), ...(hasReports ? [reportText] : [])]
  const text = textParts.join(separator)
  return {
    dispositions: orderedDispositions,
    placedPrompts,
    placedWithdrawals,
    placedReports: hasReports ? allReports : [],
    reportText,
    ...(compactionDirective ? { compactionDirective } : {}),
    remainingQueue,
    text,
    textBytes: utf8Bytes(text),
    totalBytes: utf8Bytes([...textParts, ...placedWithdrawals.map((w) => w.text)].join(separator)),
  }
}

/** Compose one IDE event's message from queued and incoming deliveries using the single pure packer. */
export function composeEventDeliveries(input: ComposeEventDeliveriesInput): CompositionResult {
  const items: CompositionCandidate[] = []
  for (const w of input.queuedWithdrawals ?? []) {
    items.push({ id: w.id, origin: deliveryOriginOf(w.id), version: digestText(w.text), kind: "withdrawal", owner: w.owner ?? "rizzstructions", label: w.label ?? w.id, text: w.text, queued: true })
  }
  for (const p of input.queuedPrompts ?? []) {
    items.push(candidateFromDelivery(p, { queued: true, ...(input.deliveryReasons?.get(p.id) ? { reason: input.deliveryReasons.get(p.id) } : {}) }))
  }
  for (const d of input.incomingDeliveries) {
    if (d.id === COMPACTION_PRESERVATION_ID) {
      items.push(candidateFromDelivery(d, { kind: "compaction-directive" }))
    } else {
      items.push(candidateFromDelivery(d, { ...(input.deliveryReasons?.get(d.id) ? { reason: input.deliveryReasons.get(d.id) } : {}) }))
    }
  }
  for (const report of input.incomingMissing ?? []) items.push(candidateFromMissing(report))

  return composeMessage({
    items,
    byteLimit: byteLimitForEvent(input.event),
    includeContextMarks: input.includeContextMarks,
    isToolEvent: input.event.startsWith("tool."),
    ...(input.promptOnlyHost !== undefined ? { promptOnlyHost: input.promptOnlyHost } : {}),
    ...(input.availableSource !== undefined ? { availableSource: input.availableSource } : {}),
    ...(input.separator !== undefined ? { separator: input.separator } : {}),
    ...(input.cancelledOrigins !== undefined ? { cancelledOrigins: input.cancelledOrigins } : {}),
    ...(input.activeOrigins !== undefined ? { activeOrigins: input.activeOrigins } : {}),
  })
}
