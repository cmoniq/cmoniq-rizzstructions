import type { PromptPriority } from "../core/prompt.js"
import type { ConditionalInstruction } from "../core/types.js"
import { CONTRACT_STATE_NAMESPACE } from "./response-opening.js"

/** The slice of contract state read by the four-ears request-reading instruction. */
export interface RequestReadingSnapshot {
  readonly phase: string
  readonly isChatOnly: boolean
}

/** Extract the bare session id from a service session key (`<program>/<session>`) or bare id. */
function bareSessionId(sessionKeyOrId: string | undefined): string | undefined {
  const trimmed = sessionKeyOrId?.trim()
  if (!trimmed) return undefined
  const slash = trimmed.indexOf("/")
  return slash >= 0 ? trimmed.slice(slash + 1).trim() || undefined : trimmed
}

/**
 * Render the four-ears request-reading instruction while the contract awaits a reading.
 *
 * Returns `undefined` outside `phase === "reading"` or for chat-only turns so the instruction
 * costs zero tokens once the reading is on record.
 */
export function renderRequestReading(
  snapshot: RequestReadingSnapshot | undefined,
  sessionId?: string,
): string | undefined {
  if (!snapshot) return undefined
  if (snapshot.isChatOnly) return undefined
  if (snapshot.phase !== "reading") return undefined

  const sid = bareSessionId(sessionId)
  const recordLine = sid
    ? `- Record with \`read_request\` using session \`${sid}\` (omit \`prompt\`; or \`rattorney request reading --session ${sid} --json '...'\`).`
    : "- Record with `read_request` (or `rattorney request reading --session <id> --json '...'`)."

  return [
    "Four-ears request reading (before changing anything) — strict ear separation, NEVER copy the same info into multiple fields:",
    recordLine,
    '- `facts` (optional): ONLY objective situation, repo/system state, decisions, or constraints — NEVER summarize what the user asks for ("Simon asks to..." belongs in `requested-action`; omit `facts` on bare commands).',
    '- `self-disclosure` (optional, human only): ONLY what the wording reveals about the speaker (values, standards, priorities, mental model) — NEVER re-list requested features as "User wants X".',
    '- `mood` (optional, human only): `[{"target","sentiment"}]` with a short attitude/feeling label (`"frustrated"`, `"emphatic"`, `"appreciative"`, `"skeptical"`) — NEVER `"neutral"` filler and NEVER action desires like `"wants X"` (refused).',
    '- `requests[]`: one entry per deliverable (never merge tasks) with `title` (<= 65 chars), concrete `requested-action` (what to do), distinct verifiable `expected-result` (proof when done), optional `higher-goal` (broader WHY beyond `expected-result`), and optional `ambiguity` (`{"text","verdict":"blocking"|"unimportant"}`, including factual misconceptions).',
    '- `focus` (optional): when editing, pass `focus` atomically on `read_request` (e.g. `abilities`, `profile`, or `none: true` for trivial edits) — otherwise call `focus_work` before the first write.',
    '- Omit optional fields when not genuinely observed (never write filler like `"None."` or `"neutral"`). For pure read-only turns with no task, use `chat` (e.g. `"no task - read-only"`).',
    "- When the message continues earlier work, set `continues` to the id of the earlier request.",
    "- After a blocking question, wait for the answer. Before the reply, validate every request against its expected result with observed evidence.",
  ].join("\n")
}

/**
 * Create the conditional instruction that guides four-ears readings during `phase === "reading"`.
 *
 * Scoped to the reading phase and withdrawn on turn-end so agents across every IDE see the
 * four-ears schema and anti-filler rules exactly when they write the reading.
 */
export function createRequestReadingInstruction(opts?: {
  owner?: string
  namespace?: string
  priority?: PromptPriority
}): ConditionalInstruction {
  const owner = opts?.owner ?? "request-contract"
  const namespace = opts?.namespace ?? CONTRACT_STATE_NAMESPACE

  return {
    id: "request-reading",
    owner,
    label: "four-ears request reading",
    purpose:
      "Guides the agent to record a genuine four-ears reading (required action/result plus optional self-disclosure, mood, higher-goal, and ambiguity without filler) before acting.",
    surface: "contract",
    on: "prompt",
    priority: opts?.priority ?? "high",
    trigger: {
      when: {},
      followUpAction: "Record your four-ears reading of the message before changing anything.",
    },
    until: "turn-end",
    when: (ctx) => Boolean(renderRequestReading(ctx.state<RequestReadingSnapshot>(namespace))),
    render: (ctx) => {
      const sid = bareSessionId(ctx.sessionID)
      const text = renderRequestReading(ctx.state<RequestReadingSnapshot>(namespace), sid)
      if (!text) return undefined
      const sessionHint = sid ? ` with session \`${sid}\` (omit \`prompt\`)` : ""
      return {
        forms: {
          full: text,
          brief:
            `Record a four-ears reading (\`read_request\`${sessionHint} / \`rattorney request reading\`) before the first change with ZERO cross-field copying: \`facts\` = objective state/decisions/constraints only (NEVER "user asks to...", omit on bare commands); \`self-disclosure\` = speaker values/priorities only (never a restated task list); \`mood\` = real attitude label (never "neutral"/"wants X"); \`requests[]\` = one request per task (concrete \`requested-action\` + distinct verifiable \`expected-result\` + optional broader \`higher-goal\` / \`ambiguity\`); or \`chat\` for read-only turns. Pass \`focus\` on \`read_request\` (or call \`focus_work\`) before editing. Wait for the answer to a blocking question, and validate every request with observed evidence before the reply.`,
          nudge:
            `Record a non-overlapping four-ears reading (\`read_request\`${sessionHint} / \`rattorney request reading\`) before the first change, with one request per task (pass \`focus\` or call \`focus_work\` before editing); wait for the answer to a blocking question, and validate every request with observed evidence before the reply.`,
        },
        detail: "reading",
        summary: "Four-ears request reading cue (phase=reading).",
      }
    },
  }
}
