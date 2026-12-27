/**
 * The state of the sessions of the delivery.
 *
 * The memory of the plugin goes away with every reload of the host, so a session that starts
 * again takes its state from the record of the session: the scopes it wore, the domains it
 * carried and the project handbook that was decided for it.
 */

import { domainSourceOf } from "./helpers.js"
import type { ProjectHandbooksOptions } from "./handbook-types.js"

/** What made a domain active: a project handbook brought it, the work matched it, or the classifier named it. */
export interface DomainActivation {
  readonly source: "project" | "match" | "llm"
}

export interface SessionState {
  /** The project handbooks of the session: the repository and one project nested in it. */
  handbooks: string[]
  derived: boolean
  unmatched: boolean
  lastPrompt: string
  /**
   * The `use` overlays of the session.
   *
   * The project handbooks are few, the overlays are many: a session may carry
   * several usage manuals, each keeping its own place.
   */
  useTargets: Set<string>
  /**
   * The domains that are active: the id of the domain, and what made it active.
   *
   * A domain is an overlay that crosses the projects. It never takes the place of the
   * project handbook that is worked on, nor of a `use` scope — it sits beside them.
   */
  activeDomains: Map<string, DomainActivation>
  /**
   * The domains whose rules are in the session.
   *
   * A domain that is active but whose rules could not be read carries nothing of itself
   * into the session, so the badge may not call it loaded.
   */
  domainRules: Set<string>
  /**
   * Whether the state of this session was taken from the record of the session: the memory
   * of the plugin is gone with a reload of the host, so the skills have to be pushed again.
   */
  restored?: boolean
  lastStatus?: string
  /** Announcement emitted once on the next context render after an immediate handbook switch. */
  pendingSwitchLine?: string
  digest: string[]
  recentPaths: string[]
}

/**
 * The sessions of the delivery.
 *
 * The state of every session lives here, and with it the record the state comes back from when
 * the session starts again.
 */
export class SessionStates {
  private readonly sessions = new Map<string, SessionState>()

  constructor(private readonly options: ProjectHandbooksOptions) {}

  /**
   * The state of a session, taken from the record of the session when the session starts again.
   *
   * The memory of the plugin goes away with every reload of the host, and a session that
   * starts again would claim that it wears no overlay and no domain. The record of the
   * session outlives the reload and carries the scopes the session wears.
   */
  private restorePersistedState(sessionID: string, cur: SessionState): void {
    const record = this.options.readStatus?.(sessionID)
    const lastSpoken = record?.injections?.["loaded"]?.text
    if (typeof lastSpoken === "string" && lastSpoken.length > 0) {
      cur.lastStatus = lastSpoken
    }

    const persisted = record?.target
    if (!persisted) return
    cur.restored = true

    for (const scope of persisted.useTargets ?? []) {
      cur.useTargets.add(scope.id)
    }

    for (const domain of persisted.domains ?? []) {
      cur.activeDomains.set(domain.id, {
        source: domainSourceOf(domain.source),
      })
      // A domain of the record is worn: its rules reached the session.
      cur.domainRules.add(domain.id)
    }

    if (typeof persisted.lastPrompt === "string" && persisted.lastPrompt.length > 0) {
      cur.lastPrompt = persisted.lastPrompt
    }
    if (Array.isArray(persisted.recentPaths)) {
      for (const p of persisted.recentPaths) {
        if (typeof p === "string" && p.length > 0) cur.recentPaths.push(p)
      }
    }

    // The assigned project handbooks outlive a host reload so neutral follow-up turns
    // keep the handbook until the service observes a new work target.
    const handbooks = persisted.handbooks ?? (persisted.id ? [persisted.id] : [])
    if (handbooks.length > 0 && persisted.derived === true) {
      cur.handbooks = [...handbooks]
      cur.derived = true
    }
  }

  /** The state of a session, taken from the record of the session when the session starts again. */
  state(sessionID: string): SessionState {
    let cur = this.sessions.get(sessionID)
    if (!cur) {
      cur = {
        handbooks: [],
        derived: false,
        unmatched: false,
        lastPrompt: "",
        useTargets: new Set<string>(),
        activeDomains: new Map<string, DomainActivation>(),
        domainRules: new Set<string>(),
        digest: [],
        recentPaths: [],
      }
      this.restorePersistedState(sessionID, cur)
      this.sessions.set(sessionID, cur)
    }
    return cur
  }

  /** Give the state of a session back when the session goes away. */
  release(sessionID: string): void {
    this.sessions.delete(sessionID)
  }
}

