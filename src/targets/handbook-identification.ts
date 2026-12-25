/**
 * The identification of the work of a session.
 *
 * All handbook resolution lives in the persistent rizzstructions service: this adapter sends
 * prompts and writing/shell tool observations to `POST /identify` and applies the returned
 * handbook set (loading MCP servers, publishing status/state, and announcing switches).
 */

import { askServiceForIdentification } from "../service/client.js"
import { isShellTool, isWritingTool } from "../service/handbook-resolution.js"
import { LLM_AUTO_LOAD_CONFIDENCE, LLM_TENTATIVE_CONFIDENCE } from "../classifier/llm-classifier.js"
import { handbookPlainNames, handbooksOf, sameHandbooks } from "./join.js"
import { readGitRemoteHint } from "./helpers.js"
import { activateFittingSet, type SwitchDeps } from "./switch.js"
import type { TargetIdentificationResult } from "./types.js"
import type { HandbookContext } from "./handbook-context.js"
import type { HandbookDomains } from "./handbook-domains.js"
import type { HandbookStatus } from "./handbook-status.js"
import type { SessionState } from "./handbook-session.js"

/** What the identification needs from the delivery. */
export interface HandbookIdentificationDeps {
  /** Loads the scope of the project handbooks into the session. */
  readonly loadSet: (sessionID: string, handbooks: readonly string[]) => Promise<void>
  /** The craft domains of the session. */
  readonly domains: HandbookDomains
  /** What the badge and the watcher show. */
  readonly status: HandbookStatus
  /** What the switch needs from the delivery. */
  readonly switchDeps: SwitchDeps
}

