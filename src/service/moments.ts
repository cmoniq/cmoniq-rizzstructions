import type { CliInstructionEvent } from "../conditional-instructions/cli-instruction.js"
import type { ServiceMoment } from "./protocol.js"

/**
 * The moments of a session, in the two vocabularies of the package.
 *
 * The hosts speak the moment (`prompt`, `pre-tool`, `post-tool`, `compaction`); the rules of
 * the engine speak the event of the engine (`tool.before`, `tool.after`, `compaction`, …). The
 * mapping is the one the command line hooks already use, so that an instruction speaks in the
 * service exactly when it speaks in the host that evaluates it on its own.
 *
 * The moment of the model call is the prompt: a program that asks for the prompt and the tool
 * calls in one request gets every instruction once, because the answer carries every
 * instruction once.
 */
export const MOMENT_EVENTS: Readonly<
  Record<ServiceMoment, { readonly cli?: CliInstructionEvent; readonly canonical: readonly string[] }>
> = {
  prompt: { cli: "prompt", canonical: ["prompt"] },
  // The moment before the tool runs does not speak the context on its own: the model call that
  // follows the tool call speaks it, so that the context speaks once per model call.
  "pre-tool": { cli: "pre-tool", canonical: ["tool.before"] },
  "post-tool": { cli: "post-tool", canonical: ["tool.after"] },
  // A compaction speaks the instructions of the prompt again: the summary dropped what the
  // session said before it. The rules of the engine add the instructions of the compaction.
  compaction: { cli: "prompt", canonical: ["compaction"] },
  // The moment before the compaction speaks the instructions of the summarizer: they tell it
  // what has to survive the summary. The hosts have no rule of their own for this moment, so
  // the fallback of the tool speaks it itself.
  "compaction-before": { canonical: ["compaction.before"] },
  "session-created": { canonical: ["session.created"] },
  "session-deleted": { canonical: ["session.deleted"] },
}
