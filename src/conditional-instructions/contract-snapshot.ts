/**
 * The state of the requests of a session, as rattorney publishes it.
 * Structurally compatible with `request-contract-attorney`'s `ContractResponseSnapshot`
 * (zero hard dependency between packages).
 */
export interface ContractOpeningAmbiguity {
  readonly text: string
  readonly verdict: "blocking" | "unimportant"
}

export interface ContractOpeningMoodEntry {
  readonly target: string
  readonly sentiment: string
}

export interface ContractOpeningMessageContext {
  readonly selfDisclosure?: string
  readonly mood?: readonly ContractOpeningMoodEntry[]
}

export interface ContractOpeningRequestItem {
  readonly meaning: string
  readonly outcome: "completed" | "judgement needed" | "needs clarification" | "in progress"
  readonly thread: readonly string[]
  readonly expectedResult?: string
  readonly higherGoal?: string
  readonly ambiguity?: ContractOpeningAmbiguity
  readonly evidence?: string
  readonly questions?: readonly string[]
}

export interface ContractOpeningSettledItem {
  readonly meaning: string
  readonly kind: "accepted" | "superseded"
  readonly commitUnlocked: boolean
}

export interface ContractActiveRequestSummary {
  readonly meaning: string
  readonly expectedResult?: string
  readonly higherGoal?: string
  readonly ambiguity?: ContractOpeningAmbiguity
  readonly phase: string
  /** The agent works on this request now, and not on every active one. */
  readonly current?: true
}

export interface ContractOpeningSnapshot {
  readonly phase: string
  readonly isChatOnly: boolean
  readonly message?: ContractOpeningMessageContext
  readonly requests: readonly ContractOpeningRequestItem[]
  readonly activeRequests?: readonly ContractActiveRequestSummary[]
  readonly paths?: readonly string[]
  readonly settled: readonly ContractOpeningSettledItem[]
}

export const CONTRACT_STATE_NAMESPACE = "contract"
