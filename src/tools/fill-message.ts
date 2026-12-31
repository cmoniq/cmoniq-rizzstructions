import {
  byteLimitForEvent,
  candidateFromDelivery,
  candidateFromMissing,
  composeMessage,
  DEFAULT_MESSAGE_SEPARATOR,
  deliveryOriginOf,
  ROOM_AT_PROMPT,
  ROOM_AT_TOOL_CALL,
  type CompositionCandidate,
  type CompositionResult,
  type PlacedPrompt,
} from "../core/compose-message.js"
import { digestText } from "../core/known-text.js"
import type { ServiceDelivery, ServiceMissing } from "../service/protocol.js"

/**
 * The message of an event: the prompts it brings, and the ones that wait for the next event.
 *
 * Delegates all packing, form selection, deferral, refusal, and byte accounting to the pure
 * `composeMessage` function in `core/compose-message.ts` without mutating any caller queues.
 */

export { ROOM_AT_PROMPT, ROOM_AT_TOOL_CALL }

/** The rizz a delivery speaks of, whatever the form it speaks in. */
export function deliveryKey(id: string): string {
  return deliveryOriginOf(id)
}

/** Convert a placed prompt from `CompositionResult` back into a `ServiceDelivery`. */
function placedPromptToDelivery(placed: PlacedPrompt): ServiceDelivery {
  return {
    id: placed.id,
    owner: placed.owner,
    label: placed.label,
    form: placed.form,
    text: placed.text,
    ...(placed.brief !== undefined ? { brief: placed.brief } : {}),
    ...(placed.source !== undefined ? { source: placed.source } : {}),
    ...(placed.scope !== undefined ? { scope: placed.scope } : {}),
    ...(placed.priority !== undefined ? { priority: placed.priority } : {}),
    ...(placed.metadata !== undefined ? { metadata: placed.metadata } : {}),
  }
}

/**
 * The prompts that are due: the ones that waited, and the new ones of the event.
 *
 * A prompt takes the place of its earlier wording. Only its nudge form does not: the full form that
 * is still on its way says more. A prompt that left the session waits no longer.
 */
export function collectDue(
  waited: readonly ServiceDelivery[],
  spoken: readonly ServiceDelivery[],
  left: ReadonlySet<string>,
): ServiceDelivery[] {
  const originals: ServiceDelivery[] = []
  const items: CompositionCandidate[] = []
  for (const item of waited) {
    originals.push(item)
    items.push(candidateFromDelivery(item, { queued: true }))
  }
  for (const item of spoken) {
    originals.push(item)
    items.push(candidateFromDelivery(item))
  }

  const composed = composeMessage({
    items,
    byteLimit: Number.MAX_SAFE_INTEGER,
    includeContextMarks: true,
    isToolEvent: true,
    cancelledOrigins: left,
  })

  // Return the surviving input deliveries in deterministic deduplication order without mutating inputs.
  const survivingIndices = new Set<number>()
  for (const disp of composed.dispositions) {
    if (disp.disposition === "placed" || disp.disposition === "deferred" || disp.disposition === "refused") {
      survivingIndices.add(disp.inputIndex)
    }
  }
  return originals.filter((_, index) => survivingIndices.has(index))
}

/** What a message brings, what waits for the next one, and the exact composition result. */
export interface FilledMessage<W> {
  readonly prompts: readonly ServiceDelivery[]
  readonly withdrawals: readonly W[]
  /** The missing instructions that the message names. */
  readonly reports: readonly ServiceMissing[]
  readonly waitingPrompts: readonly ServiceDelivery[]
  readonly waitingWithdrawals: readonly W[]
  /** The prompts and the reports as one text. */
  readonly text: string
  /** Exact UTF-8 byte length of `text`. */
  readonly textBytes: number
  /** Exact UTF-8 byte length of `text` together with placed withdrawals. */
  readonly totalBytes: number
  /** Full per-input deterministic composition result (dispositions, actual forms, bytes, reasons). */
  readonly composition: CompositionResult
}

