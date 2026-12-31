import { digestText } from "../core/known-text.js"
import type { RizzstructionsEngine } from "../core/engine.js"
import type { MachineStatePublication } from "./protocol.js"

/** Session state namespace holding the session's host IDE process identity. */
export const HOST_IDE_STATE_NAMESPACE = "ide"

/** Delivery-effect kind carried immutably from render time to queued reconciliation. */
export const HOST_ROUTED_GUIDANCE_EFFECT_KIND = "host-routed-guidance"

/** One owner-rendered guidance payload targeted to sessions of a specific host IDE process. */
export interface HostTargetedGuidance {
  readonly idePid: number
  readonly full: string
  readonly brief: string
  readonly nudge: string
  readonly tools?: readonly string[]
  readonly detail?: string
}

/** Per-session engine state projected for one host-routed guidance namespace. */
export interface HostRoutedGuidanceState {
  readonly guidance?: HostTargetedGuidance
}

/** Immutable render-time delivery effect used to drop invalidated queued host-routed warnings. */
export interface HostRoutedGuidanceEffect {
  readonly kind: typeof HOST_ROUTED_GUIDANCE_EFFECT_KIND
  readonly namespace: string
  readonly idePid: number
  readonly digest: string
}

/** Compute a deterministic content digest for one host-targeted guidance record. */
export function hostGuidanceDigest(guidance: Pick<HostTargetedGuidance, "full" | "brief" | "nudge">): string {
  return digestText(`${guidance.full}\0${guidance.brief}\0${guidance.nudge}`)
}

/** Narrow a generic delivery effect record to a `HostRoutedGuidanceEffect`. */
export function parseHostRoutedGuidanceEffect(
  effect: Readonly<Record<string, unknown>> | undefined,
): HostRoutedGuidanceEffect | undefined {
  if (!effect || effect["kind"] !== HOST_ROUTED_GUIDANCE_EFFECT_KIND) return undefined
  const namespace = effect["namespace"]
  const idePid = effect["idePid"]
  const digest = effect["digest"]
  if (typeof namespace !== "string" || namespace.length === 0) return undefined
  if (typeof idePid !== "number" || !Number.isInteger(idePid) || idePid <= 0) return undefined
  if (typeof digest !== "string" || digest.length === 0) return undefined
  return { kind: HOST_ROUTED_GUIDANCE_EFFECT_KIND, namespace, idePid, digest }
}

function parseHostTargetedGuidanceList(raw: unknown): Map<number, HostTargetedGuidance> {
  const byIdePid = new Map<number, HostTargetedGuidance>()
  if (!Array.isArray(raw)) return byIdePid
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue
    const rec = item as Partial<HostTargetedGuidance>
    if (typeof rec.idePid !== "number" || !Number.isInteger(rec.idePid) || rec.idePid <= 0) continue
    if (
      typeof rec.full !== "string" ||
      rec.full.trim().length === 0 ||
      typeof rec.brief !== "string" ||
      rec.brief.trim().length === 0 ||
      typeof rec.nudge !== "string" ||
      rec.nudge.trim().length === 0
    ) {
      continue
    }
    const tools = Array.isArray(rec.tools)
      ? rec.tools.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
      : undefined
    const detail = typeof rec.detail === "string" && rec.detail.trim().length > 0 ? rec.detail.trim() : undefined
    byIdePid.set(rec.idePid, {
      idePid: rec.idePid,
      full: rec.full,
      brief: rec.brief,
      nudge: rec.nudge,
      ...(tools && tools.length > 0 ? { tools } : {}),
      ...(detail ? { detail } : {}),
    })
  }
  return byIdePid
}

/**
 * Domain-agnostic host identity and machine-state routing store (`t-792434`).
 *
 * Holds only generic session-to-host-IDE PIDs, opaque machine-wide snapshots, and owner-rendered
 * per-IDE guidance records indexed by `idePid`. Performs zero process inspection, zero domain
 * diagnosis, and renders zero wording.
 */
export class HostIdentityState {
  private readonly sessionIdePids = new Map<string, number>()
  private readonly machineState = new Map<string, unknown>()
  private readonly hostGuidanceByNamespace = new Map<string, Map<number, HostTargetedGuidance>>()

  /** Record a session's host IDE PID when valid (positive integer). */
  recordIdePid(sessionKey: string, pid: unknown): void {
    if (typeof pid === "number" && Number.isInteger(pid) && pid > 0) {
      this.sessionIdePids.set(sessionKey, pid)
    }
  }

  /** Forget a deleted session's host IDE PID. */
  deleteSession(sessionKey: string): void {
    this.sessionIdePids.delete(sessionKey)
  }

  /** Store an opaque machine-wide publication and index any owner-rendered `guidance` array by `idePid`. */
  publishMachineState(publication: MachineStatePublication): void {
    this.machineState.set(publication.namespace, publication.value)
    const rawValue =
      publication.value && typeof publication.value === "object" && !Array.isArray(publication.value)
        ? (publication.value as { readonly guidance?: unknown })
        : undefined
    if (rawValue && Array.isArray(rawValue.guidance)) {
      this.hostGuidanceByNamespace.set(publication.namespace, parseHostTargetedGuidanceList(rawValue.guidance))
    } else if (this.hostGuidanceByNamespace.has(publication.namespace)) {
      this.hostGuidanceByNamespace.set(publication.namespace, new Map())
    }
  }

  /** Read the latest opaque machine-wide state stored under `namespace`. */
  machineStateOf(namespace: string): unknown {
    return this.machineState.get(namespace)
  }

  /** Project the session's host IDE PID and matching owner-rendered guidance into the session engine. */
  syncForEvaluation(engine: RizzstructionsEngine, sessionKey: string, idePid?: number): void {
    if (typeof idePid === "number" && Number.isInteger(idePid) && idePid > 0) {
      this.sessionIdePids.set(sessionKey, idePid)
      engine.setState(sessionKey, HOST_IDE_STATE_NAMESPACE, { pid: idePid })
    }
    const ownerPid = this.sessionIdePids.get(sessionKey)
    for (const [namespace, byIdePid] of this.hostGuidanceByNamespace) {
      const guidance = ownerPid !== undefined ? byIdePid.get(ownerPid) : undefined
      const projected: HostRoutedGuidanceState = guidance ? { guidance } : {}
      engine.setState(sessionKey, namespace, projected)
    }
  }

  /** Verify that a previously queued host-routed guidance warning is still active and unchanged. */
  isQueuedEffectStillValid(sessionKey: string, effect: HostRoutedGuidanceEffect): boolean {
    const ownerPid = this.sessionIdePids.get(sessionKey)
    if (ownerPid === undefined || ownerPid !== effect.idePid) return false
    const live = this.hostGuidanceByNamespace.get(effect.namespace)?.get(ownerPid)
    if (!live) return false
    return hostGuidanceDigest(live) === effect.digest
  }
}
