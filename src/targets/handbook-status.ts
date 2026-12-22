/**
 * What the badge and the watcher show.
 *
 * The badge carries the project handbook of the session and the overlays beside it; the watcher
 * carries the conclusion of the last look at the work. Both are published to the host, and the
 * state of the session travels to the service with them.
 */

import { publishServiceState } from "../service/client.js"
import { developSkillsOf, handbookPlainNames, sameHandbooks } from "./join.js"
import { escapeRegExp } from "./helpers.js"
import { normalizeDomain, normalizeTargetScopes } from "./registry.js"
import type { ActiveDomainScope, ActiveUseScope, TargetSessionSnapshot } from "./types.js"
import type { HandbookContext } from "./handbook-context.js"
import type { SessionState } from "./handbook-session.js"

/** How many looks the watcher keeps. */
const MAX_LOOKS = 3

export function createHandbookStatus(ctx: HandbookContext) {
  const { registry, options, logger, wrapText, service } = ctx

    /** The `use` overlays of the session, as the snapshot states them. */
    const activeUseScopes = (cur: SessionState): ActiveUseScope[] => {
      const out: ActiveUseScope[] = []
      for (const id of cur.useTargets) {
        const spec = registry.targets?.[id]
        if (!spec) continue
        const use = normalizeTargetScopes(spec).use
        if (!use) continue
        out.push({
          id,
          ...(use.name ? { name: use.name } : {}),
          skills: [...use.skills],
          ...(use.rules ? { rules: use.rules } : {}),
        })
      }
      return out
    }

    /** The domains of the session, as the snapshot states them. */
    const activeDomainScopes = (cur: SessionState): ActiveDomainScope[] => {
      const out: ActiveDomainScope[] = []
      for (const [id, activation] of cur.activeDomains) {
        const spec = registry.domains?.[id]
        if (!spec) continue
        const domain = normalizeDomain(spec)
        out.push({
          id,
          source: activation.source,
          ...(domain.rules ? { rules: domain.rules } : {}),
          skills: [...domain.skills],
        })
      }
      return out
    }

    /**
     * Publish the state of the session to the service.
     *
     * The service uses the published state for the conditional instructions of the session
     * (SRQ-RIZ-040): it decides what is due with the project handbook and the overlays the
     * program knows, and not with a derivation of its own.
     */
    const publishTargetState = async (sessionID: string, cur: SessionState): Promise<void> => {
      const snapshot: TargetSessionSnapshot = {
        handbooks: [...cur.handbooks],
        derived: cur.derived,
        unmatched: cur.unmatched,
        skills: developSkillsOf(registry, cur.handbooks),
        lastPrompt: cur.lastPrompt,
        useTargets: activeUseScopes(cur),
        activeDomains: activeDomainScopes(cur),
      }
      await publishServiceState({ program: ctx.program, session: sessionID, namespace: "target", value: snapshot }, service)
    }

    /** Publishes what the badge shows: the project handbook and the overlays beside it. */
    const publishTargetStatus = (sessionID: string, cur: SessionState) => {
      options.publishStatus?.(sessionID, {
        target: {
          id: cur.handbooks[0] ?? "general",
          handbooks: [...cur.handbooks],
          // Whether the project handbook of the session has been decided. The record keeps the decision,
          // so that a session that starts again takes it back instead of deriving it
          // again — the derivation would read another message than the first one.
          derived: cur.derived,
          lastPrompt: cur.lastPrompt,
          recentPaths: [...cur.recentPaths],
          skills: developSkillsOf(registry, cur.handbooks),
          useTargets: [...cur.useTargets].map((id) => {
            const spec = registry.targets?.[id]
            const name = spec ? normalizeTargetScopes(spec).use?.name : undefined
            return { id, ...(name ? { name } : {}) }
          }),
          // Only a domain whose rules are in the session is shown: a domain that carries
          // nothing of itself may not be called loaded.
          domains: [...cur.activeDomains.keys()]
            .filter((id) => cur.domainRules.has(id))
            .map((id) => {
              const activation = cur.activeDomains.get(id)
              return { id, source: activation?.source ?? "match" }
            }),
        },
      })
    }


    /**
     * The conclusion of a look: the handbooks the phrase does not name yet are put in front of it.
     */
    const judgementLine = (ids: readonly string[], phrase?: string): string => {
      if (!phrase) return ""
      const missing = ids.filter((id) => !new RegExp(`(^|\\W)${escapeRegExp(id)}(\\W|$)`, "i").test(phrase))
      return missing.length === 0 ? phrase : `${missing.join(" and ")} ${phrase}`
    }

    const publishWatcherState = (
      sessionID: string,
      current: SessionState,
      looked: string,
      judgement: { phrase?: string; suggested?: readonly string[]; unmatched?: boolean } = {},
    ) => {
      const suggested = judgement.suggested
      const changed = suggested !== undefined && !sameHandbooks(suggested, current.handbooks)
      const ids = suggested ?? current.handbooks
      const set = handbookPlainNames(ids)
      // The watcher names one project handbook: the first of the set, so the sidebar can wear its colour.
      const target = ids[0]
      const conclusion = judgement.unmatched
        ? "no project handbook was identified"
        : judgementLine(ids, judgement.phrase) || (changed ? `the work looks like ${set} now` : `the work still looks like ${handbookPlainNames(current.handbooks)}`)
      const reason = wrapText(conclusion).join("\n")
      const at = Date.now()
      const verdict = changed ? "suggested" : "watched"
      const published = options.readStatus?.(sessionID).history?.["project-handbooks"] ?? []
      const history = [{ at, verdict, reason, target }, ...published].slice(0, MAX_LOOKS)
      options.publishStatus?.(sessionID, {
        watchers: {
          "project-handbooks": { id: "project-handbooks", at, verdict, reason, target },
        },
        history: {
          "project-handbooks": history,
        },
      })
      logger.info("the work of the session was looked at", { event: "rizzstructions.look.answered", session_id: sessionID, trigger: looked, verdict, conclusion })
    }


  return { activeUseScopes, activeDomainScopes, publishTargetState, publishTargetStatus, publishWatcherState }
}

/** What the badge and the watcher show. */
export interface HandbookStatus {
  /** The `use` overlays of the session, as the snapshot states them. */
  readonly activeUseScopes: (cur: SessionState) => ActiveUseScope[]
  /** The domains of the session, as the snapshot states them. */
  readonly activeDomainScopes: (cur: SessionState) => ActiveDomainScope[]
  /** Publish the state of the session to the service. */
  readonly publishTargetState: (sessionID: string, cur: SessionState) => Promise<void>
  /** Publishes what the badge shows: the project handbook and the overlays beside it. */
  readonly publishTargetStatus: (sessionID: string, cur: SessionState) => void
  /** Publishes the conclusion of a look at the work. */
  readonly publishWatcherState: (
    sessionID: string,
    current: SessionState,
    looked: string,
    judgement?: { phrase?: string; suggested?: readonly string[]; unmatched?: boolean },
  ) => void
}
