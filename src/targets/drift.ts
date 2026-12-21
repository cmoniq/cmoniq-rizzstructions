import { scoreDeterministicTargets } from "../classifier/identify.js"
import { sameHandbooks } from "./join.js"
import type { ExtractedTargetSignals } from "../targets/types.js"

/** Consecutive writes/edits in the same foreign target required to switch the develop set. */
export const WRITES_PER_SWITCH = 2

/** Short user messages before running a Layer 2 reclassification check. */
export const MESSAGES_PER_CHECK = 3

/** Character length at which a single user message triggers reclassification at once. */
export const LONG_MESSAGE_CHARS = 600

export interface PendingDrift {
  /** The project handbooks that would replace the ones of the session. */
  readonly suggested: readonly string[]
  readonly phrase?: string
  readonly trigger: string
}

export interface WriteStreak {
  /** The project handbooks the writes point at. */
  readonly handbooks: readonly string[]
  readonly count: number
  readonly phrase?: string
  readonly trigger: string
}

export interface DriftTransition {
  readonly writeStreak?: WriteStreak
  readonly pendingDrift?: PendingDrift
}

/**
 * Intent-anchored tool drift (Option 3A, zero timers):
 *
 * - `read` and `shell` calls never switch the `develop` project handbook — inspecting another
 *   project is normal research, not a topic change.
 * - `write` and `edit` calls advance a consecutive-write streak for a foreign target; a
 *   write in the active target resets the streak. Two consecutive writes in the same
 *   foreign target promote a switch.
 */
export function advanceWriteDrift(input: {
  readonly currentHandbooks: readonly string[]
  readonly tool: string
  readonly filePath: string
  readonly writeStreak?: WriteStreak
  readonly signalsByTarget: Map<string, ExtractedTargetSignals>
}): DriftTransition {
  if (input.tool !== "write" && input.tool !== "edit") {
    return { writeStreak: input.writeStreak }
  }
  const det = scoreDeterministicTargets({ paths: [input.filePath] }, input.signalsByTarget)
  if (!det.winner) return { writeStreak: input.writeStreak }

  const suggested = det.winner.handbooks?.length ? det.winner.handbooks : [det.winner.target]
  if (sameHandbooks(suggested, input.currentHandbooks)) {
    return { writeStreak: undefined }
  }

  const count = input.writeStreak && sameHandbooks(input.writeStreak.handbooks, suggested)
    ? input.writeStreak.count + 1
    : 1
  const trigger = `tool:${input.tool}`
  if (count >= WRITES_PER_SWITCH) {
    return {
      writeStreak: undefined,
      pendingDrift: { suggested, phrase: det.winner.phrase, trigger },
    }
  }
  return {
    writeStreak: { handbooks: suggested, count, phrase: det.winner.phrase, trigger },
  }
}

/**
 * Intent-anchored prompt drift (Option 3A, zero timers):
 *
 * When a new user prompt clearly matches another target deterministically, switch
 * immediately without waiting for a clock. Matching the active target resets any
 * foreign write streak.
 */
export function evaluatePromptDrift(input: {
  readonly currentHandbooks: readonly string[]
  readonly text: string
  readonly writeStreak?: WriteStreak
  readonly signalsByTarget: Map<string, ExtractedTargetSignals>
}): DriftTransition {
  const det = scoreDeterministicTargets({ text: input.text }, input.signalsByTarget)
  if (!det.winner) return { writeStreak: input.writeStreak }

  const suggested = det.winner.handbooks?.length ? det.winner.handbooks : [det.winner.target]
  if (sameHandbooks(suggested, input.currentHandbooks)) {
    return { writeStreak: undefined }
  }
  return {
    writeStreak: undefined,
    pendingDrift: {
      suggested,
      phrase: det.winner.phrase,
      trigger: "user prompt",
    },
  }
}

/**
 * Event-driven reclassification trigger (no wall-clock timers).
 * Runs Layer 2 reclassification on message count, a long message, or a tentative session
 * gaining workspace paths.
 */
export function promptReclassificationTrigger(current: {
  readonly derived: boolean
  readonly digest: readonly string[]
  readonly userMessages: number
  readonly longMessage: boolean
  readonly tentative: boolean
  readonly recentPaths: readonly string[]
}): string | undefined {
  if (!current.derived || current.digest.length === 0) return undefined
  const byMessages = current.userMessages >= MESSAGES_PER_CHECK
  const byLongMessage = current.longMessage
  const byTentativeTool = current.tentative && current.recentPaths.length > 0
  if (!byMessages && !byLongMessage && !byTentativeTool) return undefined
  if (byLongMessage) return "a long message of the user"
  if (current.userMessages > 0) return `${current.userMessages} messages of the user`
  return "new workspace signal"
}
