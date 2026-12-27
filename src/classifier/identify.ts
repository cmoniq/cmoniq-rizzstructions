import type { ExtractedTargetSignals, TargetIdentificationResult, TargetScoreBreakdown } from "../targets/types.js"
import { HANDOOK_FIT_THRESHOLD, handbookCandidatesOf, joinHandbooks } from "../targets/join.js"

export interface DeterministicMatchInput {
  /** User message text (or digest text). */
  readonly text?: string
  /** Current working directory or touched file paths. */
  readonly paths?: readonly string[]
  /** Repository name or git remote URL. */
  readonly repo?: string
}

const WEIGHT_REPO = 1.0
const WEIGHT_PATH = 0.9
const WEIGHT_HOST = 0.85
const WEIGHT_KEYWORD = 0.55

export const DETERMINISTIC_WIN_THRESHOLD = HANDOOK_FIT_THRESHOLD

/**
 * The score a `use` scope has to reach to be activated.
 *
 * Lower than the threshold of the `develop` scope on purpose: the hints of a `use` scope
 * are written by hand, so the author named the phrases that mean "the usage manual of this project
 * is needed here" — while a single keyword of a `develop` match must never hijack a session.
 */
export const USE_SCOPE_MIN_SCORE = 0.5

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").toLowerCase()
}

function containsWholeToken(haystack: string, needle: string): boolean {
  const escaped = escapeRegex(needle)
  return new RegExp(`(^|[^a-z0-9_])${escaped}([^a-z0-9_]|$)`, "i").test(haystack)
}

/** The text of the work, prepared once for every target of a comparison. */
interface PreparedMatchInput {
  readonly rawText: string
  readonly normRepo: string
  readonly normPaths: readonly string[]
  readonly combinedPathHaystack: string
}

function prepareMatchInput(input: DeterministicMatchInput): PreparedMatchInput {
  const rawText = input.text ?? ""
  const normPaths = (input.paths ?? []).map(normalizePath).filter(Boolean)
  return {
    rawText,
    normRepo: (input.repo ?? "").replace(/\\/g, "/").toLowerCase(),
    normPaths,
    combinedPathHaystack: [...normPaths, normalizePath(rawText)].join("\n"),
  }
}

/** The score of one target, with the reasons that gave it. */
interface TargetSignalScore {
  readonly score: number
  readonly reasons: readonly string[]
}

/**
 * The score of one target against the work.
 *
 * - A repo match (1.0), path match (0.90), host/IP match (0.85), or 2+ keywords (1.10)
 *   crosses the win threshold (0.80) immediately with 0ms latency and zero LLM calls.
 * - A single keyword (0.55) does NOT hijack a session on its own, but is returned in `scores`
 *   so Layer 2 receives it as a calibrated hint.
 */
function scoreTargetSignals(
  input: PreparedMatchInput,
  sig: ExtractedTargetSignals,
): TargetSignalScore {
  let score = 0
  const reasons: string[] = []

  // 1. Repo match
  if (input.normRepo) {
    for (const repoHint of sig.repos) {
      if (input.normRepo.includes(repoHint.toLowerCase())) {
        score += WEIGHT_REPO
        reasons.push(`repo:${repoHint}`)
        break
      }
    }
  }

  // 2. Path match (against touched paths, cwd, or explicit path mentioned in text)
  let matchedPath: string | undefined
  for (const pathHint of sig.paths) {
    const needle = normalizePath(pathHint)
    if (!needle) continue
    if (
      input.normPaths.some((p) => p.includes(needle)) ||
      input.combinedPathHaystack.includes(needle)
    ) {
      matchedPath = pathHint
      break
    }
  }
  if (matchedPath) {
    score += WEIGHT_PATH
    reasons.push(`path:${matchedPath}`)
  }

  // 3. Host / IP match
  let matchedHost: string | undefined
  for (const host of sig.hosts) {
    if (
      containsWholeToken(input.rawText, host) ||
      input.normPaths.some((p) => p.includes(host.toLowerCase()))
    ) {
      matchedHost = host
      break
    }
  }
  if (matchedHost) {
    score += WEIGHT_HOST
    reasons.push(`host:${matchedHost}`)
  }

  // 4. Keywords (distinct hits, capped at 2 so keywords alone max at 1.10)
  const matchedKeywords: string[] = []
  for (const kw of sig.keywords) {
    if (containsWholeToken(input.rawText, kw)) {
      matchedKeywords.push(kw)
      if (matchedKeywords.length >= 2) break
    }
  }
  if (matchedKeywords.length > 0) {
    score += matchedKeywords.length * WEIGHT_KEYWORD
    reasons.push(...matchedKeywords.map((k) => `kw:${k}`))
  }

  return { score, reasons }
}