/** Fill the message of an event with what is due, purely via `composeMessage`. */
export function fillMessage<W extends { readonly text: string }>(
  event: string,
  due: {
    readonly prompts: readonly ServiceDelivery[]
    readonly withdrawals: readonly W[]
    readonly reports: readonly ServiceMissing[]
  },
  options: {
    /** The prompts that an earlier message had no room for. */
    readonly waited: readonly ServiceDelivery[]
    readonly includeContextMarks: boolean
    readonly promptOnlyHost?: boolean
    readonly availableSource?: string
    readonly separator?: string
    readonly cancelledOrigins?: ReadonlySet<string>
  },
): FilledMessage<W> {
  const waitedSet = new Set(options.waited)
  const items: CompositionCandidate[] = []
  const promptByIndex = new Map<number, ServiceDelivery>()
  const withdrawalByIndex = new Map<number, W>()

  for (const prompt of due.prompts) {
    const index = items.length
    promptByIndex.set(index, prompt)
    items.push(candidateFromDelivery(prompt, { queued: waitedSet.has(prompt) }))
  }

  for (let i = 0; i < due.withdrawals.length; i += 1) {
    const withdrawal = due.withdrawals[i]!
    const index = items.length
    withdrawalByIndex.set(index, withdrawal)
    const rawId =
      "id" in withdrawal && typeof (withdrawal as { id?: unknown }).id === "string"
        ? (withdrawal as { id: string }).id
        : `withdrawal:${i}`
    const owner =
      "owner" in withdrawal && typeof (withdrawal as { owner?: unknown }).owner === "string"
        ? (withdrawal as { owner: string }).owner
        : "rizzstructions"
    const label =
      "label" in withdrawal && typeof (withdrawal as { label?: unknown }).label === "string"
        ? (withdrawal as { label: string }).label
        : rawId
    // Preserve distinct withdrawal entries when callers pass distinct objects without explicit ids.
    const origin =
      "id" in withdrawal && typeof (withdrawal as { id?: unknown }).id === "string"
        ? deliveryOriginOf(rawId)
        : `withdrawal:${i}`
    items.push({
      id: rawId,
      origin,
      version: digestText(withdrawal.text),
      kind: "withdrawal",
      owner,
      label,
      text: withdrawal.text,
    })
  }

  for (const report of due.reports) {
    items.push(candidateFromMissing(report))
  }

  const composition = composeMessage({
    items,
    byteLimit: byteLimitForEvent(event),
    separator: options.separator ?? DEFAULT_MESSAGE_SEPARATOR,
    includeContextMarks: options.includeContextMarks,
    isToolEvent: event.startsWith("tool."),
    ...(options.promptOnlyHost !== undefined ? { promptOnlyHost: options.promptOnlyHost } : {}),
    ...(options.availableSource !== undefined ? { availableSource: options.availableSource } : {}),
    ...(options.cancelledOrigins !== undefined ? { cancelledOrigins: options.cancelledOrigins } : {}),
  })

  const prompts = composition.placedPrompts.map(placedPromptToDelivery)
  const withdrawals: W[] = composition.placedWithdrawals.map((placed) => {
    const original = withdrawalByIndex.get(placed.inputIndex)!
    return placed.text === original.text ? original : { ...original, text: placed.text }
  })

  const waitingPrompts: ServiceDelivery[] = []
  const waitingWithdrawals: W[] = []
  for (const disp of composition.dispositions) {
    if (disp.disposition !== "deferred") continue
    const prompt = promptByIndex.get(disp.inputIndex)
    if (prompt) {
      waitingPrompts.push(prompt)
      continue
    }
    const withdrawal = withdrawalByIndex.get(disp.inputIndex)
    if (withdrawal) waitingWithdrawals.push(withdrawal)
  }

  return {
    prompts,
    withdrawals,
    reports: composition.placedReports,
    waitingPrompts,
    waitingWithdrawals,
    text: composition.text,
    textBytes: composition.textBytes,
    totalBytes: composition.totalBytes,
    composition,
  }
}
