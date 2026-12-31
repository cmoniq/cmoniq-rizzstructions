/**
 * Aggregator for deterministic adherence-check results recorded in `cmon-logging` archives (`SRQ-RIZ-090`).
 *
 * Reads per-program archive files through `@cmoniq/cmoniq-logging`'s `parseLogLine`, skips summary
 * logs (`*_csummary*.log`) to prevent double-counting, skips archive files whose `mtime` predates
 * `--since` without opening them, joins `author_session` against the bare identifier behind the
 * first `:` of session history keys, and compares delivery vs. first-result moments numerically.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { xdgStateHome } from "@cmoniq/cmoniq-config"
import { parseLogLine } from "@cmoniq/cmoniq-logging"
import type { DeliveryEvidence } from "../service/history-protocol.js"
import { canonicalRizzId } from "./catalog.js"

/** Aggregated per-author-session adherence-check metrics for one check (`SRQ-RIZ-090`). */
export interface CheckAdherenceSummary {
  readonly check: string
  readonly rizzId: string
  readonly where: string
  readonly failed: {
    readonly delivered: number
    readonly notDelivered: number
  }
  readonly passed: {
    readonly delivered: number
    readonly notDelivered: number
  }
  readonly errors: number
  readonly noAuthorSession: number
}

/** Earliest non-withdrawal emission timestamp (UTC epoch ms) per `(bareSessionId, canonicalRizzId)`. */
export type SessionDeliveryIndex = Map<string, Map<string, number>>

/** Evidence tier associated with the earliest recorded emission per `(bareSessionId, canonicalRizzId)`. */
export type SessionDeliveryEvidenceIndex = Map<string, Map<string, DeliveryEvidence>>

/** Inputs to `evaluateCheckResults`. */
export interface EvaluateCheckResultsOptions {
  readonly sessionDeliveries: SessionDeliveryIndex
  /** Optional evidence map distinguishing confirmed handoff emissions from legacy estimates. */
  readonly sessionDeliveryEvidence?: SessionDeliveryEvidenceIndex
  readonly rizzId?: string
  readonly sinceMs?: number
  readonly cmonLogDir?: string
  readonly env?: NodeJS.ProcessEnv
}

/** Summary of how many delivered check-result sessions relied on confirmed vs legacy evidence. */
export interface CheckDeliveryEvidenceCounts {
  readonly confirmedDeliveredSessions: number
  readonly legacyEstimateDeliveredSessions: number
}

type CheckOutcome = "passed" | "failed" | "not-applicable" | "error"

const SUMMARY_LOG_RE = /_csummary(?:\.[^/]*)?\.log$/
const VALID_OUTCOMES: ReadonlySet<string> = new Set(["passed", "failed", "not-applicable", "error"])
const RIZZ_ID_MARKER = Buffer.from("rizz_id", "utf8")
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** Parse a strict `YYYY-MM-DD` UTC date into inclusive `00:00:00.000Z` ms (or `undefined` when invalid). */
export function parseSinceDate(raw: string): number | undefined {
  const match = ISO_DATE_RE.exec(raw.trim())
  if (!match) return undefined
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const ms = Date.UTC(year, month - 1, day)
  const check = new Date(ms)
  const valid = check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day
  return valid ? ms : undefined
}

interface SessionCheckState {
  firstCountedAt: number
  hasFailed: boolean
  hasPassed: boolean
}

interface MutableCheckBucket {
  readonly check: string
  readonly rizzId: string
  readonly where: string
  readonly sessions: Map<string, SessionCheckState>
  errors: number
  noAuthorSession: number
}

/** Extract the bare session identifier standing behind the first `:` of a session key (or keep bare IDs unchanged). */
export function bareSessionId(sessionKey: string): string {
  const colon = sessionKey.indexOf(":")
  return colon >= 0 ? sessionKey.slice(colon + 1) : sessionKey
}

function setDeliveryEvidence(
  evidenceIndex: SessionDeliveryEvidenceIndex | undefined,
  bare: string,
  rizzId: string,
  evidence: DeliveryEvidence | undefined,
): void {
  if (!evidenceIndex || !evidence) return
  let evByRizz = evidenceIndex.get(bare)
  if (!evByRizz) {
    evByRizz = new Map<string, DeliveryEvidence>()
    evidenceIndex.set(bare, evByRizz)
  }
  evByRizz.set(rizzId, evidence)
}

/**
 * Record the earliest non-withdrawal emission timestamp for `(sessionKey, rizzId)`.
 * Unknown handoff records (`evidence === "unknown"`) are ignored because emission is unproven.
 */
