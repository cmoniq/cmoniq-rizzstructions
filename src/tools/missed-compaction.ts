import type { Event } from "@cmoniq/cmoniq-ide-adapter"
import type { ServiceMoment } from "../service/protocol.js"
import type { SessionState } from "./session-state.js"

/**
 * A compaction that the service did not hear of.
 *
 * The service remembers over a restart which texts the context of a session holds. When it is
 * down at the moment of a compaction, it goes on believing that they are still there. The state
 * of the session therefore notes the compaction, and the next event of the work hands it on.
 */

/** The events of the work: a missed compaction goes along with the next one of them. */
const WORK_EVENTS: ReadonlySet<Event["kind"]> = new Set(["prompt", "tool.before", "tool.after"])

/** The moments to ask the service for, led by the compaction it did not hear of. */
export function withMissedCompaction(
  kind: Event["kind"],
  moments: readonly ServiceMoment[],
  state: SessionState,
): readonly ServiceMoment[] {
  return state.missedCompaction && WORK_EVENTS.has(kind) ? ["compaction", ...moments] : moments
}

/** Note whether the service heard of the last compaction. */
export function noteCompaction(moments: readonly ServiceMoment[], reachable: boolean, state: SessionState): void {
  if (moments.includes("compaction")) state.missedCompaction = !reachable
}
