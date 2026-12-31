import type { CompositionDisposition } from "../core/composition-types.js"
import type { WindowEnd } from "../core/lifecycle-policy.js"
import type { ServiceDelivery, ServiceMissing, ServiceSession, ServiceWithdrawal } from "./protocol.js"

/**
 * Wire and persistence types for two-phase handoff confirmation (`POST /handoff`, `t-d4924c`).
 *
 * `POST /event` with `commitMode: "handoff"` plans and composes deliveries without committing
 * delivery knowledge, suppression counters, notifications, or history deliveries until `Tool.onHandoff`
 * reports the last observable host boundary outcome to `POST /handoff`.
 */

/** Final disposition of one action at the last observable IDE host boundary. */
export type HandoffActionStatus = "emitted" | "replaced" | "uncarried" | "unconfirmed" | "failed"

/** One prompt section placed into `ServiceHandoffPlan.sayText` in exact emission order. */
export interface ServiceHandoffPrompt {
  readonly id: string
  readonly origin: string
  readonly owner: string
  readonly label: string
  readonly form: "full" | "brief" | "nudge"
  readonly text: string
  readonly bytes: number
  readonly source?: string
}

/** One withdrawal action placed into a `ServiceHandoffPlan` (carried via `withdraw` or `report()` fallback). */
export interface ServiceHandoffWithdrawal {
  readonly id: string
  readonly origin: string
  readonly owner: string
  readonly label: string
  readonly text: string
  readonly bytes: number
}

/**
 * Server-composed delivery plan returned on `ServiceEventAnswer.handoff` when the caller
 * sends `commitMode: "handoff"`.
 */
export interface ServiceHandoffPlan {
  readonly eventId: string
  readonly epoch: number
  /** Exact composed `say` message body (empty string when no `say` action should be returned). */
  readonly sayText: string
  /** Exact `inform-compaction` directive text when `eventKind === "compaction.before"`. */
  readonly compactionDirectiveText?: string
  readonly placedPrompts: readonly ServiceHandoffPrompt[]
  readonly placedWithdrawals: readonly ServiceHandoffWithdrawal[]
  /** Exact per-item composition dispositions recorded by the server packer (`t-1f97a3`). */
  readonly dispositions?: readonly CompositionDisposition[]
  /** Origins deferred to the authoritative server pending queue for future speakable events. */
  readonly deferredOrigins?: readonly string[]
  readonly missingReasons: readonly string[]
  /** Whether the service awaits a `POST /handoff` report for this event (`false` when finalized immediately). */
  readonly awaitsConfirmation: boolean
}

/** Outcome of one placed withdrawal action reported back to `POST /handoff`. */
export interface ServiceHandoffWithdrawalOutcome {
  readonly id: string
  readonly status: HandoffActionStatus
  readonly boundary?: string
}

/**
 * Compact, bounded outcome report posted from `Tool.onHandoff` to `POST /handoff`.
 * Carries zero prompt text — only identifiers and observable host boundary statuses.
 */
export interface ServiceHandoffReport extends ServiceSession {
  readonly eventId: string
  readonly epoch: number
  readonly sayStatus?: HandoffActionStatus
  readonly sayBoundary?: string
  readonly compactionDirectiveStatus?: HandoffActionStatus
  readonly withdrawals?: readonly ServiceHandoffWithdrawalOutcome[]
}

/** Service reply to `POST /handoff`. */
export interface ServiceHandoffAnswer {
  readonly ok: true
  readonly applied: boolean
  readonly reason: "committed" | "duplicate" | "stale-epoch" | "unknown-event" | "already-finalized"
}

/** Persisted deferred prompt awaiting room on a future speakable event. */
export interface QueuedPendingPrompt {
  readonly id: string
  readonly origin: string
  readonly ruleId: string
  readonly owner: string
  readonly label: string
  readonly delivery: ServiceDelivery
  readonly fullTextDigest: string
  readonly reason: string
  readonly recordsKnowledge: boolean
  readonly isNotification?: boolean
  /** Immutable JSON-serializable delivery effect captured at render time, committed only on confirmed emission. */
  readonly deliveryEffect?: Readonly<Record<string, unknown>>
}

/** Persisted deferred ongoing withdrawal awaiting room or host confirmation. */
export interface QueuedPendingWithdrawal {
  readonly id: string
  readonly origin: string
  readonly ruleId: string
  readonly owner: string
  readonly label: string
  readonly delivery: ServiceDelivery
  readonly withdrawal: ServiceWithdrawal
  readonly end: WindowEnd
  readonly clearKnowledge: boolean
}

/** Authoritative per-session pending queue persisted in `SessionMemory` schema v3. */
export interface SessionPendingState {
  readonly epoch: number
  readonly prompts: readonly QueuedPendingPrompt[]
  readonly withdrawals: readonly QueuedPendingWithdrawal[]
  readonly missing: readonly ServiceMissing[]
}
