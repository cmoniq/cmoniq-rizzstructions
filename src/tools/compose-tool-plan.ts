import type { Action, Event } from "@cmoniq/cmoniq-ide-adapter"
import {
  composeEventDeliveries,
  deliveryOriginOf,
  utf8Bytes,
  type CompositionCandidate,
  type CompositionResult,
  type PlacedPrompt,
  type PlacedWithdrawal,
} from "../core/compose-message.js"
import type { ServiceDelivery, ServiceHandoffPlan, ServiceMissing } from "../service/protocol.js"
import { preservationOf, preservationText, spokenDeliveries } from "./compaction-instruction.js"
import type { SessionState } from "./session-state.js"

/** Pure output of composing one tool event before any handoff confirmation. */
export interface ComposedToolPlan {
  readonly composition: CompositionResult
  readonly actions: readonly Action[]
  readonly compactionActionIndex?: number
  readonly sayActionIndex?: number
  readonly withdrawalActionIndices: readonly { readonly actionIndex: number; readonly withdrawal: PlacedWithdrawal }[]
  readonly leftOrigins: ReadonlySet<string>
  readonly missingReasons: readonly string[]
}

/** Input to `composeToolDeliveries` (shared by online service answers and deterministic fallback). */
export interface ComposeToolDeliveriesInput {
  readonly eventKind: Event["kind"]
  readonly reachable: boolean
  readonly deliveries: readonly ServiceDelivery[]
  readonly missing: readonly ServiceMissing[]
  readonly state: SessionState
  readonly includeContextMarks: boolean
  readonly promptOnlyHost?: boolean
  readonly cancelledOrigins?: ReadonlySet<string>
  readonly activeOrigins?: ReadonlySet<string>
}

function alreadySpoken(delivery: ServiceDelivery, state: SessionState): boolean {
  return state.injected.some((id) => deliveryOriginOf(id) === deliveryOriginOf(delivery.id))
}

function missingId(missing: ServiceMissing): string {
  return `${missing.reason}:${missing.id ?? ""}`
}

function candidateToDelivery(candidate: CompositionCandidate): ServiceDelivery {
  const form =
    candidate.kind === "withdrawal"
      ? "withdrawal"
      : candidate.kind === "brief"
        ? "brief"
        : candidate.kind === "nudge"
          ? "nudge"
          : "full"
  return {
    id: candidate.id,
    owner: candidate.owner,
    label: candidate.label,
    form,
    text: candidate.text,
    ...(candidate.brief !== undefined ? { brief: candidate.brief } : {}),
    ...(candidate.source !== undefined ? { source: candidate.source } : {}),
    ...(candidate.scope !== undefined ? { scope: candidate.scope } : {}),
    ...(candidate.priority !== undefined ? { priority: candidate.priority } : {}),
    ...(candidate.metadata !== undefined ? { metadata: candidate.metadata } : {}),
  }
}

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

