/**
 * The craft domains of the session: the overlays that cross the projects.
 *
 * A domain is never the project handbook a session works on - it sits beside it. It joins when
 * the work speaks of it, when a project handbook brings it along, or when the model names it.
 */

import { existsSync } from "node:fs"
import { join } from "node:path"
import { DOMAIN_KEEP_SCORE, matchDomainScopes } from "../classifier/identify.js"
import { LLM_AUTO_LOAD_CONFIDENCE } from "../classifier/llm-classifier.js"
import { recentWorkOf } from "./work.js"
import { normalizeDomain } from "./registry.js"
import type { HandbookContext } from "./handbook-context.js"
import type { HandbookStatus } from "./handbook-status.js"
import type { SessionState } from "./handbook-session.js"

export function createHandbookDomains(ctx: HandbookContext, status: HandbookStatus) {
  const { registry, options, logger, domainSignals, configDir, sessions } = ctx

    /**
     * Load the domains of the session.
     *
     * A domain contributes its own rules beside the project handbook. The skills of the
     * domains are not written here: the catalogue is shared by all sessions, so
     * `syncSessionSkills` gives them out and takes them back.
     */
    const loadDomains = async (sessionID: string) => {
      const current = sessions.state(sessionID)

      // Only a domain whose rules are on the disk may be called loaded. The rules themselves
      // travel with the transcript of the session: the service reads them from the disk and
      // delivers them like every other prompt.
      const carried = new Set<string>()

      for (const id of current.activeDomains.keys()) {
        const spec = registry.domains?.[id]
        if (!spec) continue
        const domain = normalizeDomain(spec)

        if (domain.rules) {
          const path = join(configDir, domain.rules)
          if (existsSync(path)) {
            carried.add(id)
          } else {
            logger.warn("the rules of the domain are not on the disk", { event: "rizzstructions.domain.rules.missing", session_id: sessionID, domain: id, path })
          }
        } else {
          // A domain without rules brings no craft into the session: it may not be called loaded.
          logger.info("the domain declares no rules", { event: "rizzstructions.domain.rules.absent", session_id: sessionID, domain: id })
        }
      }

      current.domainRules.clear()
      for (const id of carried) current.domainRules.add(id)
    }

    /**
     * The domains of the project handbook.
     *
     * A project handbook that names domains brings them along while it is worked on. The domains of the
     * project handbook that was worked on before leave again — unless the user named them explicitly.
     */
    const syncProjectDomains = (cur: SessionState, handbooks: readonly string[]) => {
      const declared = new Set(
        handbooks.flatMap((id) => registry.targets?.[id]?.domains ?? []).filter((id) => Boolean(registry.domains?.[id])),
      )

      for (const [id, activation] of [...cur.activeDomains]) {
        if (activation.source !== "project") continue
        if (declared.has(id)) continue
        cur.activeDomains.delete(id)
      }

      for (const id of declared) {
        if (cur.activeDomains.has(id)) continue
        cur.activeDomains.set(id, { source: "project" })
      }
    }

    /**
     * Layer 1: The domains whose hints match the work join the session - and the ones whose
     * work has left the session fall away again.
     *
     * Only the domains whose hints are written down are compared — that is the guardrail
     * that keeps a domain from being worn by accident. A domain that a project handbook brings along stays.
     */
    const applyMatchedDomains = async (sessionID: string) => {
      const current = sessions.state(sessionID)
      if (domainSignals.size === 0) return

      const work = recentWorkOf(current, options.cwd)
      // The craft that is at hand: the domains whose work the session still speaks of. One
      // phrase of the domain is enough to keep it on, more is needed to put it on.
      const atHand = new Set(
        matchDomainScopes(work, domainSignals, DOMAIN_KEEP_SCORE).map((match) => match.id),
      )
      const matches = matchDomainScopes(work, domainSignals)

      let changed = false
      const hasObservedWork = work.text.trim().length > 0 || current.recentPaths.length > 0

      // A domain that was turned on by a match falls away when the work leaves it.
      // After a reload or worktree move with no observed prompt/paths yet, keep restored domains.
      if (hasObservedWork) {
        for (const [id, activation] of [...current.activeDomains]) {
          if (activation.source !== "match") continue
          if (atHand.has(id)) continue
          current.activeDomains.delete(id)
          changed = true
          logger.info("the work matches no domain", { event: "rizzstructions.domain.unmatched", session_id: sessionID, domain: id })
        }
      }

      for (const match of matches) {
        if (current.activeDomains.has(match.id)) continue
        current.activeDomains.set(match.id, { source: "match" })
        changed = true
        logger.info("the work matches a domain", { event: "rizzstructions.domain.matched", session_id: sessionID, domain: match.id, score: match.score, reasons: match.reasons.join(",") })
      }

      if (!changed) return
      await loadDomains(sessionID)
      await status.publishTargetState(sessionID, current)
      status.publishTargetStatus(sessionID, current)
    }

    /**
     * Layer 2: The domains the model names join the session as overlays.
     *
     * The model may name a domain when the work is about it, even when the words of the
     * request carry none of the hints of the domain. The domain joins beside the project handbook that
     * is worked on - it is never changed here - and a domain that declares no
     * hints stays off.
     */
    const applyLlmDomains = async (
      sessionID: string,
      domains: readonly { id: string; confidence: number }[] | undefined,
    ): Promise<boolean> => {
      const current = sessions.state(sessionID)
      let changed = false

      for (const dom of domains ?? []) {
        if (dom.confidence < LLM_AUTO_LOAD_CONFIDENCE) continue
        if (!registry.domains?.[dom.id]) continue
        if (!domainSignals.has(dom.id)) continue
        if (current.activeDomains.has(dom.id)) continue
        current.activeDomains.set(dom.id, { source: "llm" })
        changed = true
        logger.info("the model named a domain", { event: "rizzstructions.domain.identified", session_id: sessionID, domain: dom.id, confidence: dom.confidence, layer: "llm" })
      }

      if (!changed) return false
      await loadDomains(sessionID)
      await status.publishTargetState(sessionID, current)
      status.publishTargetStatus(sessionID, current)
      return true
    }


  return { loadDomains, syncProjectDomains, applyMatchedDomains, applyLlmDomains }
}

/** The craft domains of the session. */
export interface HandbookDomains {
  /** Loads the domains of the session. */
  readonly loadDomains: (sessionID: string) => Promise<void>
  /** The domains the project handbook of the session brings along. */
  readonly syncProjectDomains: (cur: SessionState, handbooks: readonly string[]) => void
  /** The domains whose hints match the work join the session. */
  readonly applyMatchedDomains: (sessionID: string) => Promise<void>
  /** The domains the model names join the session as overlays. */
  readonly applyLlmDomains: (
    sessionID: string,
    domains: readonly { id: string; confidence: number }[] | undefined,
  ) => Promise<boolean>
}