export function recordSessionDelivery(
  index: SessionDeliveryIndex,
  sessionKey: string,
  rizzId: string,
  emittedAtMs: number,
  evidenceIndex?: SessionDeliveryEvidenceIndex,
  evidence?: DeliveryEvidence,
): void {
  if (evidence === "unknown") return
  const bare = bareSessionId(sessionKey).trim()
  if (!bare) return
  let byRizz = index.get(bare)
  if (!byRizz) {
    byRizz = new Map<string, number>()
    index.set(bare, byRizz)
  }
  const prev = byRizz.get(rizzId)
  if (prev === undefined || emittedAtMs < prev) {
    byRizz.set(rizzId, emittedAtMs)
    setDeliveryEvidence(evidenceIndex, bare, rizzId, evidence)
  } else if (prev === emittedAtMs && evidence === "confirmed") {
    setDeliveryEvidence(evidenceIndex, bare, rizzId, "confirmed")
  }
}

/** Parse a `cmon-logging` text (`YYYY-MM-DD HH:mm:ss.SSS±HH:MM`) or ISO-8601 timestamp into UTC epoch ms. */
export function parseLogTimestampMs(timestamp: string): number {
  const trimmed = timestamp.trim()
  if (!trimmed) return Number.NaN
  const normalized = trimmed.includes("T") ? trimmed : trimmed.replace(" ", "T")
  return Date.parse(normalized)
}

function parseTextFieldTokens(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  let i = 0
  const len = text.length
  while (i < len) {
    while (i < len && /\s/.test(text[i]!)) i += 1
    if (i >= len) break
    const keyStart = i
    while (i < len && text[i] !== "=" && !/\s/.test(text[i]!)) i += 1
    if (i >= len || text[i] !== "=") {
      while (i < len && !/\s/.test(text[i]!)) i += 1
      continue
    }
    const key = text.slice(keyStart, i)
    i += 1
    if (i >= len) {
      out[key] = ""
      break
    }
    if (text[i] === "\"") {
      const startQuote = i
      i += 1
      while (i < len) {
        if (text[i] === "\\" && i + 1 < len) {
          i += 2
          continue
        }
        if (text[i] === "\"") {
          i += 1
          break
        }
        i += 1
      }
      const rawQuoted = text.slice(startQuote, i)
      try {
        out[key] = String(JSON.parse(rawQuoted))
      } catch {
        out[key] = rawQuoted.slice(1, rawQuoted.endsWith("\"") ? -1 : undefined)
      }
    } else {
      const valStart = i
      while (i < len && !/\s/.test(text[i]!)) i += 1
      out[key] = text.slice(valStart, i)
    }
  }
  return out
}

function extractFields(fields: string | Record<string, unknown> | undefined): Record<string, string> {
  if (!fields) return {}
  if (typeof fields === "string") return parseTextFieldTokens(fields)
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      out[key] = String(value)
    }
  }
  return out
}

function resolveLogDirs(options: EvaluateCheckResultsOptions, env: NodeJS.ProcessEnv): string[] {
  const root = options.cmonLogDir ?? (env.CMON_LOG_DIR?.trim() || join(xdgStateHome(env), "cmon-logging"))
  if (!existsSync(root)) return []
  const dirs: string[] = [root]
  try {
    for (const entry of readdirSync(root).sort()) {
      const full = join(root, entry)
      try {
        if (statSync(full).isDirectory()) dirs.push(full)
      } catch {
        continue
      }
    }
  } catch {
    return []
  }
  return dirs
}

function selectArchiveFiles(dir: string, sinceMs?: number): string[] {
  let entries: string[]
  try {
    entries = readdirSync(dir).sort()
  } catch {
    return []
  }
  const files: string[] = []
  for (const name of entries) {
    if (!name.endsWith(".log") && !name.endsWith(".jsonl")) continue
    if (SUMMARY_LOG_RE.test(name)) continue
    const full = join(dir, name)
    try {
      const st = statSync(full)
      if (!st.isFile()) continue
      if (sinceMs !== undefined && st.mtimeMs < sinceMs) continue
      files.push(full)
    } catch {
      continue
    }
  }
  return files
}

function ensureBucket(
  buckets: Map<string, MutableCheckBucket>,
  check: string,
  rizzId: string,
  where: string,
): MutableCheckBucket {
  const key = `${rizzId}\0${check}\0${where}`
  const existing = buckets.get(key)
  if (existing) return existing
  const created: MutableCheckBucket = {
    check,
    rizzId,
    where,
    sessions: new Map<string, SessionCheckState>(),
    errors: 0,
    noAuthorSession: 0,
  }
  buckets.set(key, created)
  return created
}

