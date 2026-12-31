/**
 * Fail-loud validation for `POST /state` generic contribution envelopes (`SRQ-RIZ-109`, `SRQ-RIZ-111`).
 *
 * Enforces owner-scoped identity, contract version negotiation, compiled content ref/digest binding,
 * zero global prompt broadcasts, and delegates field checks (`match`, `facts`, timestamps) to
 * `validate-contribution-fields.ts`.
 */
import { isPlainObject } from "@cmoniq/cmoniq-config"
import { RIZZDECK_CONTRIBUTION_ID_PATTERN, type RizzplayContribution } from "@cmoniq/cmoniq-rizzler"
import {
  CONTRIBUTION_CONTRACT_VERSION,
  type ContributionValidationFailure,
  type StoredContribution,
} from "./contribution-types.js"
import {
  parseIsoTimestampField,
  unknownKeyOf,
  validateContributionFactsField,
  validatePublicationMatchField,
} from "./validate-contribution-fields.js"

const REQUEST_ALLOWED_KEYS = new Set(["program", "session", "scope", "contribute"])
const ACTIVE_ALLOWED_KEYS = new Set([
  "owner",
  "id",
  "revision",
  "contract",
  "content",
  "facts",
  "observedAt",
  "expiresAt",
  "match",
  "withdraw",
])
const WITHDRAW_ALLOWED_KEYS = new Set(["owner", "id", "revision", "contract", "withdraw"])
const CONTENT_ALLOWED_KEYS = new Set(["ref", "digest"])
const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/
const WILDCARD_TARGETS = new Set(["*", "all", "broadcast", "global"])

export interface ValidatedContributionPublication {
  readonly scope: "session" | "machine"
  readonly program: string
  readonly session?: string
  readonly stored: StoredContribution
}

export type ContributionValidationResult =
  | { readonly ok: true; readonly validated: ValidatedContributionPublication }
  | { readonly ok: false; readonly failure: ContributionValidationFailure }

function fail(
  reason: ContributionValidationFailure["reason"],
  field: string,
  hint: string,
  actual?: unknown,
): ContributionValidationResult {
  return {
    ok: false,
    failure: { reason, field, hint, ...(actual !== undefined ? { actual } : {}) },
  }
}

