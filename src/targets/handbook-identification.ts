/**
 * The identification of the work of a session.
 *
 * The layers of the identification live in the service: the deterministic signals of the
 * registry and, when they do not decide, the model of the machine. The adapter asks the service
 * and uses the answer; it never asks a model itself.
 */

import { askServiceForIdentification } from "../service/client.js"
import { LLM_AUTO_LOAD_CONFIDENCE, LLM_TENTATIVE_CONFIDENCE } from "../classifier/llm-classifier.js"
import { handbookPlainNames, handbooksOf } from "./join.js"
import { readGitRemoteHint } from "./helpers.js"
import { handbookWorkOf } from "./work.js"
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
}

export function createHandbookIdentification(ctx: HandbookContext, deps: HandbookIdentificationDeps) {
  const { options, logger, program, service } = ctx
  const { loadSet, domains, status } = deps

    /**
     * The identification of a piece of work of a session — the service decides.
     *
     * The layers of the identification live in the service: the deterministic signals of the
     * registry and, when they do not decide, the model of the machine. The adapter asks the
     * service and uses the answer; it never asks a model itself.
     */
    const identifyWithService = async (
      sessionID: string,
      workText: string,
      paths: readonly string[],
      preferModel = false,
    ): Promise<TargetIdentificationResult | undefined> => {
      const cwd = options.cwd
      const repo = readGitRemoteHint(cwd)
      const answer = await askServiceForIdentification(
        {
          program,
          session: sessionID,
          workText,
          paths: [...paths],
          ...(cwd ? { cwd } : {}),
          ...(repo ? { repo } : {}),
          ...(preferModel ? { preferModel: true } : {}),
        },
        service,
      )
      if (!answer) {
        // Without the service there is no identification: the deterministic layers of the
        // adapter stay out of it, and the reason of the missing answer is in the log.
        logger.warn("the service of the machine cannot be reached", { event: "rizzstructions.derive.failed", session_id: sessionID, reason: "the service of the machine cannot be reached" })
        return undefined
      }
      if (!answer.ok) {
        logger.warn("the service of the machine refused the request", { event: "rizzstructions.derive.failed", session_id: sessionID, reason: answer.error.message })
        return undefined
      }
      const identification = answer.identification
      logger.info("the service of the machine named the project handbook", { event: "rizzstructions.derive.answered", session_id: sessionID, layer: identification.layer, target: identification.target, work: workText.slice(0, 120) })
      return identification
    }

    /**
     * What the switch needs from the adapter: the rules of a project handbook, the status, the log.
     */
    const switchDeps = {
      loadSet,
      publishInjection: options.publishInjection,
      log: logger,
    }

    /**
     * The initial assignment of the session: the service decides, the signals first and the model
     * when they do not decide.
     *
     * It happens in the turn of the first request, so that the rules of the project handbook
     * that fits the work travel with the transcript of that very turn.
     */
    const assignInitialTarget = async (sessionID: string, current: SessionState): Promise<void> => {
      if (current.derived) {
        // A session that came back from a record keeps the scope it wore: the service has to
        // know it, so that the rules of the project handbook travel with the transcript of
        // this turn.
        await status.publishTargetState(sessionID, current)
        return
      }
      if (!current.request) return
      const cwd = options.cwd
      const identification = await identifyWithService(sessionID, current.request, [
        ...handbookWorkOf(current.digest).paths,
        ...(cwd ? [cwd] : []),
      ])

      if (identification && identification.layer === "llm") {
        current.derived = true
        await domains.applyLlmDomains(sessionID, identification.domains)
        if (identification.unmatched || identification.confidence < LLM_TENTATIVE_CONFIDENCE) {
          current.unmatched = true
          await loadSet(sessionID, [])
          status.publishWatcherState(sessionID, current, "the first request of the user", {
            phrase: identification.phrase,
            unmatched: true,
          })
        } else if (identification.confidence < LLM_AUTO_LOAD_CONFIDENCE && identification.target !== "general") {
          // Tentative match: stay on general, re-check on next concrete signal!
          current.unmatched = false
          current.tentative = true
          await loadSet(sessionID, [])
          status.publishWatcherState(sessionID, current, "tentative classification", {
            phrase: identification.phrase,
            suggested: handbooksOf(identification),
          })
        } else {
          current.unmatched = false
          const handbooks = handbooksOf(identification)
          await loadSet(sessionID, handbooks)
          options.publishInjection?.(
            sessionID,
            "project-handbooks",
            "rules",
            `The rules of the ${handbookPlainNames(handbooks)} set travel with the transcript.`,
            handbooks.join(","),
          )
          logger.info("the model named the set of the project handbooks", { event: "rizzstructions.set.derived", layer: "llm", session_id: sessionID, target: handbooks.join(",") })
          status.publishWatcherState(sessionID, current, "the first request of the user", {
            phrase: identification.phrase,
          })
        }
      } else if (identification) {
        // The signals decided — or they decided because the model was not there.
        current.derived = true
        current.unmatched = false
        const handbooks = handbooksOf(identification)
        await loadSet(sessionID, handbooks)
        options.publishInjection?.(
          sessionID,
          "project-handbooks",
          "rules",
          `The rules of the ${handbookPlainNames(handbooks)} set travel with the transcript.`,
          handbooks.join(","),
        )
        logger.info("the set of the project handbooks was derived", { event: "rizzstructions.set.derived", layer: identification.layer, session_id: sessionID, target: handbooks.join(","), reason: identification.reason })
        status.publishWatcherState(sessionID, current, "deterministic signal", {
          phrase: identification.phrase,
        })
      }
    }


  return { identifyWithService, assignInitialTarget }
}

/** The identification of the work of a session. */
export interface HandbookIdentification {
  /** The identification of a piece of work of a session - the service decides. */
  readonly identifyWithService: (
    sessionID: string,
    workText: string,
    paths: readonly string[],
    preferModel?: boolean,
  ) => Promise<TargetIdentificationResult | undefined>
  /** The initial assignment of the session: the service decides. */
  readonly assignInitialTarget: (sessionID: string, current: SessionState) => Promise<void>
}