function ingestCheckLine(
  raw: string,
  buckets: Map<string, MutableCheckBucket>,
  targetRizzId: string | undefined,
  sinceMs: number | undefined,
): void {
  if (!raw.includes("rizz_id")) return
  const parsed = parseLogLine(raw)
  if (!parsed) return
  const tsMs = parseLogTimestampMs(parsed.timestamp)
  if (Number.isNaN(tsMs)) return
  if (sinceMs !== undefined && tsMs < sinceMs) return

  const fields = extractFields(parsed.fields)
  const check = fields.check?.trim()
  const rawRizzId = fields.rizz_id?.trim()
  const where = fields.where?.trim()
  const result = fields.result?.trim()
  if (!check || !rawRizzId || !where || !result || !VALID_OUTCOMES.has(result)) return

  const rizzId = canonicalRizzId(rawRizzId)
  if (targetRizzId !== undefined && rizzId !== targetRizzId) return

  const bucket = ensureBucket(buckets, check, rizzId, where)
  const outcome = result as CheckOutcome
  if (outcome === "not-applicable") return
  if (outcome === "error") {
    bucket.errors += 1
    return
  }

  const authorSession = fields.author_session?.trim()
  if (!authorSession) {
    bucket.noAuthorSession += 1
    return
  }

  const sessionKey = bareSessionId(authorSession)
  const prev = bucket.sessions.get(sessionKey)
  if (!prev) {
    bucket.sessions.set(sessionKey, {
      firstCountedAt: tsMs,
      hasFailed: outcome === "failed",
      hasPassed: outcome === "passed",
    })
    return
  }
  if (tsMs < prev.firstCountedAt) prev.firstCountedAt = tsMs
  if (outcome === "failed") prev.hasFailed = true
  if (outcome === "passed") prev.hasPassed = true
}

/** Scan `cmon-logging` archives and return per-check summaries alongside delivery evidence basis. */
export function evaluateCheckResultsWithEvidence(options: EvaluateCheckResultsOptions): {
  readonly checks: readonly CheckAdherenceSummary[]
  readonly evidence: CheckDeliveryEvidenceCounts
} {
  const env = options.env ?? process.env
  const targetRizzId = options.rizzId !== undefined ? canonicalRizzId(options.rizzId) : undefined
  const buckets = new Map<string, MutableCheckBucket>()

  for (const dir of resolveLogDirs(options, env)) {
    for (const file of selectArchiveFiles(dir, options.sinceMs)) {
      let buf: Buffer
      try {
        buf = readFileSync(file)
      } catch {
        continue
      }
      if (!buf.includes(RIZZ_ID_MARKER)) continue
      const content = buf.toString("utf8")
      for (const line of content.split("\n")) {
        if (!line) continue
        ingestCheckLine(line, buckets, targetRizzId, options.sinceMs)
      }
    }
  }

  let confirmedDeliveredSessions = 0
  let legacyEstimateDeliveredSessions = 0

  const checks = [...buckets.values()]
    .sort((a, b) => a.rizzId.localeCompare(b.rizzId) || a.check.localeCompare(b.check) || a.where.localeCompare(b.where))
    .map((bucket) => {
      let failedDelivered = 0
      let failedNotDelivered = 0
      let passedDelivered = 0
      let passedNotDelivered = 0
      for (const [authorSession, state] of bucket.sessions.entries()) {
        const deliveredAt = options.sessionDeliveries.get(authorSession)?.get(bucket.rizzId)
        const deliveredBefore = deliveredAt !== undefined && deliveredAt < state.firstCountedAt
        if (deliveredBefore) {
          const ev = options.sessionDeliveryEvidence?.get(authorSession)?.get(bucket.rizzId) ?? "selection-only"
          if (ev === "confirmed") confirmedDeliveredSessions += 1
          else legacyEstimateDeliveredSessions += 1
        }
        if (state.hasFailed) {
          if (deliveredBefore) failedDelivered += 1
          else failedNotDelivered += 1
        } else if (state.hasPassed) {
          if (deliveredBefore) passedDelivered += 1
          else passedNotDelivered += 1
        }
      }
      return {
        check: bucket.check,
        rizzId: bucket.rizzId,
        where: bucket.where,
        failed: { delivered: failedDelivered, notDelivered: failedNotDelivered },
        passed: { delivered: passedDelivered, notDelivered: passedNotDelivered },
        errors: bucket.errors,
        noAuthorSession: bucket.noAuthorSession,
      }
    })
  return { checks, evidence: { confirmedDeliveredSessions, legacyEstimateDeliveredSessions } }
}

/** Scan `cmon-logging` archives and compute per-author-session adherence check summaries (`SRQ-RIZ-090`). */
export function evaluateCheckResults(options: EvaluateCheckResultsOptions): readonly CheckAdherenceSummary[] {
  return evaluateCheckResultsWithEvidence(options).checks
}
