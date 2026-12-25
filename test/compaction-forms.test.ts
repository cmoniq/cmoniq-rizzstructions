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

test("a compaction speaks the brief form of a reminder and keeps the full form of a critical one", async () => {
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

  // The prompt speaks both reminders in full.
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(texts.sort(), ["CRITICAL FULL", "FULL"])

  // A reminder comes back by itself, so its lean form is enough. The critical one keeps its full
  // form — its text is the one the session cannot work without.
  texts.length = 0
  await engine.evaluate("s1", "compaction", {}, sink)
  assert.deepEqual(texts.sort(), ["BRIEF", "CRITICAL FULL"])
})

test("a compaction speaks the rules of a scope and a skill in full, whatever their priority", async () => {
  const engine = new RizzstructionsEngine({ budget: SMALL_BUDGET })
  const { sink, texts } = transcriptSink()
  const text = { owner: "test", label: "text", on: ["prompt", "compaction"] as const, priority: "low" as const }

  engine.register({ ...text, id: "rule:domain:web", forms: { full: "RULES FULL", brief: "RULES BRIEF", nudge: "RULES NUDGE" } })
  engine.register({ ...text, id: "rizzplay:tool:skill:use-tool", ability: "skill:use-tool", forms: { full: "SKILL FULL", brief: "SKILL BRIEF", nudge: "SKILL NUDGE" } })
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(texts.sort(), ["RULES FULL", "SKILL FULL"])

  texts.length = 0
  await engine.evaluate("s1", "compaction", {}, sink)
  assert.deepEqual(texts.sort(), ["RULES FULL", "SKILL FULL"])
})
