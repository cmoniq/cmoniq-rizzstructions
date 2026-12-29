import type { PromptPriority } from "../core/prompt.js"
import type { ConditionalInstruction } from "../core/types.js"

/**
 * Meaning-only contract snapshot consumed by the pre-response opening conditional instruction.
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

/** Maximum number of modified paths shown in response-opening so the prompt stays within the message byte budget (SRQ-RIZ-037). */
const MAX_RESPONSE_OPENING_PATHS = 20

/** Maximum characters per formatted path label before compacting to its trailing segments. */
const MAX_RESPONSE_OPENING_PATH_CHARS = 64

function compactPathLabel(path: string): string {
  if (path.length <= MAX_RESPONSE_OPENING_PATH_CHARS) return path
  const parts = path.split("/").filter(Boolean)
  const tail = parts.length > 3 ? `…/${parts.slice(-3).join("/")}` : path
  return tail.length <= MAX_RESPONSE_OPENING_PATH_CHARS
    ? tail
    : `…${tail.slice(-(MAX_RESPONSE_OPENING_PATH_CHARS - 1))}`
}

function formatModifiedPathsLine(paths: readonly string[]): string {
  const shown = paths.slice(0, MAX_RESPONSE_OPENING_PATHS).map(compactPathLabel)
  const remaining = paths.length - shown.length
  const scopeNote =
    remaining > 0
      ? `reconcile against the requests above and verify no uncommitted changes remain before closing; showing ${shown.length} of ${paths.length}`
      : `reconcile against the requests above and verify no uncommitted changes remain before closing`
  const suffix = remaining > 0 ? ` (+${remaining} more)` : ""
  return `Files modified in this session (${scopeNote}): ${shown.join(", ")}${suffix}`
}

function formatSettledLine(settled: readonly ContractOpeningSettledItem[]): string {
  const parts = settled.map((item) => {
    const status =
      item.kind === "accepted"
        ? item.commitUnlocked
          ? "accepted, commit unlocked"
          : "accepted"
        : "superseded"
    return `**${item.meaning}** (${status})`
  })
  return `*Settled from earlier:* ${parts.join(" · ")}`
}

/**
 * Render the pre-response instruction injected right before the agent composes its reply.
 * Returns `undefined` when no response-opening structure is needed.
 */
