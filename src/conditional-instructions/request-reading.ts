import type { PromptPriority } from "../core/prompt.js"
import type { ConditionalInstruction } from "../core/types.js"
import { CONTRACT_STATE_NAMESPACE } from "./response-opening.js"

/** The slice of contract state read by the four-ears request-reading instruction. */
export interface RequestReadingSnapshot {
  readonly phase: string
  readonly isChatOnly: boolean
}

/**
 * Render the four-ears request-reading instruction while the contract awaits a reading.
 *
 * Returns `undefined` outside `phase === "reading"` or for chat-only turns so the instruction
 * costs zero tokens once the reading is on record.
 */
export function renderRequestReading(snapshot: RequestReadingSnapshot | undefined): string | undefined {
  if (!snapshot) return undefined
  if (snapshot.isChatOnly) return undefined
  if (snapshot.phase !== "reading") return undefined

  return [
    "Four-ears request reading (before changing anything):",
    "- Record your reading with `read_request` (or `rattorney request reading --session <id> --json '...'`).",
    '- Message fields: `facts` (one prose string stating what the message says), plus optional `self-disclosure` (what it reveals about the user\'s state, priorities, or constraints) and `mood` (`[{"target","sentiment"}]` for real non-neutral tone only).',
    '- Split into one `requests[]` entry per distinct deliverable (never merge two tasks): `title` (<= 65 chars), required non-empty `requested-action` and `expected-result`, plus optional `higher-goal` (broader purpose) and `ambiguity` (`{"text","verdict":"blocking"|"unimportant"}`).',
    '- Omit optional fields (`self-disclosure`, `mood`, `higher-goal`, `ambiguity`) when not clearly observed — never write filler like "neutral" or "None.".',
    '- For a pure question or read-only message with no task, use `chat` (e.g. `"no task - read-only"`) with `facts` instead of `requests`.',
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
      const text = renderRequestReading(ctx.state<RequestReadingSnapshot>(namespace))
      if (!text) return undefined
      return {
        forms: {
          full: text,
          brief:
            'Record a four-ears reading (`read_request` / `rattorney request reading`): `facts`, one `requests[]` entry per deliverable (required `requested-action` + `expected-result`, optional `higher-goal`/`ambiguity`), optional `self-disclosure`/`mood` only when genuinely observed (no "neutral"/"None." filler), or `chat` for read-only turns.',
          nudge:
            "Record your four-ears reading (`read_request` / `rattorney request reading`) before acting; omit optional fields rather than writing neutral filler.",
        },
        detail: "reading",
        summary: "Four-ears request reading cue (phase=reading).",
      }
    },
  }
}
