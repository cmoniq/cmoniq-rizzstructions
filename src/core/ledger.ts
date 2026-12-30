/**
 * The ledger of one prompt in one session.
 *
 * The ledger holds what the engine needs to decide whether a prompt speaks now: whether it is
 * active, whether its activation window is over, and whether the context of the session holds it.
 */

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
  /** The digest of the full form that the context of the session holds; none when it holds no form. */
  knownText?: string
  /** Whether the context held the prompt until a compaction dropped it. */
  isLostByCompaction: boolean
  /** Whether the prompt belongs to the session now. */
  active: boolean
  /** Whether the prompt reached the end of its activation window. */
  expired: boolean
  /** The turn the prompt was activated in. */
  activatedTurn: number
  /** Whether only the focus keeps the prompt in the session: its trigger did not match since it came in. */
  onlyNamed: boolean
  /** Whether the trigger of the prompt has not matched since the last compaction; false before the first one. */
  isIdle: boolean
}

/** The runtime of one session: the counters, the state and the ledgers of the prompts. */
export interface SessionRuntime {
  createdAt: number
  turn: number
  toolCalls: number
  /** The steps of the session: a message of the developer or a tool call. */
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
    isLostByCompaction: false,
    active: false,
    expired: false,
    activatedTurn: 0,
    onlyNamed: false,
    isIdle: false,
  }
}
