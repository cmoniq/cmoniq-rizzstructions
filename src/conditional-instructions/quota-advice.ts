/**
 * Conditional instruction surfacing low-noise, dismissible subscription-switch nudges
 * pushed by quotapus via machine-wide state (`SRQ-RIZ-079`, `SRQ-QTP-025`).
 */

import type { PromptPriority } from "../core/prompt.js"
import type { ConditionalInstruction } from "../core/types.js"

/** Machine-state namespace populated by quotapus (`POST /state`, `scope: "machine"`). */
export const QUOTA_ADVICE_STATE_NAMESPACE = "quota-advice"

/** Rule identifier of the quota-advice conditional instruction. */
export const QUOTA_ADVICE_RULE_ID = "quota-advice"

/** Maximum age (30 minutes) of a published quota-advice snapshot before treating it as stale. */
export const QUOTA_ADVICE_MAX_AGE_MS = 30 * 60 * 1000

/** Minimum urgency multiple (`#1 / active`) required before nudging a switch (`2A` threshold). */
export const QUOTA_ADVICE_MIN_URGENCY_RATIO = 1.25

/** Wildcard subscription identifier dismissing all switch nudges until expiry. */
const DISMISS_ALL_TARGET = "*"

/** Default subscription ownership for IDEs tied to one provider. */
const PROGRAM_SUBSCRIPTION_MAP: Readonly<Record<string, string>> = {
  "claude-code": "claude",
  codex: "openai",
  antigravity: "google",
}

/** Subset of a quotapus `AdviceCandidate` read by rizzstructions. */
export interface QuotaAdviceCandidate {
  readonly rank?: number
  readonly subscription: string
  readonly label: string
  readonly pool: string
  readonly primaryUrgency: number
  readonly reason: string
  readonly week?: { readonly resetAt?: string }
  readonly fiveHour?: { readonly resetAt?: string }
}

/** Subset of a quotapus `AdviceDismissal` read by rizzstructions. */
export interface QuotaAdviceDismissal {
  readonly subscription: string
  readonly pool?: string
  readonly until: string
}

/** Machine-wide quota-advice snapshot published by quotapus. */
export interface QuotaAdviceSnapshot {
  readonly readAt?: string
  readonly recommended?: readonly QuotaAdviceCandidate[]
  readonly dismissals?: readonly QuotaAdviceDismissal[]
}

/** Per-session engine state synchronized before rule evaluation. */
export interface QuotaAdviceSessionState {
  readonly program?: string
  readonly model?: string
  readonly advice?: QuotaAdviceSnapshot
  readonly nudgedTarget?: string
}

/** Evaluated switch recommendation ready to render into a conditional instruction. */
export interface QuotaSwitchNudge {
  readonly targetKey: string
  readonly top: QuotaAdviceCandidate
  readonly activeSubscription: string
  readonly activePool?: QuotaAdviceCandidate
}

/** Infer the subscription id from an explicit model identifier when recognizable. */
export function inferSubscriptionFromModel(model: string | undefined): string | undefined {
  if (typeof model !== "string") return undefined
  const lower = model.trim().toLowerCase()
  if (lower.length === 0) return undefined
  if (lower.includes("claude") || lower.includes("anthropic")) return "claude"
  if (lower.includes("gemini") || lower.includes("google")) return "google"
  if (lower.includes("minimax")) return "minimax"
  if (
    lower.includes("codex") ||
    lower.includes("openai") ||
    /(?:^|\/)(?:gpt-|o1|o3|o4)/.test(lower)
  ) {
    return "openai"
  }
  return undefined
}

/** Resolve which subscription the current IDE session is consuming. */
export function resolveActiveSubscription(
  program: string | undefined,
  model: string | undefined,
): string | undefined {
  const fromModel = inferSubscriptionFromModel(model)
  if (fromModel !== undefined) return fromModel
  if (typeof program !== "string") return undefined
  return PROGRAM_SUBSCRIPTION_MAP[program.trim().toLowerCase()]
}

/** Return the target key (`subscription/pool`) of the top recommended candidate if valid. */
export function topAdviceTargetKey(advice: QuotaAdviceSnapshot | undefined): string | undefined {
  const top = advice?.recommended?.[0]
  if (!isValidCandidate(top)) return undefined
  return `${top.subscription}/${top.pool}`
}

/** Evaluate whether a session should receive a one-line switch nudge right now. */
export function evaluateQuotaSwitchNudge(
  state: QuotaAdviceSessionState | undefined,
  nowMs: number,
): QuotaSwitchNudge | undefined {
  const advice = state?.advice
  if (!advice || typeof advice.readAt !== "string") return undefined
  const readAtMs = Date.parse(advice.readAt)
  if (Number.isNaN(readAtMs) || nowMs - readAtMs > QUOTA_ADVICE_MAX_AGE_MS || readAtMs - nowMs > QUOTA_ADVICE_MAX_AGE_MS) {
    return undefined
  }
  const recommended = Array.isArray(advice.recommended) ? advice.recommended.filter(isValidCandidate) : []
  const top = recommended[0]
  if (!top || top.primaryUrgency <= 0) return undefined
  if (hasExpiredReset(top, nowMs)) return undefined
  if (isDismissed(top, advice.dismissals, nowMs)) return undefined

  const activeSubscription = resolveActiveSubscription(state?.program, state?.model)
  if (activeSubscription === undefined || activeSubscription === top.subscription) return undefined

  const activePool = recommended.find((entry) => entry.subscription === activeSubscription)
  if (
    activePool !== undefined &&
    activePool.primaryUrgency > 0 &&
    top.primaryUrgency < activePool.primaryUrgency * QUOTA_ADVICE_MIN_URGENCY_RATIO
  ) {
    return undefined
  }

  const targetKey = `${top.subscription}/${top.pool}`
  if (state?.nudgedTarget === targetKey) return undefined
  return { targetKey, top, activeSubscription, ...(activePool ? { activePool } : {}) }
}