/** Validate a `POST /state` body carrying a `contribute` envelope against loaded compiled rizzplay content. */
export function validateContributionRequest(
  body: unknown,
  compiledByRef: ReadonlyMap<string, RizzplayContribution>,
  nowMs: number = Date.now(),
): ContributionValidationResult {
  if (!isPlainObject(body)) {
    return fail("bad-request", "body", "Send a JSON object with program, session (or scope: 'machine'), and contribute.")
  }
  const extraTop = unknownKeyOf(body, REQUEST_ALLOWED_KEYS)
  if (extraTop !== undefined) {
    return fail("unknown-field", extraTop, `Allowed top-level keys: ${[...REQUEST_ALLOWED_KEYS].join(", ")}.`, extraTop)
  }

  const program = body["program"]
  if (typeof program !== "string" || program.trim() === "") {
    return fail("bad-request", "program", "Set program to the IDE program (or owning package name for scope: 'machine').", program)
  }
  if (WILDCARD_TARGETS.has(program.trim().toLowerCase())) {
    return fail("global-broadcast-refused", "program", "Global prompt broadcasts are forbidden; target one program or scope: 'machine'.", program)
  }

  const rawScope = body["scope"]
  const rawSession = body["session"]
  let scope: "session" | "machine" = "session"
  let session: string | undefined
  if (rawScope !== undefined) {
    if (rawScope !== "machine") {
      return fail("global-broadcast-refused", "scope", "Omit scope for per-session state or set scope: 'machine'.", rawScope)
    }
    if (rawSession !== undefined) {
      return fail("bad-request", "session", "Omit session when scope is 'machine'.", rawSession)
    }
    scope = "machine"
  } else {
    if (typeof rawSession !== "string" || rawSession.trim() === "") {
      return fail("bad-request", "session", "Provide a non-empty session id or set scope: 'machine'.", rawSession)
    }
    if (WILDCARD_TARGETS.has(rawSession.trim().toLowerCase())) {
      return fail("global-broadcast-refused", "session", "Global prompt broadcasts are forbidden; address one concrete session id.", rawSession)
    }
    session = rawSession
  }

  const contribute = body["contribute"]
  if (!isPlainObject(contribute)) {
    return fail("bad-request", "contribute", "Write contribute as a JSON object.", contribute)
  }
  const withdraw = contribute["withdraw"] === true
  if (contribute["withdraw"] !== undefined && typeof contribute["withdraw"] !== "boolean") {
    return fail("bad-request", "contribute.withdraw", "Set contribute.withdraw to true or omit it.", contribute["withdraw"])
  }
  const extraContribute = unknownKeyOf(contribute, withdraw ? WITHDRAW_ALLOWED_KEYS : ACTIVE_ALLOWED_KEYS)
  if (extraContribute !== undefined) {
    return fail(
      "unknown-field",
      `contribute.${extraContribute}`,
      `Remove unsupported field "${extraContribute}" from contribute.`,
      extraContribute,
    )
  }

  const contract = contribute["contract"]
  if (typeof contract !== "number" || !Number.isInteger(contract) || contract < 1) {
    return fail("unsupported-contract", "contribute.contract", `Set contribute.contract to ${CONTRIBUTION_CONTRACT_VERSION}.`, contract)
  }
  if (contract !== CONTRIBUTION_CONTRACT_VERSION) {
    return fail(
      "unsupported-contract",
      "contribute.contract",
      `This service supports contributionContract ${CONTRIBUTION_CONTRACT_VERSION}; fall back to the legacy namespace.`,
      contract,
    )
  }

  const owner = contribute["owner"]
  if (typeof owner !== "string" || !RIZZDECK_CONTRIBUTION_ID_PATTERN.test(owner)) {
    return fail("bad-request", "contribute.owner", "Set contribute.owner to the owning package identifier.", owner)
  }
  if (scope === "machine" && owner !== program) {
    return fail(
      "owner-program-mismatch",
      "contribute.owner",
      `For scope: 'machine', contribute.owner ("${owner}") must equal program ("${program}").`,
      owner,
    )
  }

  const id = contribute["id"]
  if (typeof id !== "string" || !RIZZDECK_CONTRIBUTION_ID_PATTERN.test(id)) {
    return fail("bad-request", "contribute.id", "Set contribute.id to a valid lowercase contribution identifier.", id)
  }
  const revision = contribute["revision"]
  if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 1) {
    return fail("bad-request", "contribute.revision", "Set contribute.revision to a positive integer (>= 1).", revision)
  }

  const canonicalId = `${owner}/${id}`
  if (withdraw) {
    return {
      ok: true,
      validated: {
        scope,
        program,
        ...(session !== undefined ? { session } : {}),
        stored: {
          canonicalId,
          owner,
          id,
          scope,
          revision,
          contract,
          withdrawn: true,
          facts: {},
          publishedAtMs: nowMs,
        },
      },
    }
  }

  const content = contribute["content"]
  if (!isPlainObject(content)) {
    return fail("bad-request", "contribute.content", "Provide contribute.content with ref and digest.", content)
  }
  const extraContent = unknownKeyOf(content, CONTENT_ALLOWED_KEYS)
  if (extraContent !== undefined) {
    return fail("unknown-field", `contribute.content.${extraContent}`, "content accepts only ref and digest.", extraContent)
  }
  const ref = content["ref"]
  const digest = content["digest"]
  if (typeof ref !== "string" || ref !== canonicalId) {
    return fail("owner-ref-mismatch", "contribute.content.ref", `content.ref must match "<owner>/<id>" ("${canonicalId}").`, ref)
  }
  if (typeof digest !== "string" || !DIGEST_PATTERN.test(digest)) {
    return fail("bad-request", "contribute.content.digest", "content.digest must be a sha256:<64-hex> string.", digest)
  }
  const compiled = compiledByRef.get(ref)
  if (!compiled) {
    return fail(
      "unknown-content-ref",
      "contribute.content.ref",
      `No compiled rizzplay contribution found for "${ref}". Compile and install the owner's rizzplay first.`,
      ref,
    )
  }
  if (compiled.digest !== digest) {
    return fail(
      "digest-mismatch",
      "contribute.content.digest",
      `Published digest does not match compiled rizzplay digest for "${ref}"; refresh the owner's rizzplay or upgrade the publisher.`,
      digest,
    )
  }

  const observed = parseIsoTimestampField(contribute["observedAt"], "contribute.observedAt")
  if (!observed.ok) return observed
  let expiresAt: string | undefined
  let expiresAtMs: number | undefined
  if (contribute["expiresAt"] !== undefined) {
    const parsedExp = parseIsoTimestampField(contribute["expiresAt"], "contribute.expiresAt")
    if (!parsedExp.ok) return parsedExp
    if (parsedExp.value.ms < observed.value.ms) {
      return fail("invalid-timestamp", "contribute.expiresAt", "expiresAt must not predate observedAt.", parsedExp.value.iso)
    }
    expiresAt = parsedExp.value.iso
    expiresAtMs = parsedExp.value.ms
  }

  const checkedMatch = validatePublicationMatchField(contribute["match"])
  if (!checkedMatch.ok) return checkedMatch

  const checkedFacts = validateContributionFactsField(contribute["facts"], compiled)
  if (!checkedFacts.ok) return checkedFacts

  return {
    ok: true,
    validated: {
      scope,
      program,
      ...(session !== undefined ? { session } : {}),
      stored: {
        canonicalId,
        owner,
        id,
        scope,
        revision,
        contract,
        withdrawn: false,
        content: { ref, digest },
        facts: checkedFacts.value,
        ...(checkedMatch.value ? { match: checkedMatch.value } : {}),
        observedAt: observed.value.iso,
        observedAtMs: observed.value.ms,
        ...(expiresAt !== undefined ? { expiresAt, expiresAtMs } : {}),
        publishedAtMs: nowMs,
      },
    },
  }
}
