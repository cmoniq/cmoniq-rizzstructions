/**
 * The `use` scope of the project handbooks: the usage manuals that join the session.
 *
 * A usage manual contributes its own rules and its own MCP servers beside the project handbook
 * the session works on. The skills of the manuals are not written here: the catalogue of the
 * server is shared by all sessions, so it is `syncSessionSkills` that gives them out and takes
 * them back.
 */

import { matchUseScopes } from "../classifier/identify.js"
import { fetchServiceState } from "../service/client.js"
import { overlaysToRemove, recentWorkOf } from "./work.js"
import { normalizeTargetScopes } from "./registry.js"
import { MANUALS_STATE_NAMESPACE } from "./session-scopes.js"
import type { McpServerSpec } from "./types.js"
import type { HandbookContext } from "./handbook-context.js"
import type { HandbookStatus } from "./handbook-status.js"

export function createHandbookScopes(ctx: HandbookContext, status: HandbookStatus) {
  const { registry, options, logger, useSignalsByTarget, sessions } = ctx

    /**
     * Load the `use` overlays of the session.
     *
     * An overlay contributes its own rules and its own MCP servers beside the `develop`
     * scope. The skills of the overlays are not written here: the catalogue of the server is
     * shared by all sessions, so it is `syncSessionSkills` that gives them out and takes
     * them back.
     */
    const loadUseScopes = async (sessionID: string) => {
      const current = sessions.state(sessionID)
      const servers: McpServerSpec[] = []

      // The rules of an overlay travel with the transcript of the session: the service reads
      // them from the disk and delivers them like every other prompt.
      for (const id of current.useTargets) {
        const spec = registry.targets?.[id]
        if (!spec) continue
        const use = normalizeTargetScopes(spec).use
        if (!use) continue

        for (const server of use.mcpServers) servers.push(server)
      }

      await ctx.registerMcpServers(servers)
    }

    /**
     * Layer 1: The overlays whose `use` scope matches the work join the session - and the
     * ones whose work has left the session fall away again.
     *
     * Only the project handbooks whose `use` scope was written down are compared — that
     * keeps a usage manual from joining by accident. A project handbook is never an overlay
     * of itself through a match.
     *
     * The work that is at hand decides both: an overlay that the work speaks of joins, and
     * an overlay that a match put on falls away when the work moves on (SRQ-RIZ-016).
     *
     * In a session with a focus no word decides: the service names the overlays that the tool
     * calls of the session selected and the ones that the focus names (SRQ-RIZ-003).
     */
    const applyMatchedUseScopes = async (sessionID: string) => {
      const current = sessions.state(sessionID)
      const manuals = await fetchServiceState(ctx.program, sessionID, MANUALS_STATE_NAMESPACE, ctx.service)
      if (Array.isArray(manuals)) return await wearManuals(sessionID, manuals)
      if (useSignalsByTarget.size === 0) return

      const work = recentWorkOf(current, options.cwd)
      const matches = matchUseScopes(work, useSignalsByTarget)
      const atHand = new Set(matches.map((match) => match.id))

      let changed = false
      const hasObservedWork = work.text.trim().length > 0 || current.recentPaths.length > 0

      // An overlay that was turned on by a match falls away when the work leaves it.
      // After a reload or worktree move with no observed prompt/paths yet, keep restored overlays.
      if (hasObservedWork) {
        for (const id of overlaysToRemove(current.useTargets, atHand)) {
          current.useTargets.delete(id)
          changed = true
          logger.info("the work matches no project handbook", { event: "rizzstructions.use.unmatched", session_id: sessionID, target: id })
        }
      }

      for (const match of matches) {
        if (current.handbooks.includes(match.id)) continue
        if (current.useTargets.has(match.id)) continue
        current.useTargets.add(match.id)
        changed = true
        logger.info("the work matches a project handbook", { event: "rizzstructions.use.matched", session_id: sessionID, target: match.id, score: match.score, reasons: match.reasons.join(",") })
      }

      if (changed) await publishUseScopes(sessionID)
    }

    /** The overlays that the service named take the place of the ones the session has. */
    const wearManuals = async (sessionID: string, manuals: readonly string[]) => {
      const current = sessions.state(sessionID)
      if (manuals.length === current.useTargets.size && manuals.every((id) => current.useTargets.has(id))) return
      current.useTargets = new Set(manuals)
      logger.info("the service named the usage manuals", { event: "rizzstructions.use.selected", session_id: sessionID, use: manuals.join("|") })
      await publishUseScopes(sessionID)
    }

    /** Load the overlays of the session and show them. */
    const publishUseScopes = async (sessionID: string) => {
      const current = sessions.state(sessionID)
      await loadUseScopes(sessionID)
      await status.publishTargetState(sessionID, current)
      status.publishTargetStatus(sessionID, current)
    }

  return { loadUseScopes, applyMatchedUseScopes }
}

/** The usage manuals of the session. */
export interface HandbookScopes {
  /** Loads the `use` overlays of the session. */
  readonly loadUseScopes: (sessionID: string) => Promise<void>
  /** The overlays whose `use` scope matches the work join the session. */
  readonly applyMatchedUseScopes: (sessionID: string) => Promise<void>
}