/** Render the three-form conditional instruction for a matched switch nudge. */
export function renderQuotaAdviceInstruction(
  match: QuotaSwitchNudge,
): { readonly full: string; readonly brief: string; readonly nudge: string } {
  const { top, activeSubscription, activePool } = match
  const activeDesc = activePool
    ? `${activeSubscription} (${activePool.reason})`
    : `${activeSubscription} (currently unavailable or lower priority)`
  const dismissCmd = `quotapus advise dismiss --subscription ${top.subscription}`
  const brief =
    `Mention once in one short line at the start of your reply (do not block the user's task): ` +
    `Quota tip — ${top.label} / ${top.pool} (${top.reason}) outranks ${activeSubscription} right now; ` +
    `run \`quotapus advise\` for details, or say "dismiss" (runs \`${dismissCmd}\`) to snooze this nudge.`
  const full =
    `${brief}\n` +
    `Active subscription context: ${activeDesc}. ` +
    `If the developer replies "dismiss" or asks to stop nudging, run \`${dismissCmd}\` (or \`quotapus advise dismiss\` to snooze all) and continue normally.`
  const nudge =
    `Quota tip (mention in 1 line, non-blocking): ${top.label} / ${top.pool} (${top.reason}) outranks ${activeSubscription}; ` +
    `dismiss with \`${dismissCmd}\`.`
  return { full, brief, nudge }
}

/** Create the conditional instruction delivering quotapus manual-task switch nudges. */
export function createQuotaAdviceInstruction(opts?: {
  owner?: string
  namespace?: string
  priority?: PromptPriority
}): ConditionalInstruction {
  const owner = opts?.owner ?? "quotapus"
  const namespace = opts?.namespace ?? QUOTA_ADVICE_STATE_NAMESPACE

  return {
    id: QUOTA_ADVICE_RULE_ID,
    owner,
    label: "subscription quota advice",
    purpose:
      "Nudges the developer once per session when a different AI subscription has meaningfully higher expiring room than the active IDE subscription, with instant dismissal support.",
    surface: "contract",
    on: ["prompt"],
    priority: opts?.priority ?? "low",
    trigger: {
      when: {},
      followUpAction:
        "Add one concise non-blocking line noting the higher-urgency subscription and how to dismiss (`quotapus advise dismiss`).",
    },
    until: "turn-end",
    when: (ctx) =>
      evaluateQuotaSwitchNudge(ctx.state<QuotaAdviceSessionState>(namespace), ctx.now) !== undefined,
    render: (ctx) => {
      const match = evaluateQuotaSwitchNudge(ctx.state<QuotaAdviceSessionState>(namespace), ctx.now)
      if (!match) return undefined
      const forms = renderQuotaAdviceInstruction(match)
      return {
        forms,
        detail: `quota advice: ${match.top.subscription}/${match.top.pool} > ${match.activeSubscription}`,
        summary: forms.brief,
      }
    },
  }
}

function isValidCandidate(value: unknown): value is QuotaAdviceCandidate {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const rec = value as Partial<QuotaAdviceCandidate>
  return (
    typeof rec.subscription === "string" &&
    rec.subscription.length > 0 &&
    typeof rec.label === "string" &&
    rec.label.length > 0 &&
    typeof rec.pool === "string" &&
    rec.pool.length > 0 &&
    typeof rec.primaryUrgency === "number" &&
    Number.isFinite(rec.primaryUrgency) &&
    typeof rec.reason === "string" &&
    rec.reason.length > 0
  )
}

function hasExpiredReset(candidate: QuotaAdviceCandidate, nowMs: number): boolean {
  for (const resetAt of [candidate.week?.resetAt, candidate.fiveHour?.resetAt]) {
    if (typeof resetAt !== "string") continue
    const resetMs = Date.parse(resetAt)
    if (!Number.isNaN(resetMs) && resetMs <= nowMs) return true
  }
  return false
}

function isDismissed(
  candidate: QuotaAdviceCandidate,
  dismissals: readonly QuotaAdviceDismissal[] | undefined,
  nowMs: number,
): boolean {
  if (!Array.isArray(dismissals) || dismissals.length === 0) return false
  return dismissals.some((entry) => {
    if (!entry || typeof entry.subscription !== "string" || typeof entry.until !== "string") return false
    const untilMs = Date.parse(entry.until)
    if (Number.isNaN(untilMs) || untilMs <= nowMs) return false
    if (entry.subscription === DISMISS_ALL_TARGET) return true
    if (entry.subscription !== candidate.subscription) return false
    return entry.pool === undefined || entry.pool === candidate.pool
  })
}
