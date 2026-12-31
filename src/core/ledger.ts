/**
 * The ledger of one prompt in one session.
 *
 * The ledger holds what the engine needs to decide whether a prompt speaks now: whether it is
 * active, whether its activation window is over, and whether the context of the session holds it.
 */

/**
 * How the ledger knows about the text held in context.
 *
 * - `"confirmed"`: a delivery sink or host handoff confirmed emission in this schema.
 * - `"unconfirmed-legacy"`: migrated from a pre-handoff snapshot without proof of actual emission.
 * - `"none"`: no wording is currently recorded as held.
 */
export type EmissionStatus = "none" | "confirmed" | "unconfirmed-legacy"

/** The form in which held knowledge reached the session context. */
export type KnownForm = "full" | "brief"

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
  /** Which form delivered the held knowledge (`"full"` or `"brief"` with source). */
  knownForm?: KnownForm
  /** Whether the held text was confirmed emitted or migrated from an older unconfirmed snapshot. */
  emissionStatus?: EmissionStatus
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
  /** Whether the prompt entered via focus outside its own scope so triggered retention survives focus moves. */
  activatedOutsideScope?: boolean
  /** Whether the trigger of the prompt has not matched since the last compaction; false before the first one. */
  isIdle: boolean
  /** Last known owner of this catalogue entry, for audit traces if the entry is removed on refresh. */
  lastOwner?: string
  /** Last known human-readable label of this catalogue entry. */
  lastLabel?: string
}

/** The runtime of one session: the counters, the state and the ledgers of the prompts. */
export interface SessionRuntime {
  createdAt: number
  turn: number
  toolCalls: number
  /** The steps of the session: a message of the developer or a tool call. */
  steps: number
  /** Whether an observe-only compaction occurred and awaits idle-skill flush on the next speakable event. */
  pendingCompaction?: boolean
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
