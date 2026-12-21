import test from "node:test"
import assert from "node:assert/strict"
import {
  RizzstructionsEngine,
  type AttentionBudget,
  type DeliverySink,
} from "../src/index.js"

/**
 * The forms a compaction speaks — the engine decides them (SRQ-RIZ-067).
 */

/** A budget small enough that the pacing of the forms is observable in a few steps. */
const SMALL_BUDGET: AttentionBudget = {
  tokensPerWindow: 100,
  windowSteps: 10,
  formSplit: { full: 0.5, brief: 0.3, nudge: 0.2 },
  priorityWeights: { critical: 8, high: 4, normal: 2, low: 1 },
}

/** Collects what the engine writes into the transcript of a session. */
function transcriptSink(): { sink: DeliverySink; texts: string[] } {
  const texts: string[] = []
  return { sink: { pushTranscript: (text) => void texts.push(text) }, texts }
}

test("a compaction speaks the brief form of a rule and keeps the full form of a critical one", async () => {
  const engine = new RizzstructionsEngine({ budget: SMALL_BUDGET })
  const { sink, texts } = transcriptSink()

  engine.register({
    id: "reminder",
    owner: "test",
    label: "reminder",
    on: ["prompt", "compaction"],
    priority: "normal",
    forms: { full: "FULL", brief: "BRIEF", nudge: "NUDGE" },
  })
  engine.register({
    id: "critical",
    owner: "test",
    label: "critical",
    on: ["prompt", "compaction"],
    priority: "critical",
    forms: { full: "CRITICAL FULL", brief: "CRITICAL BRIEF", nudge: "CRITICAL NUDGE" },
  })

  // The prompt speaks both rules in full.
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(texts.sort(), ["CRITICAL FULL", "FULL"])

  // The compaction speaks the lean form: the context that held the full forms is gone, and a
  // burst of full forms would fill the fresh context with what it just lost. Only the critical
  // rule keeps its full form — its text is the one the session cannot work without.
  texts.length = 0
  await engine.evaluate("s1", "compaction", {}, sink)
  assert.deepEqual(texts.sort(), ["BRIEF", "CRITICAL FULL"])
})
