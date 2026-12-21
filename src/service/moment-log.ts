import type { ServiceMomentRecord, ServiceSession } from "./protocol.js"

/**
 * The moments the service recorded, per program.
 *
 * The log is what a program reads when it asks what happened since its last cursor: a moment
 * is read once, and a program that asks again reads nothing.
 */
export class MomentLog {
  /** The moments of every program. */
  private readonly moments = new Map<string, ServiceMomentRecord[]>()

  /** The service records a moment of a session, so that a program may read it. */
  record(session: ServiceSession, name: string, payload?: Record<string, unknown>): void {
    const list = this.moments.get(session.program) ?? []
    list.push({ session: session.session, name, ...(payload ? { payload } : {}) })
    this.moments.set(session.program, list)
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
