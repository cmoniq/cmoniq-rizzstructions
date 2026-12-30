import {
  formatFocusMenu,
  readAbilityCatalogWithProfiles,
  type AbilityCatalog,
} from "@cmoniq/cmoniq-ide-adapter"
import type { PromptPriority } from "../core/prompt.js"
import type { ConditionalInstruction } from "../core/types.js"
import { CONTRACT_STATE_NAMESPACE } from "./contract-snapshot.js"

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
/** Max rendered length of `formatFocusMenu(catalog)` eligible for inline inclusion on Turn 1. */
const MAX_INLINE_FOCUS_MENU_CHARS = 240

function inlineFocusMenuOf(catalog: AbilityCatalog | undefined): string | undefined {
  if (!catalog || catalog.abilities.length === 0) return undefined
  const menu = formatFocusMenu(catalog)
  return menu.length <= MAX_INLINE_FOCUS_MENU_CHARS ? menu : undefined
}

export function renderRequestReading(
  snapshot: RequestReadingSnapshot | undefined,
  sessionId?: string,
  catalog?: AbilityCatalog,
): string | undefined {
  if (!snapshot) return undefined
  if (snapshot.isChatOnly) return undefined
  if (snapshot.phase !== "reading") return undefined

  const sid = bareSessionId(sessionId)
  const recordLine = sid
    ? `- Record with \`read_request\` using session \`${sid}\` (omit \`prompt\`; or \`rattorney request reading --session ${sid} --json '...'\`).`
    : "- Record with `read_request` (or `rattorney request reading --session <id> --json '...'`)."
  const hasCatalog = Boolean(catalog && catalog.abilities.length > 0)
  const focusMenu = inlineFocusMenuOf(catalog)
  const focusLine = focusMenu
    ? `- \`focus\` (required before writes when editing): pass \`focus\` atomically on \`read_request\` (\`profile\`, \`abilities\`, or \`none: true\` for trivial edits) to avoid a write refusal — otherwise call \`focus_work\` before the first write. ${focusMenu}`
    : hasCatalog
      ? "- `focus` (required before writes when editing): pass `focus` atomically on `read_request` (`profile`, `abilities`, or `none: true` for trivial edits; see `focus_work` for available options) — otherwise call `focus_work` before the first write."
      : "- `focus` (optional): when editing, pass `focus` atomically on `read_request` (e.g. `abilities`, `profile`, or `none: true` for trivial edits) — otherwise call `focus_work` before the first write."

  return [
    "Four-ears request reading (before changing anything) — strict ear separation, NEVER copy the same info into multiple fields:",
    recordLine,
    '- `facts` (optional): ONLY objective situation, repo/system state, or constraints — NEVER summarize what the user asks for ("User asks to..." belongs in `requested-action`); on bare commands or option picks (e.g. `"1A"`, `"yes"`), omit `facts` or state only prior objective state instead of expanding the chosen option checklist into `facts`.',
    '- `self-disclosure` (optional, human only): ONLY what the wording reveals about the speaker (values, standards, priorities, mental model) — NEVER filler or task-desire leads like `"User wants X"` / `"Wants to ..."` (refused).',
    '- `mood` (optional, human only): `[{"target","sentiment"}]` with a short attitude/feeling label (`"frustrated"`, `"emphatic"`, `"appreciative"`, `"skeptical"`) — NEVER `"neutral"` filler and NEVER action desires like `"wants X"` (refused).',
    '- `requests[]`: one entry per deliverable (never merge tasks) with `title` (<= 65 chars), concrete `requested-action` (what to do), distinct verifiable `expected-result` (proof when done), optional `higher-goal` (broader WHY beyond `expected-result`), and optional `ambiguity` (`{"text","verdict":"blocking"|"unimportant"}`, including factual misconceptions).',
    focusLine,
    '- Omit optional fields when not genuinely observed (never write filler like `"None."` or `"neutral"`). For pure read-only turns with no task, use `chat` (e.g. `"no task - read-only"`).',
    '- On follow-up replies or option picks (e.g. `"1A"`, `"yes"`, `"continue"`), set `continues` to the earlier request id instead of recapping the prior turn in `facts`.',
    "- Finish independent work before you record a blocking question or a `blocking` ambiguity: either one stops all changes of the message. After it, wait for the answer. Before the reply, validate every request against its expected result with observed evidence.",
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
  env?: NodeJS.ProcessEnv
}): ConditionalInstruction {
  const owner = opts?.owner ?? "request-contract"
  const namespace = opts?.namespace ?? CONTRACT_STATE_NAMESPACE
  const env = opts?.env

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
      const catalog = env ? readAbilityCatalogWithProfiles(env) : undefined
      const text = renderRequestReading(ctx.state<RequestReadingSnapshot>(namespace), sid, catalog)
      if (!text) return undefined
      const sessionHint = sid ? ` with session \`${sid}\` (omit \`prompt\`)` : ""
      const inlineMenu = inlineFocusMenuOf(catalog)
      const focusMenu = inlineMenu ? ` (${inlineMenu})` : ""
      return {
        forms: {
          full: text,
          brief:
            `Record a four-ears reading (\`read_request\`${sessionHint} / \`rattorney request reading\`) before the first change with ZERO cross-field copying: \`facts\` = objective state/constraints only (NEVER "user asks to..." or expanded option checklists on bare picks like "1A" — omit \`facts\` and set \`continues\` instead); \`self-disclosure\` = speaker values/priorities only (never filler or "User wants X"/"Wants to ...", refused); \`mood\` = real attitude label (never "neutral"/"wants X"); \`requests[]\` = one request per task (concrete \`requested-action\` + distinct verifiable \`expected-result\` + optional broader \`higher-goal\` / \`ambiguity\`); or \`chat\` for read-only turns. Pass \`focus\` atomically on \`read_request\`${focusMenu} (or call \`focus_work\`) before editing. Finish independent work before a blocking question, then wait for the answer, and validate every request with observed evidence before the reply.`,
          nudge:
            `Record a non-overlapping four-ears reading (\`read_request\`${sessionHint} / \`rattorney request reading\`) before the first change, with one request per task (pass \`focus\` or call \`focus_work\` before editing); finish independent work before a blocking question, then wait for the answer, and validate every request with observed evidence before the reply.`,
        },
        detail: "reading",
        summary: "Four-ears request reading cue (phase=reading).",
      }
    },
  }
}
