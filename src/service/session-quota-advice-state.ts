/**
 * Generic machine-wide advice delivery state with zero domain, quota, or provider knowledge
 * (`t-7da6b6`, `SRQ-RIZ-040`, `SRQ-RIZ-109`).
 *
 * Tracks only:
 * - The latest opaque machine-wide snapshot stored under a caller-configured namespace.
 * - Per-session last confirmed target keys (backed by `SessionMemory` across restarts).
 * - Immutable render-time delivery effects (`{ kind, targetKey, companion? }`) so:
 *   - deferred recommendations whose active target changed or disappeared are dropped before
 *     composition rather than emitting stale text;
 *   - failed or unconfirmed deliveries never record suppression;
 *   - stale confirmations arriving after a newer target became active record only the old
 *     target key and never silence the newer target;
 *   - confirmed deliveries suppress repeats of the same target across service restarts.
 */

import type { RizzstructionsEngine } from "../core/engine.js"
import type { MachineStatePublication } from "./protocol.js"

/** Immutable delivery effect captured when an advice instruction renders. */
export interface GenericAdviceDeliveryEffect {
  readonly companion?: string
  readonly kind: string
  readonly targetKey: string
}

/** Configuration binding one generic advice delivery tracker to its namespace and target key. */
export interface GenericAdviceDeliveryOptions {
  /** Machine-state namespace mirrored by this delivery tracker. */
  readonly namespace: string
  /** Delivery-effect `kind` discriminator owned by this tracker. */
  readonly effectKind: string
  /** Optional `companion` discriminator required on matched delivery effects. */
  readonly companion?: string
  /**
   * Caller-supplied extractor returning the current active target key for an opaque machine
   * snapshot, or `undefined` when no active target exists.
   */
  readonly activeTargetKeyOf: (snapshot: unknown) => string | undefined
}

/** Engine-state view synced per session before rule evaluation. */
export interface GenericAdviceSessionView {
  readonly program: string
  readonly model?: string
  readonly advice?: Readonly<Record<string, unknown>>
  readonly nudgedTarget?: string
}

/** Narrow a generic `deliveryEffect` record to a `GenericAdviceDeliveryEffect` matching `matcher`. */
export function parseGenericAdviceDeliveryEffect(
  effect: Readonly<Record<string, unknown>> | undefined,
  matcher: { readonly effectKind: string; readonly companion?: string },
): GenericAdviceDeliveryEffect | undefined {
  if (!effect) return undefined
  if (matcher.companion !== undefined && effect["companion"] !== matcher.companion) return undefined
  if (effect["kind"] !== matcher.effectKind) return undefined
  const targetKey = effect["targetKey"]
  if (typeof targetKey !== "string" || targetKey.length === 0) return undefined
  const companion = typeof effect["companion"] === "string" && effect["companion"].length > 0
    ? effect["companion"]
    : undefined
  return {
    ...(companion !== undefined ? { companion } : {}),
    kind: matcher.effectKind,
    targetKey,
  }
}

/**
 * Domain-agnostic delivery state for machine-wide advice snapshots.
 *
 * Keeps delivery tracking strictly separated from business policy: it never inspects domain
 * fields inside snapshots, delegating active-target identity to `options.activeTargetKeyOf`.
 */
export class GenericAdviceDeliveryState {
  private latestSnapshot: Readonly<Record<string, unknown>> | undefined

  constructor(
    /** Per-session last confirmed target key (persisted by `SessionMemory` across restarts). */
    private readonly deliveredBySession: Map<string, string>,
    private readonly options: GenericAdviceDeliveryOptions,
  ) {}

  /** Store or clear the latest opaque machine-wide snapshot for this tracker's namespace. */
  publishMachineState(publication: MachineStatePublication): void {
    if (publication.namespace !== this.options.namespace) return
    if (publication.value && typeof publication.value === "object" && !Array.isArray(publication.value)) {
      this.latestSnapshot = publication.value as Readonly<Record<string, unknown>>
    } else {
      this.latestSnapshot = undefined
    }
  }

  /** Return the latest opaque machine-wide snapshot, if any. */
  latest(): Readonly<Record<string, unknown>> | undefined {
    return this.latestSnapshot
  }

  /** Return the current active target key derived from the latest snapshot, if any. */
  activeTargetKey(): string | undefined {
    return this.options.activeTargetKeyOf(this.latestSnapshot)
  }

  /** Return the last confirmed target key delivered to `sessionKey`, if any. */
  deliveredTargetOf(sessionKey: string): string | undefined {
    return this.deliveredBySession.get(sessionKey)
  }

  /** Whether `targetKey` was already confirmed delivered in `sessionKey`. */
  isTargetSuppressed(sessionKey: string, targetKey: string): boolean {
    return this.deliveredBySession.get(sessionKey) === targetKey
  }

  /** Sync current opaque snapshot and per-session delivery state into the session engine. */
  syncForEvaluation(
    engine: RizzstructionsEngine,
    sessionKey: string,
    program: string,
    model?: string,
  ): void {
    const nudgedTarget = this.deliveredBySession.get(sessionKey)
    const state: GenericAdviceSessionView = {
      program,
      ...(model !== undefined && model.length > 0 ? { model } : {}),
      ...(this.latestSnapshot !== undefined ? { advice: this.latestSnapshot } : {}),
      ...(nudgedTarget !== undefined ? { nudgedTarget } : {}),
    }
    engine.setState(sessionKey, this.options.namespace, state)
  }

  /**
   * Whether a previously queued/deferred advice effect still matches the live active target.
   *
   * Returns `false` whenever the active target changed or disappeared while queued so stale
   * deferred items are dropped cleanly and never emit outdated text or silence a newer target.
   */
  isQueuedEffectStillValid(effect: GenericAdviceDeliveryEffect): boolean {
    const currentTarget = this.activeTargetKey()
    return currentTarget !== undefined && currentTarget === effect.targetKey
  }

  /**
   * Commit confirmed delivery of the immutable `effect.targetKey` captured at render time.
   *
   * Never reads `latestSnapshot` at commit time, guaranteeing that a stale confirmation
   * arriving after a newer target became live can never silence the newer target.
   */
  commitDeliveryEffect(sessionKey: string, effect: GenericAdviceDeliveryEffect): void {
    this.deliveredBySession.set(sessionKey, effect.targetKey)
  }

  /** Forget transient/persisted delivery state for a deleted session. */
  forgetSession(sessionKey: string): void {
    this.deliveredBySession.delete(sessionKey)
  }
}
