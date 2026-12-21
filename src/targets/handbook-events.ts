/**
 * The events the delivery of the project handbooks answers.
 *
 * The prompt and the tool call carry the work of the session; the turn that follows them speaks
 * what the delivery knows. The release of the session happens when it ends.
 */

import { advanceWriteDrift, evaluatePromptDrift, LONG_MESSAGE_CHARS, promptReclassificationTrigger } from "./drift.js"
import { handbookPlainNames, handbooksOf, sameHandbooks } from "./join.js"
import { handbookWorkOf } from "./work.js"
import { normalizeTargetScopes } from "./registry.js"
import { activateFittingSet, pushDivergenceNotice } from "./switch.js"
import { LLM_AUTO_LOAD_CONFIDENCE } from "../classifier/llm-classifier.js"
import type { SwitchDeps } from "./switch.js"
import type { HandbookContext } from "./handbook-context.js"
import type { HandbookDomains } from "./handbook-domains.js"
import type { HandbookIdentification } from "./handbook-identification.js"
import type { HandbookScopes } from "./handbook-scopes.js"
import type { HandbookStatus } from "./handbook-status.js"
import type { ProjectHandbooksEvent } from "./handbook-types.js"

/** What the events need from the delivery. */
export interface HandbookEventDeps {
  /** What the badge and the watcher show. */
  readonly status: HandbookStatus
  /** The usage manuals of the session. */
  readonly scopes: HandbookScopes
  /** The craft domains of the session. */
  readonly domains: HandbookDomains
  /** The identification of the work of the session. */
  readonly identification: HandbookIdentification
  /** Loads the scope of the project handbooks into the session. */
  readonly loadSet: (sessionID: string, handbooks: readonly string[]) => Promise<void>
  /** What the switch needs from the delivery. */
  readonly switchDeps: SwitchDeps
}