export function createHandbookIdentification(ctx: HandbookContext, deps: HandbookIdentificationDeps) {
  const { options, logger, service } = ctx
  const { loadSet, domains, status, switchDeps } = deps

  const requestService = async (
    sessionID: string,
    payload: {
      readonly workText: string
      readonly tool?: string
      readonly path?: string
      readonly command?: string
      readonly currentHandbooks?: readonly string[]
      readonly derived?: boolean
    },
  ): Promise<TargetIdentificationResult | undefined> => {
    const cwd = options.cwd
    const repo = readGitRemoteHint(cwd)
    const answer = await askServiceForIdentification(
      {
        program: ctx.program,
        session: sessionID,
        workText: payload.workText,
        ...(payload.tool ? { tool: payload.tool } : {}),
        ...(payload.path ? { path: payload.path } : {}),
        ...(payload.command ? { command: payload.command } : {}),
        ...(payload.currentHandbooks ? { currentHandbooks: [...payload.currentHandbooks] } : {}),
        ...(payload.derived ? { derived: true } : {}),
        ...(cwd ? { cwd } : {}),
        ...(repo ? { repo } : {}),
      },
      service,
    )
    if (!answer) {
      logger.warn("the service of the machine cannot be reached", {
        event: "rizzstructions.derive.failed",
        session_id: sessionID,
        reason: "the service of the machine cannot be reached",
      })
      return undefined
    }
    if (!answer.ok) {
      if (answer.error.kind !== "no-signal") {
        logger.warn("the service of the machine refused the request", {
          event: "rizzstructions.derive.failed",
          session_id: sessionID,
          reason: answer.error.message,
        })
      }
      return undefined
    }
    const identification = answer.identification
    logger.info("the service of the machine named the project handbook", {
      event: "rizzstructions.derive.answered",
      session_id: sessionID,
      layer: identification.layer,
      target: identification.target,
      work: (payload.workText || payload.path || payload.command || "").slice(0, 120),
    })
    return identification
  }

  /** Resolve project handbooks for a developer prompt through the persistent service. */
  const resolveForPrompt = async (
    sessionID: string,
    current: SessionState,
    text: string,
  ): Promise<string | undefined> => {
    if (!text.trim()) {
      await status.publishTargetState(sessionID, current)
      return undefined
    }
    const identification = await requestService(sessionID, {
      workText: text,
      currentHandbooks: current.handbooks,
      derived: current.derived,
    })

    if (!identification) {
      await status.publishTargetState(sessionID, current)
      return undefined
    }

    if (identification.layer === "llm") {
      await domains.applyLlmDomains(sessionID, identification.domains)
      if (identification.unmatched || identification.confidence < LLM_TENTATIVE_CONFIDENCE) {
        current.derived = true
        current.unmatched = true
        await loadSet(sessionID, [])
        status.publishWatcherState(sessionID, current, "the prompt of the developer", {
          phrase: identification.phrase,
          unmatched: true,
        })
        return undefined
      }
      if (identification.confidence < LLM_AUTO_LOAD_CONFIDENCE && identification.target !== "general") {
        current.derived = true
        current.unmatched = false
        await loadSet(sessionID, [])
        status.publishWatcherState(sessionID, current, "tentative classification", {
          phrase: identification.phrase,
          suggested: handbooksOf(identification),
        })
        return undefined
      }
    }

    const next = handbooksOf(identification)
    const wasDerived = current.derived
    const hadHandbooks = current.handbooks.length > 0
    current.derived = true
    current.unmatched = false

    if (wasDerived && sameHandbooks(next, current.handbooks)) {
      await status.publishTargetState(sessionID, current)
      status.publishTargetStatus(sessionID, current)
      return undefined
    }

    if (next.length === 0) {
      await loadSet(sessionID, [])
      return undefined
    }

    if (wasDerived && hadHandbooks) {
      status.publishWatcherState(sessionID, current, "the prompt of the developer", {
        phrase: identification.phrase,
        suggested: next,
      })
      return await activateFittingSet(sessionID, current, next, switchDeps)
    }

    await loadSet(sessionID, next)
    options.publishInjection?.(
      sessionID,
      "project-handbooks",
      "rules",
      `The rules of the ${handbookPlainNames(next)} set travel with the transcript.`,
      next.join(","),
    )
    logger.info("the set of the project handbooks was derived", {
      event: "rizzstructions.set.derived",
      layer: identification.layer,
      session_id: sessionID,
      target: next.join(","),
      reason: identification.reason,
    })
    status.publishWatcherState(sessionID, current, identification.layer === "llm" ? "the first request of the user" : "deterministic signal", {
      phrase: identification.phrase,
    })
    return undefined
  }

  /** Forward a writing or shell tool call to the persistent service and apply any switch immediately. */
  const resolveForTool = async (
    sessionID: string,
    current: SessionState,
    call: { readonly tool: string; readonly path?: string; readonly command?: string },
  ): Promise<string | undefined> => {
    if (!isWritingTool(call.tool) && !isShellTool(call.tool)) return undefined
    const identification = await requestService(sessionID, {
      workText: "",
      tool: call.tool,
      ...(call.path ? { path: call.path } : {}),
      ...(call.command ? { command: call.command } : {}),
      currentHandbooks: current.handbooks,
      derived: current.derived,
    })
    if (!identification) return undefined
    const next = handbooksOf(identification)
    if (sameHandbooks(next, current.handbooks)) return undefined

    const hadHandbooks = current.handbooks.length > 0
    current.derived = true
    current.unmatched = false
    if (next.length === 0) {
      await loadSet(sessionID, [])
      return undefined
    }
    status.publishWatcherState(sessionID, current, `tool ${call.tool}`, {
      phrase: identification.phrase,
      suggested: next,
    })
    if (hadHandbooks) {
      return await activateFittingSet(sessionID, current, next, switchDeps)
    }
    await loadSet(sessionID, next)
    return undefined
  }

  return { resolveForPrompt, resolveForTool }
}

/** The identification of the work of a session. */
export interface HandbookIdentification {
  /** Resolve project handbooks for a developer prompt through the service. */
  readonly resolveForPrompt: (
    sessionID: string,
    current: SessionState,
    text: string,
  ) => Promise<string | undefined>
  /** Resolve project handbooks for a writing or shell tool call through the service. */
  readonly resolveForTool: (
    sessionID: string,
    current: SessionState,
    call: { readonly tool: string; readonly path?: string; readonly command?: string },
  ) => Promise<string | undefined>
}
