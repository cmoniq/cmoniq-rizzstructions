/**
 * The attention budget of a session.
 *
 * The budget is a rate: the tokens all prompts of a session may take in a fixed number of steps.
 * The share of a prompt follows its priority, and the forms of a prompt split the share.
 */

/** The share of the budget that goes to the forms of a prompt. */
export interface FormSplit {
  full: number
  brief: number
  nudge: number
}

/** The weight of the priorities in the budget. */
export interface PriorityWeights {
  critical: number
  high: number
  normal: number
  low: number
}

/** Minimum steps between deliveries of the same prompt or skill on append-only transcripts. */
export interface MinSteps {
  full: number
  brief: number
  nudge: number
}

/** Default append-only transcript spacing between repeated forms of the same prompt or skill. */
export const DEFAULT_MIN_STEPS: MinSteps = { full: 40, brief: 20, nudge: 10 }

/** Zero spacing — lets pure token-rate budgets decide without a step-distance floor. */
export const ZERO_MIN_STEPS: MinSteps = { full: 0, brief: 0, nudge: 0 }

/** The budget as it is written in the registry. */
export interface AttentionBudgetSettings {
  tokensPerWindow?: number
  windowSteps?: number
  formSplit?: Partial<FormSplit>
  priorityWeights?: Partial<PriorityWeights>
  minSteps?: Partial<MinSteps>
  promptBytes?: number
  toolBytes?: number
  /** Tool-call interval between Drift Heartbeat checkpoints (default: 12). */
  heartbeatInterval?: number
}

/** The budget as the scheduler uses it. */
export interface AttentionBudget {
  tokensPerWindow: number
  windowSteps: number
  formSplit: FormSplit
  priorityWeights: PriorityWeights
  minSteps?: MinSteps
  promptBytes?: number
  toolBytes?: number
  heartbeatInterval?: number
}

/** Default per-hook byte limits for combined instruction delivery. */
export const DEFAULT_PROMPT_BYTES = 5600
export const DEFAULT_TOOL_BYTES = 1800

/** Default tool-call interval between Drift Heartbeat checkpoints (`SRQ-RIZ-005`). */
export const DEFAULT_HEARTBEAT_INTERVAL = 12

/** The budget of a session that says nothing about its budget. */
export const DEFAULT_ATTENTION_BUDGET: AttentionBudget = {
  tokensPerWindow: 5000,
  windowSteps: 10,
  formSplit: { full: 0.5, brief: 0.3, nudge: 0.2 },
  priorityWeights: { critical: 8, high: 4, normal: 2, low: 1 },
  minSteps: { ...DEFAULT_MIN_STEPS },
  promptBytes: DEFAULT_PROMPT_BYTES,
  toolBytes: DEFAULT_TOOL_BYTES,
  heartbeatInterval: DEFAULT_HEARTBEAT_INTERVAL,
}

/** The budget of a session, with the settings of the registry applied to the defaults. */
export function normalizeAttentionBudget(settings?: AttentionBudgetSettings): AttentionBudget {
  return {
    tokensPerWindow: settings?.tokensPerWindow ?? DEFAULT_ATTENTION_BUDGET.tokensPerWindow,
    windowSteps: settings?.windowSteps ?? DEFAULT_ATTENTION_BUDGET.windowSteps,
    formSplit: { ...DEFAULT_ATTENTION_BUDGET.formSplit, ...(settings?.formSplit ?? {}) },
    priorityWeights: { ...DEFAULT_ATTENTION_BUDGET.priorityWeights, ...(settings?.priorityWeights ?? {}) },
    minSteps: { ...DEFAULT_MIN_STEPS, ...(settings?.minSteps ?? {}) },
    promptBytes: settings?.promptBytes ?? DEFAULT_PROMPT_BYTES,
    toolBytes: settings?.toolBytes ?? DEFAULT_TOOL_BYTES,
    heartbeatInterval: settings?.heartbeatInterval ?? DEFAULT_HEARTBEAT_INTERVAL,
  }
}
