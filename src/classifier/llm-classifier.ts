/**
 * Layer 2 of the target identification: the model decides between the project handbooks.
 *
 * Layer 1 (`identify.ts`) scores the work against the signals of every project handbook
 * and is certain often enough to answer alone. When it is not, this module asks the model
 * with a prompt that carries its hints, and reads its answer back - a JSON document, or
 * the two lines the models wrote before the JSON.
 */
import type { TargetIdentificationResult, TargetScoreBreakdown } from "../targets/types.js"

/** Clean 2–4 word sidebar phrase (max 35 chars, no punctuation). */
export function cleanWorkPhrase(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const cleaned = raw.replace(/[^a-zA-Z0-9 -]/g, "").replace(/\s+/g, " ").trim()
  const words = cleaned.split(" ").filter(Boolean)
  if (words.length < 2 || words.length > 4) return undefined
  if (cleaned.length > 35) return undefined
  return cleaned.toLowerCase()
}

export interface LlmClassifierPromptInput {
  readonly catalogue: string
  /** Optional domain catalogue (`- <id>: <description>`) for Layer 2 domain overlay classification. */
  readonly domainCatalogue?: string
  readonly workText: string
  readonly cwd?: string
  readonly repo?: string
  readonly contractSummary?: string
  readonly deterministicHints?: readonly TargetScoreBreakdown[]
}

/**
 * Layer 2: Build the calibrated LLM tie-breaker prompt enriched with Layer 1 signals,
 * workspace context, and Request Contract reading (when available).
 */
export function buildLlmClassifierPrompt(input: LlmClassifierPromptInput): string {
  const contextLines: string[] = []
  if (input.repo) contextLines.push(`Repository: ${input.repo}`)
  if (input.cwd) contextLines.push(`Working directory: ${input.cwd}`)
  if (input.contractSummary) contextLines.push(`Request contract reading: ${input.contractSummary}`)
  if (input.deterministicHints && input.deterministicHints.length > 0) {
    const hints = input.deterministicHints
      .slice(0, 3)
      .map((h) => `${h.id} (score=${h.score}, ${h.reasons.join(", ")})`)
      .join("; ")
    contextLines.push(`Deterministic hints: ${hints}`)
  }

  const hasDomains = Boolean(input.domainCatalogue?.trim())
  const schemaHint = hasDomains
    ? '{"target":"<project handbook id or general>","confidence":0.0-1.0,"phrase":"<subject> <predicate> (2-4 words, <=30 chars, no punctuation)","domains":[{"id":"<domain id>","confidence":0.0-1.0}]}'
    : '{"target":"<project handbook id or general>","confidence":0.0-1.0,"phrase":"<subject> <predicate> (2-4 words, <=30 chars, no punctuation)"}'

  return [
    "You classify a piece of work into one of a fixed list of project handbooks and name what the work is about.",
    `Respond with a single JSON object (no markdown fences): ${schemaHint}`,
    'If no project handbook fits, set target to "general".',
    ...(hasDomains
      ? ['Include only domains that clearly apply to this work in "domains" (empty array [] if none apply).']
      : []),
    "",
    "The project handbooks:",
    input.catalogue,
    ...(hasDomains ? ["", "The domains (0..N optional craft overlays):", input.domainCatalogue!] : []),
    ...(contextLines.length > 0 ? ["", "Context:", ...contextLines] : []),
    "",
    "The work:",
    input.workText.slice(0, 4000),
  ].join("\n")
}

export const LLM_AUTO_LOAD_CONFIDENCE = 0.75
export const LLM_TENTATIVE_CONFIDENCE = 0.45

/**
 * Parse Layer 2 LLM output: accepts strict JSON `{ target, confidence, phrase, domains? }`
 * AND falls back cleanly to legacy 2-line format (`<set>\n<phrase>`) so existing
 * mocks and models remain 100% compatible.
 */
export function parseLlmClassification(
  raw: string,
  targetIds: readonly string[],
  domainIds: readonly string[] = [],
): TargetIdentificationResult {
  const trimmed = raw.trim()
  const lookup = (candidate: string): string | undefined => {
    const lower = candidate.trim().toLowerCase()
    if (lower === "general") return "general"
    return targetIds.find((id) => id.toLowerCase() === lower)
  }
  const lookupDomain = (candidate: string): string | undefined => {
    const lower = candidate.trim().toLowerCase()
    return domainIds.find((id) => id.toLowerCase() === lower)
  }

  // 1. Try JSON (allowing optional markdown code fence).
  const unfenced = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim()
  if (unfenced.startsWith("{") && unfenced.endsWith("}")) {
    try {
      const parsed = JSON.parse(unfenced) as {
        target?: unknown
        confidence?: unknown
        phrase?: unknown
        reason?: unknown
        domains?: unknown
      }
      const targetStr = typeof parsed.target === "string" ? parsed.target : ""
      const matched = lookup(targetStr)
      const confidence =
        typeof parsed.confidence === "number" && Number.isFinite(parsed.confidence)
          ? Math.max(0, Math.min(1, parsed.confidence))
          : 0.85
      const phrase = typeof parsed.phrase === "string" ? cleanWorkPhrase(parsed.phrase) : undefined
      const parsedDomains: Array<{ id: string; confidence: number }> = []
      if (Array.isArray(parsed.domains) && domainIds.length > 0) {
        const seen = new Set<string>()
        for (const entry of parsed.domains) {
          const rawId =
            typeof entry === "string"
              ? entry
              : entry && typeof entry === "object" && typeof (entry as { id?: unknown }).id === "string"
                ? (entry as { id: string }).id
                : ""
          const matchedDom = lookupDomain(rawId)
          if (!matchedDom || seen.has(matchedDom)) continue
          seen.add(matchedDom)
          const rawConf =
            entry && typeof entry === "object" && typeof (entry as { confidence?: unknown }).confidence === "number"
              ? (entry as { confidence: number }).confidence
              : 0.85
          parsedDomains.push({
            id: matchedDom,
            confidence: Number.isFinite(rawConf) ? Math.max(0, Math.min(1, rawConf)) : 0.85,
          })
        }
      }
      if (!matched) {
        return {
          target: "general",
          layer: "llm",
          confidence: 0,
          phrase,
          unmatched: true,
          reason: `unmatched llm target "${targetStr.slice(0, 80)}"`,
          ...(parsedDomains.length > 0 ? { domains: parsedDomains } : {}),
        }
      }
      return {
        target: matched,
        layer: "llm",
        confidence,
        phrase,
        reason: typeof parsed.reason === "string" && parsed.reason ? parsed.reason : `llm classified ${matched}`,
        ...(parsedDomains.length > 0 ? { domains: parsedDomains } : {}),
      }
    } catch {
      // Fall through to 2-line parser.
    }
  }

  // 2. Legacy 2-line fallback (`<id>\n<phrase>`).
  const lines = trimmed
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
  const firstLine = (lines[0] ?? "").toLowerCase()
  const phrase = cleanWorkPhrase(lines[1])
  const matched = lookup(firstLine)
  if (!matched) {
    return {
      target: "general",
      layer: "llm",
      confidence: 0,
      phrase,
      unmatched: true,
      reason: `unmatched llm target "${firstLine.slice(0, 80)}"`,
    }
  }
  return {
    target: matched,
    layer: "llm",
    confidence: 0.85,
    phrase,
    reason: `llm classified ${matched}`,
  }
}
