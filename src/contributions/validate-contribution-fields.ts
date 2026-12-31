/**
 * Field-level validators for `contribute.match`, `contribute.facts`, and timestamps (`SRQ-RIZ-109`).
 *
 * Enforces closed `factKeys`, strict byte/item bounds, zero credential/secret/executable values,
 * and safe session-targeting predicates with zero privileged-access simulation fields.
 */
import { isPlainObject } from "@cmoniq/cmoniq-config"
import { FORBIDDEN_CONTRIBUTION_FACT_KEY_PATTERN, type RizzplayContribution } from "@cmoniq/cmoniq-rizzler"
import {
  MAX_CONTRIBUTION_FACTS_BYTES,
  MAX_FACT_ARRAY_ITEMS,
  MAX_FACT_STRING_BYTES,
  type ContributionFactScalar,
  type ContributionFactValue,
  type ContributionPublicationMatch,
  type ContributionValidationFailure,
} from "./contribution-types.js"

const MATCH_ALLOWED_KEYS = new Set([
  "programs",
  "excludePrograms",
  "models",
  "excludeModels",
  "idePids",
  "projects",
  "scopes",
])
const CREDENTIAL_VALUE_PATTERN =
  /(?:-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|Bearer\s+[A-Za-z0-9._-]{16,}|\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16})\b)/
const EXECUTABLE_VALUE_PATTERN = /<script\b|javascript:|data:text\/html/i

export type FieldCheck<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: ContributionValidationFailure }

function failField(
  reason: ContributionValidationFailure["reason"],
  field: string,
  hint: string,
  actual?: unknown,
): { readonly ok: false; readonly failure: ContributionValidationFailure } {
  return { ok: false, failure: { reason, field, hint, ...(actual !== undefined ? { actual } : {}) } }
}

/** Return the first key of `record` outside `allowed`, or undefined when every key is permitted. */
export function unknownKeyOf(record: Record<string, unknown>, allowed: ReadonlySet<string>): string | undefined {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) return key
  }
  return undefined
}

function isFactScalar(value: unknown): value is ContributionFactScalar {
  return typeof value === "string" || (typeof value === "number" && Number.isFinite(value)) || typeof value === "boolean"
}

function checkScalarFact(value: ContributionFactScalar, field: string): ContributionValidationFailure | undefined {
  if (typeof value !== "string") return undefined
  const bytes = Buffer.byteLength(value, "utf8")
  if (bytes > MAX_FACT_STRING_BYTES) {
    return {
      reason: "facts-too-large",
      field,
      hint: `Keep each string fact within ${MAX_FACT_STRING_BYTES} UTF-8 bytes.`,
      actual: `${bytes} bytes`,
    }
  }
  if (CREDENTIAL_VALUE_PATTERN.test(value)) {
    return {
      reason: "forbidden-fact-data",
      field,
      hint: "Never export secrets, API tokens, or private keys through contribute.facts.",
    }
  }
  if (EXECUTABLE_VALUE_PATTERN.test(value)) {
    return {
      reason: "forbidden-fact-data",
      field,
      hint: "Never publish executable script or HTML payloads in contribute.facts.",
    }
  }
  return undefined
}

/** Parse and validate an ISO-8601 timestamp string. */
export function parseIsoTimestampField(
  raw: unknown,
  field: string,
): FieldCheck<{ readonly iso: string; readonly ms: number }> {
  if (typeof raw !== "string" || raw.trim() === "") {
    return failField("invalid-timestamp", field, `Set ${field} to an ISO-8601 UTC timestamp.`, raw)
  }
  const ms = Date.parse(raw)
  if (Number.isNaN(ms)) {
    return failField("invalid-timestamp", field, `Set ${field} to a valid ISO-8601 timestamp.`, raw)
  }
  return { ok: true, value: { iso: raw, ms } }
}