export function createHandbookEvents(ctx: HandbookContext, deps: HandbookEventDeps) {
  const { options, registry, signalsByTarget, sessions } = ctx
  const { status, scopes, domains, identification, loadSet, switchDeps } = deps

    const handlePrompt = async (event: ProjectHandbooksEvent): Promise<void> => {
      const current = sessions.state(event.sessionID)
      const text = event.prompt ?? ""
      current.lastPrompt = text

      if (!current.request) {
        // The first request of the session: the assignment happens here, so that the rules of
        // the project handbook that fits the work travel with the transcript of this turn.
        current.request = text
        await identification.assignInitialTarget(event.sessionID, current)
      } else {
        await status.publishTargetState(event.sessionID, current)
        current.userMessages += 1
        if (text.length >= LONG_MESSAGE_CHARS) current.longMessage = true
        current.digest.push(`user: ${text.slice(0, 160)}`)
        if (current.digest.length > 20) current.digest.shift()

        // Intent-anchored prompt drift: a new user prompt that clearly names another target
        // schedules a switch immediately (no wall-clock cooldown).
        if (current.derived) {
          const transition = evaluatePromptDrift({
            currentHandbooks: current.handbooks,
            text,
            writeStreak: current.writeStreak,
            signalsByTarget,
          })
          current.writeStreak = transition.writeStreak
          if (transition.pendingDrift) {
            current.pendingDrift = transition.pendingDrift
            current.userMessages = 0
            current.longMessage = false
          }
        }
      }

      // The overlays and the craft domains that the work names join the session, and the ones
      // the work leaves fall away: their rules travel with the transcript of this turn.
      await scopes.applyMatchedUseScopes(event.sessionID)
      await domains.applyMatchedDomains(event.sessionID)
    }

    const handleContext = async (event: ProjectHandbooksEvent): Promise<string[]> => {
      const current = sessions.state(event.sessionID)
      // The texts the delivery says travel back to the caller: the turn that carries them is
      // the caller's business.
      const spoken: string[] = []

      // A session continuing after a reload refreshes its rules and skill catalogue from the
      // current targets.json so rulebook edits take effect in running sessions too.
      if (current.restored) {
        current.restored = false
        await scopes.loadUseScopes(event.sessionID)
        await domains.loadDomains(event.sessionID)
        await status.publishTargetState(event.sessionID, current)
      }


      // Layer 1: The overlays whose `use` scope matches the work join the session.
      await scopes.applyMatchedUseScopes(event.sessionID)

      // Layer 1: The domains whose keywords match the work join the session.
      await domains.applyMatchedDomains(event.sessionID)

      // Intent-anchored drift queued by a clear user prompt or 2 consecutive foreign writes.
      // The drift moves the session to another project handbook, so it happens before the
      // skills are pushed: the skills of the old project handbook leave the session with it.
      let drifted = false
      if (current.pendingDrift && !sameHandbooks(current.pendingDrift.suggested, current.handbooks)) {
        const drift = current.pendingDrift
        current.pendingDrift = undefined
        current.writeStreak = undefined
        status.publishWatcherState(event.sessionID, current, drift.trigger, {
          phrase: drift.phrase,
          suggested: drift.suggested,
        })
        spoken.push(await activateFittingSet(event.sessionID, current, drift.suggested, switchDeps))
        drifted = true
      }

      // Status line (the line about the project handbook is change-only).
      const names = handbookPlainNames(current.handbooks)
      const lines = [names ? `Project handbook loaded: ${names}.` : "No project handbook is loaded - only the global rules are in place."]
      if (current.useTargets.size > 0) {
        const used = [...current.useTargets].map((id) => {
          const spec = registry.targets?.[id]
          const name = spec ? normalizeTargetScopes(spec).use?.name : undefined
          return name ? `${id}/${name}` : id
        })
        lines.push(`Usage manuals: ${used.join(", ")}.`)
      }
      if (current.unmatched) {
        lines.push(
          "No project handbook was identified for this session - only the global rules are in place. Ask the user which project handbook the work belongs to.",
        )
      }
      // The line about the project handbook is pushed when it changes.
      const base = lines.join(" ")
      const statusLine = base
      if (base !== current.lastStatus) {
        current.lastStatus = base
        spoken.push(base)
      }
      options.publishInjection?.(event.sessionID, "project-handbooks", "loaded", statusLine, current.handbooks.join(","))

      // The drift has moved the session: it needs no second look.
      if (drifted) return spoken

      const looked = promptReclassificationTrigger(current)
      if (!looked) return spoken
      current.userMessages = 0
      current.longMessage = false

      const handbookWork = handbookWorkOf(current.digest)
      // The drift of a session: the service decides, and a keyword alone does not move the
      // session — the model decides when a keyword is all that matched.
      const answer = await identification.identifyWithService(event.sessionID, handbookWork.text, handbookWork.paths, true)
      if (!answer) return spoken
      current.tentative = false
      if (answer.layer === "deterministic") {
        const handbooks = handbooksOf(answer)
        status.publishWatcherState(event.sessionID, current, looked, {
          phrase: answer.phrase,
          suggested: handbooks,
        })
        if (!sameHandbooks(handbooks, current.handbooks)) {
          spoken.push(await activateFittingSet(event.sessionID, current, handbooks, switchDeps))
        }
        return spoken
      }
      if (answer.layer !== "llm") {
        // The signals are only a hint and the model could not answer: the session stays where
        // it is.
        return spoken
      }
      // The model may name a domain when it looks again: the domain joins the session
      // beside the project handbook - it stays where it is.
      await domains.applyLlmDomains(event.sessionID, answer.domains)
      const suggested = handbooksOf(answer)
      status.publishWatcherState(event.sessionID, current, looked, {
        phrase: answer.phrase,
        suggested,
      })
      if (sameHandbooks(suggested, current.handbooks)) return spoken
      // A guess that is not confident enough, or that names no project handbook, does not move the
      // session: the notice asks the user instead.
      if (answer.confidence < LLM_AUTO_LOAD_CONFIDENCE || !suggested.some((id) => registry.targets?.[id])) {
        spoken.push(pushDivergenceNotice(event.sessionID, current, suggested, switchDeps))
        return spoken
      }
      spoken.push(await activateFittingSet(event.sessionID, current, suggested, switchDeps))
      return spoken
    }

    const handleToolBefore = async (event: ProjectHandbooksEvent): Promise<void> => {
      const current = sessions.state(event.sessionID)
      const input = event.input as { command?: string; filePath?: string; path?: string; file_path?: string } | undefined
      const detail =
        event.tool === "shell" || event.tool === "bash"
          ? (input?.command ?? "")
          : event.tool === "read" || event.tool === "write" || event.tool === "edit"
            ? (input?.filePath ?? input?.path ?? input?.file_path ?? "")
            : ""
      if (detail) {
        current.digest.push(`${event.tool}: ${detail.slice(0, 160)}`)
        if (current.digest.length > 20) current.digest.shift()

        if (event.tool === "read" || event.tool === "write" || event.tool === "edit") {
          current.recentPaths.push(detail)
          if (current.recentPaths.length > 12) current.recentPaths.shift()
        }

        // Intent-anchored write drift: reads/shell never switch the project handbook; 2 consecutive writes
        // in the same foreign target schedule a switch.
        if (current.derived && event.tool) {
          const transition = advanceWriteDrift({
            currentHandbooks: current.handbooks,
            tool: event.tool,
            filePath: detail,
            writeStreak: current.writeStreak,
            signalsByTarget,
          })
          current.writeStreak = transition.writeStreak
          if (transition.pendingDrift) {
            current.pendingDrift = transition.pendingDrift
          }
        }
      }
    }

  return { handlePrompt, handleContext, handleToolBefore }
}
