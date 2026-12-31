import type { PromptPriority } from "../core/prompt.js"
import type { ConditionalInstruction, InstructionEvent } from "../core/types.js"
import {
  HOST_IDE_STATE_NAMESPACE,
  HOST_ROUTED_GUIDANCE_EFFECT_KIND,
  hostGuidanceDigest,
  type HostRoutedGuidanceState,
  type HostTargetedGuidance,
} from "../service/host-identity-state.js"

export {
  HOST_IDE_STATE_NAMESPACE,
  HOST_ROUTED_GUIDANCE_EFFECT_KIND,
  type HostRoutedGuidanceState,
  type HostTargetedGuidance,
}

/** Options for creating a domain-agnostic host-routed guidance instruction. */
export interface HostRoutedGuidanceOptions {
  readonly id: string
  readonly owner: string
  readonly label: string
  readonly purpose?: string
  readonly followUpAction?: string
  readonly namespace: string
  readonly priority?: PromptPriority
  readonly on?: readonly InstructionEvent[]
}

const DEFAULT_EVENTS: readonly InstructionEvent[] = ["prompt", "tool.before", "compaction"]

/**
 * Create a domain-agnostic conditional instruction that delivers owner-rendered guidance routed
 * to the session's host IDE PID (`t-792434`).
 *
 * Performs zero domain diagnosis, zero process inspection, and contains zero guidance wording:
 * the publishing owner supplies `full`, `brief`, and `nudge` in its machine-wide snapshot.
 */
export function createHostRoutedGuidanceInstruction(
  opts: HostRoutedGuidanceOptions,
): ConditionalInstruction {
  const { id, owner, label, namespace } = opts

  return {
    id,
    owner,
    label,
    ...(opts.purpose ? { purpose: opts.purpose } : {}),
    surface: "contract",
    on: opts.on ?? DEFAULT_EVENTS,
    priority: opts.priority ?? "high",
    trigger: {
      when: {},
      followUpAction: opts.followUpAction ?? `Follow the ${label} guidance.`,
    },
    until: "turn-end",
    when: (ctx) => ctx.state<HostRoutedGuidanceState>(namespace)?.guidance !== undefined,
    render: (ctx) => {
      const guidance = ctx.state<HostRoutedGuidanceState>(namespace)?.guidance
      if (!guidance) return undefined
      const detail =
        guidance.detail ??
        (guidance.tools && guidance.tools.length > 0 ? `${label}: ${guidance.tools.join(", ")}` : label)
      return {
        forms: {
          full: guidance.full,
          brief: guidance.brief,
          nudge: guidance.nudge,
        },
        detail,
        summary: guidance.brief,
        deliveryEffect: {
          kind: HOST_ROUTED_GUIDANCE_EFFECT_KIND,
          namespace,
          idePid: guidance.idePid,
          digest: hostGuidanceDigest(guidance),
        },
      }
    },
  }
}