/** Purely compose actions and per-item dispositions without mutating `state` or marking emission. */
export function composeToolDeliveries(input: ComposeToolDeliveriesInput): ComposedToolPlan {
  const {
    eventKind,
    reachable,
    deliveries,
    missing,
    state,
    includeContextMarks,
    promptOnlyHost,
    cancelledOrigins,
    activeOrigins,
  } = input
  const preservation = preservationOf(deliveries)
  const spoken = spokenDeliveries(deliveries)
  const terraforms = spoken.filter((delivery) => delivery.form === "withdrawal")
  const incomingPrompts = spoken.filter((delivery) => delivery.form !== "withdrawal")
  const leftOrigins = new Set(terraforms.map((terraform) => deliveryOriginOf(terraform.id)))
  const reports = missing.filter((report) => !state.told.includes(missingId(report)))
  const eligiblePrompts = reachable ? incomingPrompts : incomingPrompts.filter((delivery) => !alreadySpoken(delivery, state))

  const composition = composeEventDeliveries({
    event: eventKind,
    queuedPrompts: state.arriving,
    queuedWithdrawals: state.waiting.map((item) => ({ id: item.id, owner: "rizzstructions", label: item.id, text: item.text })),
    incomingDeliveries: [...(preservation ? [preservation] : []), ...terraforms, ...eligiblePrompts],
    incomingMissing: reports,
    includeContextMarks,
    ...(promptOnlyHost !== undefined ? { promptOnlyHost } : {}),
    ...(cancelledOrigins !== undefined ? { cancelledOrigins } : {}),
    ...(activeOrigins !== undefined ? { activeOrigins } : {}),
  })

  const actions: Action[] = []
  let compactionActionIndex: number | undefined
  if (eventKind === "compaction.before") {
    compactionActionIndex = actions.length
    actions.push({ kind: "inform-compaction", text: composition.compactionDirective?.text ?? preservationText(preservation) })
  }

  let sayActionIndex: number | undefined
  if (composition.text.length > 0) {
    sayActionIndex = actions.length
    actions.push({ kind: "say", text: composition.text })
  }

  const withdrawalActionIndices: { readonly actionIndex: number; readonly withdrawal: PlacedWithdrawal }[] = []
  for (const withdrawal of composition.placedWithdrawals) {
    withdrawalActionIndices.push({ actionIndex: actions.length, withdrawal })
    actions.push({ kind: "withdraw", id: withdrawal.id, text: withdrawal.text })
  }

  return {
    composition,
    actions,
    ...(compactionActionIndex !== undefined ? { compactionActionIndex } : {}),
    ...(sayActionIndex !== undefined ? { sayActionIndex } : {}),
    withdrawalActionIndices,
    leftOrigins,
    missingReasons: [...new Set([...missing, ...composition.placedReports].map((report) => report.reason))],
  }
}

/** Build a `ComposedToolPlan` directly from a server-composed `ServiceHandoffPlan` (`t-d4924c`). */
export function planFromServerHandoff(eventKind: Event["kind"], handoff: ServiceHandoffPlan): ComposedToolPlan {
  const actions: Action[] = []
  let compactionActionIndex: number | undefined
  if (eventKind === "compaction.before" || handoff.compactionDirectiveText !== undefined) {
    compactionActionIndex = actions.length
    actions.push({
      kind: "inform-compaction",
      text: handoff.compactionDirectiveText ?? preservationText(undefined),
    })
  }

  let sayActionIndex: number | undefined
  if (handoff.sayText.length > 0) {
    sayActionIndex = actions.length
    actions.push({ kind: "say", text: handoff.sayText })
  }

  const placedPrompts: PlacedPrompt[] = handoff.placedPrompts.map((p, inputIndex) => ({
    inputIndex,
    id: p.id,
    origin: p.origin,
    version: "",
    owner: p.owner,
    label: p.label,
    form: p.form,
    text: p.text,
    bytes: p.bytes,
    ...(p.source !== undefined ? { source: p.source } : {}),
    downgradedFromFull: p.form === "brief" && Boolean(p.source),
  }))

  const placedWithdrawals: PlacedWithdrawal[] = []
  const withdrawalActionIndices: { readonly actionIndex: number; readonly withdrawal: PlacedWithdrawal }[] = []
  for (let i = 0; i < handoff.placedWithdrawals.length; i += 1) {
    const w = handoff.placedWithdrawals[i]!
    const withdrawal: PlacedWithdrawal = {
      inputIndex: placedPrompts.length + i,
      id: w.id,
      origin: w.origin,
      version: "",
      owner: w.owner,
      label: w.label,
      text: w.text,
      bytes: w.bytes,
    }
    placedWithdrawals.push(withdrawal)
    withdrawalActionIndices.push({ actionIndex: actions.length, withdrawal })
    actions.push({ kind: "withdraw", id: w.id, text: w.text })
  }

  const textBytes = utf8Bytes(handoff.sayText)
  const remainingQueue: CompositionCandidate[] = (handoff.deferredOrigins ?? []).map((origin) => ({
    id: origin,
    origin,
    version: "",
    kind: "full",
    owner: "rizzstructions",
    label: origin,
    text: "",
    queued: true,
  }))
  const composition: CompositionResult = {
    dispositions: handoff.dispositions ?? [],
    placedPrompts,
    placedWithdrawals,
    placedReports: [],
    reportText: "",
    ...(handoff.compactionDirectiveText !== undefined
      ? {
          compactionDirective: {
            inputIndex: 0,
            id: "compaction-preservation",
            origin: "compaction-preservation",
            version: "",
            text: handoff.compactionDirectiveText,
            bytes: utf8Bytes(handoff.compactionDirectiveText),
          },
        }
      : {}),
    remainingQueue,
    text: handoff.sayText,
    textBytes,
    totalBytes: textBytes + placedWithdrawals.reduce((sum, w) => sum + w.bytes, 0),
  }

  return {
    composition,
    actions,
    ...(compactionActionIndex !== undefined ? { compactionActionIndex } : {}),
    ...(sayActionIndex !== undefined ? { sayActionIndex } : {}),
    withdrawalActionIndices,
    leftOrigins: new Set(placedWithdrawals.map((w) => w.origin)),
    missingReasons: handoff.missingReasons,
  }
}

