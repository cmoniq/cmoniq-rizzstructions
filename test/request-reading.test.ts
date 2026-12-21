import test from "node:test"
import assert from "node:assert/strict"
import {
  RizzstructionsEngine,
  createRequestReadingInstruction,
  renderRequestReading,
  type DeliverySink,
} from "../src/index.js"

test("request-reading fires only during phase=reading and stays silent for chat-only or later phases", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", [createRequestReadingInstruction()])

  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (text) => void pushed.push(text) }

  // 1. Reading phase -> fires with four-ears fields and anti-filler rule.
  engine.setState("s1", "contract", { phase: "reading", isChatOnly: false })
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(pushed.length, 1)
  assert.match(pushed[0]!, /Four-ears request reading/)
  assert.match(pushed[0]!, /self-disclosure/)
  assert.match(pushed[0]!, /requested-action/)
  assert.match(pushed[0]!, /expected-result/)
  assert.match(pushed[0]!, /higher-goal/)
  assert.match(pushed[0]!, /neutral/)
  assert.match(pushed[0]!, /chat/)

  // 2. Working phase -> stays silent (zero tokens once reading is recorded).
  pushed.length = 0
  engine.setState("s1", "contract", { phase: "working", isChatOnly: false })
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(pushed.length, 0)

  // 3. Validated phase -> stays silent.
  engine.setState("s1", "contract", { phase: "validated", isChatOnly: false })
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(pushed.length, 0)

  // 4. Chat-only -> stays silent.
  assert.equal(renderRequestReading({ phase: "reading", isChatOnly: true }), undefined)
  assert.equal(renderRequestReading(undefined), undefined)
})
