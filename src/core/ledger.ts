/**
 * The ledger of one prompt in one session.
 *
 * The ledger holds what the engine needs to decide whether a prompt speaks now: whether it is
 * active, whether its activation window is over, how many steps it has been active for, and how
 * much of the attention budget it has earned.
 */

import type { PromptFormKind } from "./prompt.js"

/** The attention budget a prompt has earned, per form. */
interface PromptAccount {
  full: number
  brief: number
  nudge: number
}

/** The ledger of one prompt in one session. */
export interface RuleSessionLedger {
  /** How often the prompt was delivered. */
  fires: number
  /** How often the prompt was evaluated. */
  matches: number
  /** When the prompt was delivered last. */
  lastFiredAt: number
  /** The turn the prompt was delivered in last. */
  lastTurnFired: number
  /** The digest of the full form whose wording the context of the session holds. */
  knownText?: string
  /** Whether the ledger outlived a restart: the text of the prompt may have changed since then. */
  recalled?: boolean
  /** Whether the prompt belongs to the session now. */
  active: boolean
  /** Whether the prompt reached the end of its activation window. */
  expired: boolean
  /** The turn the prompt was activated in. */
  activatedTurn: number
  /** The turn the trigger of the prompt fired in last. */
  triggerTurn: number
  /** Whether only the focus keeps the prompt in the session: its trigger did not match since it came in. */
  onlyNamed: boolean
  /** The steps the prompt was active for. */
  steps: number
  /** Session step when any form of this prompt was last delivered (-1 if never or after compaction). */
  lastDeliveredStep: number
  /** Session step when brief or full of this prompt was last delivered (-1 if never or after compaction). */
  lastBriefOrFullStep: number
  /** Session step when full of this prompt was last delivered (-1 if never or after compaction). */
  lastFullStep: number
  /** The length of every form of the prompt, in tokens. */
  lengths: Record<PromptFormKind, number>
  /** The attention budget the prompt has earned. */
  account: PromptAccount
}

/** The runtime of one session: the counters, the state and the ledgers of the prompts. */
export interface SessionRuntime {
  createdAt: number
  turn: number
  toolCalls: number
  /** The steps of the session: a prompt or a tool call. */
  steps: number
  state: Map<string, unknown>
  /** The lists the prompts keep for later moments of the session, by name. */
  notes: Map<string, string[]>
  rules: Map<string, RuleSessionLedger>
}

/** The ledger of a prompt that was never evaluated. */
export function freshLedger(): RuleSessionLedger {
  return {
    fires: 0,
    matches: 0,
    lastFiredAt: 0,
    lastTurnFired: -1,
    active: false,
    expired: false,
    activatedTurn: 0,
    triggerTurn: -1,
    onlyNamed: false,
    steps: 0,
    lastDeliveredStep: -1,
    lastBriefOrFullStep: -1,
    lastFullStep: -1,
    lengths: { full: 0, brief: 0, nudge: 0 },
    account: { full: 0, brief: 0, nudge: 0 },
  }
}
