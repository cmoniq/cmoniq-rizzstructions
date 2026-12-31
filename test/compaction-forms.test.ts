import test from "node:test"
import assert from "node:assert/strict"
import { RizzstructionsEngine, type DeliverySink } from "../src/index.js"

/**
 * The forms a compaction speaks — the engine decides them (SRQ-RIZ-067).
 */

/** Collects what the engine writes into the transcript of a session. */
function transcriptSink(): { sink: DeliverySink; texts: string[] } {
  const texts: string[] = []
  return { sink: { pushTranscript: (text) => void texts.push(text) }, texts }
}

test("a compaction speaks every reminder in full, whatever its priority (WF-RIZ-05)", async () => {
  const engine = new RizzstructionsEngine()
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

  // The compaction removed both texts, and no clock brings them back later.
  texts.length = 0
  const delivered = await engine.evaluate("s1", "compaction", {}, sink)
  assert.deepEqual(texts.sort(), ["CRITICAL FULL", "FULL"])
  assert.deepEqual(delivered.map(({ reason }) => reason), ["compaction", "compaction"])
})

test("a text that a compaction took out of the session is new when its scope is back", async () => {
  const engine = new RizzstructionsEngine()
  const { sink } = transcriptSink()
  let hasScope = true
  engine.register({
    id: "rule:domain:web",
    owner: "test",
    label: "web",
    on: ["prompt", "compaction"],
    forms: { full: "RULES FULL", brief: "RULES BRIEF", nudge: "RULES NUDGE" },
    when: () => hasScope,
  })
  const formsOf = async (event: "prompt" | "compaction") =>
    (await engine.evaluate("s1", event, {}, sink)).map(({ form, reason }) => [form, reason])

  assert.deepEqual(await formsOf("prompt"), [["full", "activation"]])
  // The scope leaves with the compaction: compaction already dropped the text from context so no withdrawal notice is sent (SRQ-RIZ-049 / t-91ce46).
  hasScope = false
  assert.deepEqual(await formsOf("compaction"), [])
  hasScope = true
  assert.deepEqual(await formsOf("prompt"), [["full", "activation"]])
  // Without a compaction, the text still stands in context so leaving emits one withdrawal notice, and returning brings full again.
  hasScope = false
  assert.deepEqual(await formsOf("prompt"), [["withdrawal", undefined]])
  hasScope = true
  assert.deepEqual(await formsOf("prompt"), [["full", "activation"]])
})

test("the text for the summarizer comes before every compaction", async () => {
  const engine = new RizzstructionsEngine()
  const { sink, texts } = transcriptSink()
  engine.register({
    id: "for-the-summary",
    owner: "test",
    label: "for the summary",
    on: ["compaction.before"],
    priority: "critical",
    forms: { full: "KEEP THE REQUESTS", brief: "KEEP", nudge: "K" },
  })

  await engine.evaluate("s1", "compaction.before", {}, sink)
  await engine.evaluate("s1", "compaction", {}, sink)
  await engine.evaluate("s1", "compaction.before", {}, sink)
  // A host that cannot report the end of a compaction still gets the text at the next one.
  await engine.evaluate("s1", "compaction.before", {}, sink)
  assert.deepEqual(texts, Array(3).fill("KEEP THE REQUESTS"))
})

test("a compaction speaks the rules of a scope and a skill in full, whatever their priority", async () => {
  const engine = new RizzstructionsEngine()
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