/** Validate optional publication-level `contribute.match` predicates. */
export function validatePublicationMatchField(raw: unknown): FieldCheck<ContributionPublicationMatch | undefined> {
  if (raw === undefined) return { ok: true, value: undefined }
  if (!isPlainObject(raw)) {
    return failField("invalid-match", "contribute.match", "Write contribute.match as a JSON object.", raw)
  }
  const extra = unknownKeyOf(raw, MATCH_ALLOWED_KEYS)
  if (extra !== undefined) {
    return failField(
      "unknown-field",
      `contribute.match.${extra}`,
      `Allowed match keys: ${[...MATCH_ALLOWED_KEYS].join(", ")}.`,
      extra,
    )
  }
  const match: Record<string, unknown> = {}
  for (const field of ["programs", "excludePrograms", "models", "excludeModels", "projects", "scopes"] as const) {
    const list = raw[field]
    if (list === undefined) continue
    if (!Array.isArray(list) || list.length === 0 || list.some((item) => typeof item !== "string" || item.trim() === "")) {
      return failField("invalid-match", `contribute.match.${field}`, `Write ${field} as a non-empty list of strings, or omit it.`, list)
    }
    match[field] = list
  }
  if (raw["idePids"] !== undefined) {
    const pids = raw["idePids"]
    if (!Array.isArray(pids) || pids.length === 0 || pids.some((p) => typeof p !== "number" || !Number.isInteger(p) || p < 1)) {
      return failField("invalid-match", "contribute.match.idePids", "Write idePids as a non-empty list of positive integers.", pids)
    }
    match["idePids"] = pids
  }
  return { ok: true, value: match as ContributionPublicationMatch }
}

/** Validate `contribute.facts` against compiled `factKeys`, privacy guards, and byte caps. */
export function validateContributionFactsField(
  rawFacts: unknown,
  compiled: RizzplayContribution,
): FieldCheck<Readonly<Record<string, ContributionFactValue>>> {
  if (!isPlainObject(rawFacts)) {
    return failField("bad-request", "contribute.facts", "Set contribute.facts to a JSON object containing only declared factKeys.", rawFacts)
  }
  const declaredKeys = new Set(compiled.factKeys)
  const facts: Record<string, ContributionFactValue> = {}
  for (const [key, val] of Object.entries(rawFacts)) {
    if (FORBIDDEN_CONTRIBUTION_FACT_KEY_PATTERN.test(key)) {
      return failField("forbidden-fact-data", `contribute.facts.${key}`, "Raw prompts, command output, env, and credentials are forbidden.", key)
    }
    if (!declaredKeys.has(key)) {
      return failField(
        "undeclared-fact-key",
        `contribute.facts.${key}`,
        `Key "${key}" is not listed in compiled factKeys (${compiled.factKeys.join(", ") || "none"}).`,
        key,
      )
    }
    if (isFactScalar(val)) {
      const bad = checkScalarFact(val, `contribute.facts.${key}`)
      if (bad) return { ok: false, failure: bad }
      facts[key] = val
    } else if (Array.isArray(val)) {
      if (val.length > MAX_FACT_ARRAY_ITEMS) {
        return failField("facts-too-large", `contribute.facts.${key}`, `Keep array facts within ${MAX_FACT_ARRAY_ITEMS} items.`, val.length)
      }
      const cleaned: ContributionFactScalar[] = []
      for (let idx = 0; idx < val.length; idx += 1) {
        const item = val[idx]
        if (!isFactScalar(item)) {
          return failField("invalid-fact-value", `contribute.facts.${key}[${idx}]`, "Fact arrays may hold only strings, finite numbers, or booleans.", item)
        }
        const bad = checkScalarFact(item, `contribute.facts.${key}[${idx}]`)
        if (bad) return { ok: false, failure: bad }
        cleaned.push(item)
      }
      facts[key] = cleaned
    } else {
      return failField("invalid-fact-value", `contribute.facts.${key}`, "Fact values must be strings, finite numbers, booleans, or flat scalar arrays.", val)
    }
  }
  const factBytes = Buffer.byteLength(JSON.stringify(facts), "utf8")
  if (factBytes > MAX_CONTRIBUTION_FACTS_BYTES) {
    return failField(
      "facts-too-large",
      "contribute.facts",
      `Keep contribute.facts within ${MAX_CONTRIBUTION_FACTS_BYTES} UTF-8 bytes.`,
      `${factBytes} bytes`,
    )
  }
  return { ok: true, value: facts }
}
