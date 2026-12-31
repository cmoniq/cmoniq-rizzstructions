/**
 * Generic contribution contract types and named limits (`SRQ-RIZ-109`, `SRQ-RIZ-110`, `SRQ-RIZ-111`).
 *
 * Keeps dynamic runtime facts strictly distinct from compiled rizzplay content, uses owner-scoped
 * `<owner>/<id>` identities, carries zero privilege-tier fields, and bounds fact payloads so raw
 * prompts, command outputs, and credentials never cross the boundary.
 */
import type { RizzplayContribution } from "@cmoniq/cmoniq-rizzler"

/** Integer capability version advertised in `service.json` (`contributionContract`). */
export const CONTRIBUTION_CONTRACT_VERSION = 1

/** Maximum UTF-8 byte length of JSON-serialized `contribute.facts` per publication. */
export const MAX_CONTRIBUTION_FACTS_BYTES = 8192

/** Maximum UTF-8 byte length of any single string inside `contribute.facts`. */
export const MAX_FACT_STRING_BYTES = 512

/** Maximum number of items in any array value inside `contribute.facts`. */
export const MAX_FACT_ARRAY_ITEMS = 32

/** Delivery-effect discriminator carried immutably from selection/render to confirmed handoff commit. */
export const CONTRIBUTION_EFFECT_KIND = "generic-contribution"

/** Internal per-session engine state namespace synced before rule evaluation (never persisted). */
export const CONTRIBUTION_SESSION_STATE_NAMESPACE = "__generic_contributions_snapshot"

/** Scalar value permitted inside `contribute.facts`. */
export type ContributionFactScalar = string | number | boolean

/** Value permitted for one declared key inside `contribute.facts`. */
export type ContributionFactValue = ContributionFactScalar | readonly ContributionFactScalar[]

/**
 * Optional publication-level safe session targeting evaluated purely against common session facts
 * owned by `rizzstructions` (zero privileged-access simulation fields).
 */
export interface ContributionPublicationMatch {
  readonly programs?: readonly string[]
  readonly excludePrograms?: readonly string[]
  readonly models?: readonly string[]
  readonly excludeModels?: readonly string[]
  readonly idePids?: readonly number[]
  readonly projects?: readonly string[]
  readonly scopes?: readonly string[]
}

/** Reference binding a runtime publication to its owner's compiled rizzplay contribution entry. */
export interface ContributionContentRef {
  /** Owner-scoped ref `<owner>/<id>` matching a compiled `RizzplayContribution.ref`. */
  readonly ref: string
  /** Deterministic `sha256:<64-hex>` digest matching `RizzplayContribution.digest`. */
  readonly digest: string
}

/** Active contribution payload inside `POST /state` (`contribute`). */
export interface ActiveContributionEnvelope {
  readonly owner: string
  readonly id: string
  readonly revision: number
  readonly contract: number
  readonly content: ContributionContentRef
  readonly facts: Readonly<Record<string, ContributionFactValue>>
  readonly observedAt: string
  readonly expiresAt?: string
  readonly match?: ContributionPublicationMatch
  readonly withdraw?: false
}

/** Explicit withdrawal payload inside `POST /state` (`contribute`). */
export interface WithdrawContributionEnvelope {
  readonly owner: string
  readonly id: string
  readonly revision: number
  readonly contract: number
  readonly withdraw: true
}

/** Union of active and withdrawal envelopes carried in `POST /state` (`contribute`). */
export type ContributionEnvelope = ActiveContributionEnvelope | WithdrawContributionEnvelope

/** Wire request body for `POST /state` carrying a generic contribution. */
export interface ContributionPublicationRequest {
  readonly program: string
  readonly session?: string
  readonly scope?: "machine"
  readonly contribute: ContributionEnvelope
}

/** Lifecycle states of one generic contribution (`SRQ-RIZ-109`). */
export type ContributionLifecycleState =
  | "published"
  | "matched"
  | "composed"
  | "handed_off"
  | "settled"
  | "expired"
  | "withdrawn"