export function renderResponseOpening(snapshot: ContractOpeningSnapshot | undefined): string | undefined {
  if (!snapshot) return undefined

  // Pure chat / read-only message: only remind about settled earlier requests if any exist.
  if (snapshot.isChatOnly) {
    if (snapshot.settled.length === 0) return undefined
    return [
      `Response protocol (chat message with earlier decisions):`,
      `- Answer concisely as plain prose (no request list, no internal IDs).`,
      `- Include this closing line verbatim:`,
      `  ${formatSettledLine(snapshot.settled)}`,
    ].join("\n")
  }

  // Only inject directly before the response: once every task is validated or awaiting clarification.
  if (snapshot.phase !== "validated" && snapshot.phase !== "question") return undefined
  if (snapshot.requests.length === 0) return undefined

  const openingBullets = snapshot.requests.map((req) => {
    const threadNote =
      req.thread.length > 1 ? ` *(continues: ${req.thread.join(" → ")})*` : ""
    return `- **${req.meaning}** · \`${req.outcome}\`${threadNote}`
  })

  const settledLine = snapshot.settled.length > 0 ? formatSettledLine(snapshot.settled) : undefined

  const bodyRules: string[] = [
    `- Mirror the opening list in the exact same order, using meanings only (**never** print raw request or record IDs).`,
    `- Name the work of other sessions only when that work is directly related to, and important for, the work of the session at hand; the work of other sessions that does not bear on it stays out of the reply.`,
  ]
  const hasCompleted = snapshot.requests.some((r) => r.outcome === "completed")
  const hasJudgement = snapshot.requests.some((r) => r.outcome === "judgement needed")
  const clarifying = snapshot.requests.filter((r) => r.outcome === "needs clarification")

  if (hasCompleted) {
    bodyRules.push(`- For each \`completed\` item: state what was done and cite the observed evidence.`)
  }
  if (hasJudgement) {
    bodyRules.push(
      `- For each \`judgement needed\` item: state clearly what fell short or remains uncertain against the expected result, cite what was observed, and ask for the user's judgement (with lettered options \`A\`, \`B\`, ... under a numbered item so the user can reply \`1A\`, \`1B\`).`,
    )
  }
  if (clarifying.length > 0) {
    bodyRules.push(
      `- For each \`needs clarification\` item: you MUST ask the clarifying question(s) directly in its body section, with concrete lettered options (\`A\`, \`B\`, ...) under numbered items (\`1A\`, \`1B\`) and a recommended default:`,
    )
    for (const item of clarifying) {
      const qs = item.questions && item.questions.length > 0 ? item.questions : ["(recorded clarifying question)"]
      for (const q of qs) {
        bodyRules.push(`  - **${item.meaning}:** ${q}`)
      }
    }
  }

  const mechanicalBlockers: string[] = []
  if (hasJudgement) mechanicalBlockers.push("one or more requests need the user's judgement")
  if (clarifying.length > 0) mechanicalBlockers.push("blocking clarification question(s) are open")
  // `snapshot.paths` accumulates every path written during the session (never cleared on commit or
  // land), so it cannot prove uncommitted work on its own; list it once below as a verification
  // reminder rather than forcing a false Layer-1 ACTION REQUIRED floor.
  const hasModifiedPaths = Boolean(snapshot.paths && snapshot.paths.length > 0)

  const closureInstruction =
    mechanicalBlockers.length > 0
      ? [
          `3. Session closure state (2-layer check — Layer 1 deterministic floor triggered):`,
          `   - **MUST** mark this reply \`ACTION REQUIRED — do not close yet\` (reasons: ${mechanicalBlockers.join("; ")}). You may NOT downgrade this to clean.`,
          `   - Under \`tl;dr\`, label the decision table(s) **Required decision** so the user knows one option MUST be chosen to reach a clean state.`,
        ]
      : [
          `3. Session closure state (2-layer check — Layer 1 mechanically clean; apply Layer 2 judgement):`,
          `   - No mechanical blocker is open. Judge honestly whether the workspace/system is stable, secure${hasModifiedPaths ? ", and free of uncommitted changes" : ""}:`,
          `     - If stable & secure${hasModifiedPaths ? " (all modified files cleanly concluded)" : ""} → mark \`CLEAN — safe to close session\`, and put any follow-up ideas under **Optional follow-ups (safe to ignore & close)**.`,
          `     - If uncommitted work remains or anything is unstable, insecure, or half-migrated → escalate to \`ACTION REQUIRED — do not close yet\` and list **Required decision** option(s).`,
        ]

  const lines: string[] = [
    `Pre-response opening protocol (active for this reply only):`,
    ``,
    `1. Start your reply with this exact meaning-only OPENING section (no raw IDs):`,
    ``,
    `**Requests in this message**`,
    ...openingBullets,
  ]
  if (settledLine) {
    lines.push(``, settledLine)
  }
  lines.push(
    ``,
    `---`,
    ``,
    `2. Body:`,
    ...bodyRules,
  )
  if (snapshot.paths && snapshot.paths.length > 0) {
    lines.push(``, formatModifiedPathsLine(snapshot.paths))
  }
  lines.push(
    ``,
    ...closureInstruction,
    ``,
    `4. End with a concise \`tl;dr\` at the very bottom (NEVER at the top; skip for trivial 1-line replies): closure state + 1-line session context, numbered items (\`1.\`, \`2.\`, ...), lettered \`A\`/\`B\` option tables (\`Option | Proposed action | Confidence | Reason | Use if\`) for any choices — and include a confidence level and concise reason on every proposal — then \`---\` and \`Reply with e.g. 1A, 2B.\`.`,
  )

  return lines.join("\n")
}

/**
 * Create the pre-response opening conditional instruction for `request-contract`.
 *
 * The prompt belongs to the reply it prepares: it opens with the meaning-only request list when
 * the contract phase is `"validated"` or `"question"` (or on chat turns that settled earlier
 * requests) — zero tokens while working. The window is the turn: the next reply opens a new one.
 */
export function createResponseOpeningInstruction(opts?: {
  owner?: string
  namespace?: string
  priority?: PromptPriority
}): ConditionalInstruction {
  const owner = opts?.owner ?? "request-contract"
  const namespace = opts?.namespace ?? CONTRACT_STATE_NAMESPACE

  return {
    id: "response-opening",
    owner,
    label: "response opening protocol",
    purpose: "Injects the meaning-only request opening section and body alignment rules directly before the agent replies.",
    surface: "contract",
    on: "prompt",
    priority: opts?.priority ?? "high",
    trigger: {
      when: {},
      followUpAction: "Open the reply with the meaning-only request list and close it with the tl;dr.",
    },
    until: "turn-end",
    when: (ctx) => {
      const snap = ctx.state<ContractOpeningSnapshot>(namespace)
      if (!snap) return false
      if (snap.isChatOnly) return snap.settled.length > 0
      return (snap.phase === "validated" || snap.phase === "question") && snap.requests.length > 0
    },
    render: (ctx) => {
      const snap = ctx.state<ContractOpeningSnapshot>(namespace)
      const text = renderResponseOpening(snap)
      if (!text) return undefined
      return {
        forms: {
          full: text,
          brief: `Response opening (${snap?.phase ?? "unknown"}): start with meaning-only "**Requests in this message**" (no raw IDs), report observed evidence, and end with tl;dr.`,
          nudge: `Open reply with "**Requests in this message**" (meaning-only) and close with tl;dr.`,
        },
        detail: snap?.phase,
        summary: `Pre-response opening protocol (${snap?.requests.length ?? 0} request(s), phase=${snap?.phase ?? "unknown"}).`,
      }
    },
  }
}