/**
 * Layer 1: Deterministic project handbook scoring using repo, path, host, and keyword signals.
 *
 * - A repo match (1.0), path match (0.90), host/IP match (0.85), or 2+ keywords (1.10)
 *   crosses the win threshold (0.80) immediately with 0ms latency and zero LLM calls.
 * - A single keyword (0.55) does NOT hijack a session on its own, but is returned in `scores`
 *   so Layer 2 receives it as a calibrated hint.
 */
export function scoreDeterministicTargets(
  input: DeterministicMatchInput,
  signalsByTarget: Map<string, ExtractedTargetSignals>,
): { winner?: TargetIdentificationResult; scores: TargetScoreBreakdown[]; conflicted?: boolean } {
  const prepared = prepareMatchInput(input)

  const scores: TargetScoreBreakdown[] = []

  for (const [id, sig] of signalsByTarget) {
    const { score, reasons } = scoreTargetSignals(prepared, sig)
    if (score > 0) {
      scores.push({ id, score: Number(score.toFixed(2)), reasons: [...reasons] })
    }
  }

  scores.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))

  const join = joinHandbooks(handbookCandidatesOf(scores, signalsByTarget))
  const primary = join.handbooks[0]

  if (primary) {
    const confidence = Math.min(0.99, Number((0.75 + Math.min(0.24, (primary.score - 0.8) * 0.25)).toFixed(2)))
    const mainEvidence = primary.reasons[0] ?? "signal"
    const cleanPhrase = `${primary.id} ${mainEvidence.replace(/^[a-z]+:/, "")}`.slice(0, 35).toLowerCase()
    return {
      winner: {
        target: primary.id,
        layer: "deterministic",
        confidence,
        phrase: cleanPhrase,
        reason: `deterministic match (${primary.reasons.join(", ")})`,
        scores,
        handbooks: join.handbooks.map((handbook) => handbook.id),
        competitors: join.competitors,
      },
      scores,
      ...(join.conflicted ? { conflicted: true } : {}),
    }
  }

  return { scores, ...(join.conflicted ? { conflicted: true } : {}) }
}

/**
 * Layer 1: The `use` scopes that match the work.
 *
 * The overlays do not compete with each other the way the `develop` scope competes with
 * the rest: a session may carry several usage manuals at once, so every match counts and none of
 * them wins. Only the project handbooks whose `use` scope was written down are in the comparison —
 * that is the guardrail that keeps a usage manual from joining by accident.
 */
export function matchUseScopes(
  input: DeterministicMatchInput,
  useSignalsByTarget: Map<string, ExtractedTargetSignals>,
  minScore = USE_SCOPE_MIN_SCORE,
): TargetScoreBreakdown[] {
  const prepared = prepareMatchInput(input)

  const matches: TargetScoreBreakdown[] = []
  for (const [id, sig] of useSignalsByTarget) {
    const { score, reasons } = scoreTargetSignals(prepared, sig)
    if (score < minScore) continue
    matches.push({ id, score: Number(score.toFixed(2)), reasons: [...reasons] })
  }

  matches.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  return matches
}

/**
 * The score a domain has to reach to be activated by the work.
 *
 * The threshold of the `develop` scope, not the one of a `use` scope: a domain is an
 * overlay that a session wears while its craft is at hand, so a single generic keyword
 * must never put it on. A path hint (0.90) or two keywords (1.10) are the ways in — the
 * same rule that keeps one word from hijacking the project handbook.
 */
export const DOMAIN_MIN_SCORE = DETERMINISTIC_WIN_THRESHOLD

/**
 * The score a worn domain has to reach to stay on.
 *
 * Lower than the score that puts it on: the craft that is worn stays while the work still
 * speaks of it - one phrase of its own is enough to keep it - and falls away only when the
 * work has really left it. A domain that is put on needs more: one phrase is a hint, not a
 * proof. The number is its own decision: it is not the score of a `use` scope.
 */
export const DOMAIN_KEEP_SCORE = 0.5

/**
 * Layer 1: The domains that match the work.
 *
 * A domain joins the session the way a `use` scope does: it does not compete with the
 * others, every match counts. Only the domains whose keywords are written down are in the
 * comparison — that is the guardrail that keeps a domain from being worn by accident.
 * A domain needs `DOMAIN_MIN_SCORE` to join: a path hint or two keywords. One keyword is
 * not a reason to wear a craft — it is a hint for the model, nothing more.
 */
export function matchDomainScopes(
  input: DeterministicMatchInput,
  domainSignals: Map<string, ExtractedTargetSignals>,
  minScore = DOMAIN_MIN_SCORE,
): TargetScoreBreakdown[] {
  const prepared = prepareMatchInput(input)

  const matches: TargetScoreBreakdown[] = []
  for (const [id, sig] of domainSignals) {
    const { score, reasons } = scoreTargetSignals(prepared, sig)
    if (score < minScore) continue
    matches.push({ id, score: Number(score.toFixed(2)), reasons: [...reasons] })
  }

  matches.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  return matches
}