/** Purely derive the next `SessionState` from a `ComposedToolPlan` and confirmed handoff results. */
export function applyToolHandoffState(
  baseState: SessionState,
  plan: ComposedToolPlan,
  handoff: { readonly sayEmitted: boolean; readonly emittedWithdrawalIds: ReadonlySet<string> },
): {
  readonly nextState: SessionState
  readonly emittedPrompts: readonly PlacedPrompt[]
  readonly emittedWithdrawals: readonly PlacedWithdrawal[]
} {
  const { composition } = plan
  const deferredPrompts: ServiceDelivery[] = []
  const deferredWithdrawals: Pick<ServiceDelivery, "id" | "text">[] = []

  for (const item of composition.remainingQueue) {
    if (item.kind === "withdrawal") deferredWithdrawals.push({ id: item.id, text: item.text })
    else if (item.kind !== "missing-report" && item.kind !== "compaction-directive") {
      deferredPrompts.push(candidateToDelivery(item))
    }
  }

  const emittedPrompts = handoff.sayEmitted ? composition.placedPrompts : []
  const unemittedPrompts = handoff.sayEmitted ? [] : composition.placedPrompts.map(placedPromptToDelivery)

  const emittedWithdrawals: PlacedWithdrawal[] = []
  const unemittedWithdrawals: Pick<ServiceDelivery, "id" | "text">[] = []
  for (const withdrawal of composition.placedWithdrawals) {
    if (handoff.emittedWithdrawalIds.has(withdrawal.id)) emittedWithdrawals.push(withdrawal)
    else unemittedWithdrawals.push({ id: withdrawal.id, text: withdrawal.text })
  }

  const emittedWithdrawalOrigins = new Set(emittedWithdrawals.map((w) => w.origin))
  const injectedSet = new Set(baseState.injected)
  const counts: Record<string, number> = { ...baseState.counts }
  for (const prompt of emittedPrompts) {
    injectedSet.add(prompt.id)
    counts[prompt.id] = (counts[prompt.id] ?? 0) + 1
  }
  const toldSet = new Set(baseState.told)
  if (handoff.sayEmitted) {
    for (const report of composition.placedReports) toldSet.add(missingId(report))
  }

  return {
    nextState: {
      ...baseState,
      arriving: [...unemittedPrompts, ...deferredPrompts],
      waiting: [...unemittedWithdrawals, ...deferredWithdrawals],
      injected: [...injectedSet].filter((id) => !emittedWithdrawalOrigins.has(deliveryOriginOf(id))),
      counts,
      told: [...toldSet],
    },
    emittedPrompts,
    emittedWithdrawals,
  }
}
