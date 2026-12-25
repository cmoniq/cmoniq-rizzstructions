/**
 * Tracks machine-wide `quota-advice` state published by quotapus and per-session
 * once-per-target nudge deduplication (`SRQ-RIZ-079`).
 */

import {
  QUOTA_ADVICE_RULE_ID,
  QUOTA_ADVICE_STATE_NAMESPACE,
  topAdviceTargetKey,
  type QuotaAdviceSessionState,
  type QuotaAdviceSnapshot,
} from "../conditional-instructions/quota-advice.js"
import type { RizzstructionsEngine } from "../core/engine.js"
import type { MachineStatePublication, ServiceDelivery } from "./protocol.js"

/** Keeps machine-wide quotapus advice snapshots separate from `ServiceSessions` routing. */
export class SessionQuotaAdviceState {
  private latestAdvice: QuotaAdviceSnapshot | undefined
  private readonly nudgedBySession = new Map<string, string>()

  /** Record machine-wide `quota-advice` publications from quotapus. */
  publishMachineState(publication: MachineStatePublication): void {
    if (publication.namespace !== QUOTA_ADVICE_STATE_NAMESPACE) return
    if (publication.value && typeof publication.value === "object" && !Array.isArray(publication.value)) {
      this.latestAdvice = publication.value as QuotaAdviceSnapshot
    } else {
      this.latestAdvice = undefined
    }
  }

  /** Return the latest machine-wide `quota-advice` snapshot, if any. */
  latest(): QuotaAdviceSnapshot | undefined {
    return this.latestAdvice
  }

  /** Sync current `quota-advice` state and session metadata into the session engine. */
  syncForEvaluation(
    engine: RizzstructionsEngine,
    sessionKey: string,
    program: string,
    model?: string,
  ): void {
    const nudgedTarget = this.nudgedBySession.get(sessionKey)
    const state: QuotaAdviceSessionState = {
      program,
      ...(model ? { model } : {}),
      ...(this.latestAdvice ? { advice: this.latestAdvice } : {}),
      ...(nudgedTarget ? { nudgedTarget } : {}),
    }
    engine.setState(sessionKey, QUOTA_ADVICE_STATE_NAMESPACE, state)
  }

  /** Record that the active `#1` recommendation was spoken in this session. */
  noteDelivered(sessionKey: string, deliveries: readonly ServiceDelivery[]): void {
    const delivered = deliveries.some(
      (entry) => entry.id === QUOTA_ADVICE_RULE_ID && entry.form !== "withdrawal",
    )
    if (!delivered) return
    const targetKey = topAdviceTargetKey(this.latestAdvice)
    if (targetKey) {
      this.nudgedBySession.set(sessionKey, targetKey)
    }
  }

  /** Forget per-session dedup state when a session ends. */
  deleteSession(sessionKey: string): void {
    this.nudgedBySession.delete(sessionKey)
  }
}
