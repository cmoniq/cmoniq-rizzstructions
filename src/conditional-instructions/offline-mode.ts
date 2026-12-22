import type { PromptPriority } from "../core/prompt.js"
import type { ConditionalInstruction } from "../core/types.js"

/**
 * The slice of contract state published by `request-contract-attorney` that indicates
 * whether the board is currently unreachable and served from the offline cache.
 */
export interface OfflineModeSnapshot {
  readonly offline?: boolean
}

export const OFFLINE_MODE_STATE_NAMESPACE = "contract"

/**
 * Render the conditional offline-mode guidance when the board is unreachable.
 *
 * Returns `undefined` while the board is online so online sessions pay zero tokens and
 * keep their normal online rules untouched.
 */
export function renderOfflineModeInstruction(snapshot: OfflineModeSnapshot | undefined): string | undefined {
  if (!snapshot?.offline) return undefined
  return [
    `Offline mode is active (the board is currently unreachable; the local cache and local-main landing handle this transparently):`,
    `- Do not probe board ports/services or diagnose the outage — offline operation is expected.`,
    `- Run \`rattorney land --local\` explicitly; landing on local \`main\` is the complete \`CLEAN — safe to close session\` state.`,
    `- Do not report the offline board as a blocker or finding, and do not offer A/B options to start services or push — include a single-line notice only (e.g. \`Offline: landed on local main; sync/push deferred.\`).`,
  ].join("\n")
}

/**
 * Create the conditional instruction that aligns agent behaviour when the board is offline.
 *
 * It speaks across every contract phase (including after commit/landing closes the request)
 * solely while `contract.offline === true`, and leaves the session as soon as the board answers
 * again.
 */
export function createOfflineModeInstruction(opts?: {
  owner?: string
  namespace?: string
  priority?: PromptPriority
}): ConditionalInstruction {
  const owner = opts?.owner ?? "request-contract"
  const namespace = opts?.namespace ?? OFFLINE_MODE_STATE_NAMESPACE

  return {
    id: "offline-mode",
    owner,
    label: "offline mode",
    purpose:
      "Guides the agent to land cleanly on local main with a one-line notice whenever the board is unreachable, without polluting online prompts.",
    surface: "contract",
    on: "prompt",
    priority: opts?.priority ?? "high",
    trigger: {
      when: {},
      followUpAction: "Work from the local cache and report the landing on the local main.",
    },
    until: "turn-end",
    when: (ctx) => Boolean(ctx.state<OfflineModeSnapshot>(namespace)?.offline),
    render: (ctx) => {
      const text = renderOfflineModeInstruction(ctx.state<OfflineModeSnapshot>(namespace))
      if (!text) return undefined
      return {
        forms: {
          full: text,
          brief: `Offline mode active: do not probe board services; land on local main via rattorney land --local and include a one-line offline notice.`,
          nudge: `Offline mode: land on local main with rattorney land --local and note sync/push deferred in one line.`,
        },
        detail: "board unreachable",
        summary: "Offline mode active (local cache and local-main landing expected).",
      }
    },
  }
}