/** Structured fail-loud validation error returned on HTTP 400 (`reason`, `field`, `hint`). */
export interface ContributionValidationFailure {
  readonly reason:
    | "bad-request"
    | "unknown-field"
    | "unsupported-contract"
    | "global-broadcast-refused"
    | "owner-program-mismatch"
    | "owner-ref-mismatch"
    | "unknown-content-ref"
    | "digest-mismatch"
    | "undeclared-fact-key"
    | "forbidden-fact-data"
    | "facts-too-large"
    | "invalid-fact-value"
    | "invalid-match"
    | "invalid-timestamp"
    | "stale-revision"
  readonly field: string
  readonly hint: string
  readonly actual?: unknown
}

/** Stored contribution record after validation (either per-session or machine-wide). */
export interface StoredContribution {
  readonly canonicalId: string
  readonly owner: string
  readonly id: string
  readonly scope: "session" | "machine"
  readonly revision: number
  readonly contract: number
  readonly withdrawn: boolean
  readonly content?: ContributionContentRef
  readonly facts: Readonly<Record<string, ContributionFactValue>>
  readonly match?: ContributionPublicationMatch
  readonly observedAt?: string
  readonly observedAtMs?: number
  readonly expiresAt?: string
  readonly expiresAtMs?: number
  readonly publishedAtMs: number
}

/** Persisted per-session delivery, allowance, and settlement ledger for one `<owner>/<id>`. */
export interface SessionContributionLedgerEntry {
  readonly deliveredRevision?: number
  readonly settledRevision?: number
  readonly sessionDeliveries: number
  readonly lastTurn: number
  readonly turnDeliveries: number
  readonly lastEmittedAt?: number
  readonly status: ContributionLifecycleState
}

/** Observable status returned by `GET /state?...&contribution=<owner>/<id>`. */
export interface ContributionStatusView {
  readonly canonicalId: string
  readonly owner: string
  readonly id: string
  readonly scope: "session" | "machine"
  readonly revision: number
  readonly state: ContributionLifecycleState
  readonly observedAt?: string
  readonly expiresAt?: string
  readonly deliveredRevision?: number
  readonly settledRevision?: number
  readonly sessionDeliveries: number
}

/** Immutable delivery effect captured at render time and committed strictly on confirmed emission. */
export interface ContributionDeliveryEffect {
  readonly kind: typeof CONTRIBUTION_EFFECT_KIND
  readonly canonicalId: string
  readonly owner: string
  readonly id: string
  readonly revision: number
  readonly contentDigest: string
  readonly wireId: string
  readonly turn: number
}

/** Common session facts synced into generic contribution evaluation (`rizzstructions`-owned). */
export interface ContributionSessionFacts {
  readonly program: string
  readonly model?: string
  readonly idePid?: number
  readonly projects: readonly string[]
  readonly scopes: readonly string[]
  readonly turn: number
  readonly nowMs: number
}

/** Snapshot stored in session engine state during one event evaluation. */
export interface ContributionSessionSnapshot {
  readonly sessionKey: string
  readonly sessionFacts: ContributionSessionFacts
  readonly compiledByRef: ReadonlyMap<string, RizzplayContribution>
  readonly supersededLegacyRuleIds: ReadonlySet<string>
}

/** Parse an immutable `ContributionDeliveryEffect` from a generic `deliveryEffect` record. */
export function parseContributionDeliveryEffect(
  effect: Readonly<Record<string, unknown>> | undefined,
): ContributionDeliveryEffect | undefined {
  if (!effect || effect.kind !== CONTRIBUTION_EFFECT_KIND) return undefined
  if (
    typeof effect.canonicalId !== "string" ||
    typeof effect.owner !== "string" ||
    typeof effect.id !== "string" ||
    typeof effect.revision !== "number" ||
    !Number.isInteger(effect.revision) ||
    effect.revision < 1 ||
    typeof effect.contentDigest !== "string" ||
    typeof effect.wireId !== "string" ||
    typeof effect.turn !== "number"
  ) {
    return undefined
  }
  return {
    kind: CONTRIBUTION_EFFECT_KIND,
    canonicalId: effect.canonicalId,
    owner: effect.owner,
    id: effect.id,
    revision: effect.revision,
    contentDigest: effect.contentDigest,
    wireId: effect.wireId,
    turn: effect.turn,
  }
}
