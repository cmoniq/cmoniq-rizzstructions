import type { ServiceMomentRecord, ServiceSession } from "./protocol.js"

/**
 * The moments the service recorded, per program.
 *
 * The log is what a program reads when it asks what happened since its last cursor: a moment
 * is read once, and a program that asks again reads nothing.
 */
/** Listener notified whenever a new moment is appended for a program. */
export type MomentListener = (record: ServiceMomentRecord, cursor: number) => void

export class MomentLog {
  /** The moments of every program. */
  private readonly moments = new Map<string, ServiceMomentRecord[]>()
  /** Live subscribers per program for SSE moment streams. */
  private readonly listeners = new Map<string, Set<MomentListener>>()

  /** The service records a moment of a session, so that a program may read it. */
  record(session: ServiceSession, name: string, payload?: Record<string, unknown>): void {
    const list = this.moments.get(session.program) ?? []
    const entry: ServiceMomentRecord = { session: session.session, name, ...(payload ? { payload } : {}) }
    list.push(entry)
    this.moments.set(session.program, list)
    const cursor = list.length
    const subscribers = this.listeners.get(session.program)
    if (!subscribers) return
    for (const listener of [...subscribers]) {
      try {
        listener(entry, cursor)
      } catch {
        // One broken stream subscriber must never prevent other subscribers or the service from progressing.
      }
    }
  }

  /** Subscribe to moments appended for a program; returns an unsubscribe callback. */
  subscribe(program: string, listener: MomentListener): () => void {
    let set = this.listeners.get(program)
    if (!set) {
      set = new Set<MomentListener>()
      this.listeners.set(program, set)
    }
    set.add(listener)
    return () => {
      set.delete(listener)
      if (set.size === 0) this.listeners.delete(program)
    }
  }

  /**
   * The moments a program has not seen yet.
   *
   * The caller keeps the cursor it received and asks for what came after it.
   */
  momentsOf(program: string, after = 0): { readonly moments: readonly ServiceMomentRecord[]; readonly cursor: number } {
    const list = this.moments.get(program) ?? []
    return { moments: list.slice(after), cursor: list.length }
  }
}
