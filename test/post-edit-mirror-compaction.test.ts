import assert from "node:assert/strict"
import test from "node:test"
import {
  RizzstructionsEngine,
  createAccountabilityInstructions,
  type ContractOpeningSnapshot,
} from "../src/index.js"

function setupMirrorSession() {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", createAccountabilityInstructions())
  const base: ContractOpeningSnapshot = {
    phase: "working",
    isChatOnly: false,
    requests: [],
    activeRequests: [{ meaning: "Implement feature", expectedResult: "tests pass", phase: "working" }],
    paths: [],
    settled: [],
  }
  const publish = (paths: string[]) => engine.setState("s-compact", "contract", { ...base, paths })
  const editAfter = async () =>
    (await engine.evaluate("s-compact", "tool.after", { tool: "edit" }, { pushTranscript: () => {} })).filter(
      ({ ruleId }) => ruleId === "post-edit-mirror",
    )
  return { engine, publish, editAfter }
}

test("post-edit-mirror compacts repeated newly modified file checks within the same turn and refreshes on new turn or compaction", async () => {
  const { engine, publish, editAfter } = setupMirrorSession()

  engine.noteUserPrompt("s-compact")
  publish(["src/first.ts"])
  const [first] = await editAfter()
  assert.ok(first)
  assert.equal(first.form, "full")
  assert.match(first.text, /newly modified file\(s\): src\/first\.ts\. Does an active request need this change\? If none does, undo it/)

  // Second and third newly modified files in the same turn stay full-form deliveries with compact wording.
  publish(["src/first.ts", "src/second.ts"])
  const [second] = await editAfter()
  assert.ok(second)
  assert.equal(second.form, "full")
  assert.match(second.text, /newly modified file\(s\): src\/second\.ts\. Needed by an active request\?/)
  assert.doesNotMatch(second.text, /If none does, undo it/)
  assert.ok(second.text.length < first.text.length, "compact same-turn check must be shorter than initial check")

  publish(["src/first.ts", "src/second.ts", "src/third.ts"])
  const [third] = await editAfter()
  assert.ok(third)
  assert.match(third.text, /newly modified file\(s\): src\/third\.ts\. Needed by an active request\?/)

  // Compaction resets the turn-level compaction memory so the full wording returns once.
  await engine.evaluate("s-compact", "compaction", {}, { pushTranscript: () => {} })
  publish(["src/first.ts", "src/second.ts", "src/third.ts", "src/after-compact.ts"])
  const [afterCompact] = await editAfter()
  assert.ok(afterCompact)
  assert.match(afterCompact.text, /src\/after-compact\.ts\. Does an active request need this change\? If none does, undo it/)

  // Next user turn also starts fresh with the full wording, then compacts again within that turn.
  engine.noteUserPrompt("s-compact")
  publish(["src/first.ts", "src/second.ts", "src/third.ts", "src/after-compact.ts", "src/next-turn-1.ts"])
  const [nextTurnFirst] = await editAfter()
  assert.ok(nextTurnFirst)
  assert.match(nextTurnFirst.text, /src\/next-turn-1\.ts\. Does an active request need this change\? If none does, undo it/)

  publish(["src/first.ts", "src/second.ts", "src/third.ts", "src/after-compact.ts", "src/next-turn-1.ts", "src/next-turn-2.ts"])
  const [nextTurnSecond] = await editAfter()
  assert.ok(nextTurnSecond)
  assert.match(nextTurnSecond.text, /src\/next-turn-2\.ts\. Needed by an active request\?/)
})
