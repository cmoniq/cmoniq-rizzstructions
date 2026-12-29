import assert from "node:assert/strict"
import test from "node:test"
import {
  RizzstructionsEngine,
  createAccountabilityInstructions,
  type ContractOpeningSnapshot,
} from "../src/index.js"
import { registryDeliveries } from "../src/service/registry-deliveries.js"
import { fillMessage } from "../src/tools/fill-message.js"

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

test("SRQ-RIZ-037 / SRQ-RIZ-067: repeat post-edit-mirror deliveries in the same turn use compact nudge framing without repeating section wrappers", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", createAccountabilityInstructions())
  const key = "claude-code/s-compact-framing"
  const base: ContractOpeningSnapshot = {
    phase: "working",
    isChatOnly: false,
    requests: [],
    activeRequests: [{ meaning: "Fix tokenizer edge case", expectedResult: "tests pass", phase: "working" }],
    paths: [],
    settled: [],
  }
  const publish = (paths: string[]) => engine.setState(key, "contract", { ...base, paths })
  const deliverPostTool = async () => {
    const { deliveries } = await registryDeliveries(
      engine,
      key,
      { program: "claude-code", session: "s-compact-framing", moments: ["post-tool"] },
      { tool: "edit" },
    )
    return deliveries.filter((delivery) => delivery.id === "post-edit-mirror")
  }

  engine.noteUserPrompt(key)
  publish(["src/first.ts"])
  const [first] = await deliverPostTool()
  assert.ok(first)
  assert.equal(first.form, "full")
  assert.match(first.text, /section rizzstructions\.instruction post-edit-mirror cmon-rizzstructions-/)
  assert.match(first.text, /POST-EDIT ACCOUNTABILITY MIRROR/)
  assert.match(first.text, /Accountability check — newly modified file\(s\): src\/first\.ts\. Does an active request need this change\?/)

  // Repeat edit in the same turn uses compact 1-line nudge framing without section anchors or uppercase heading.
  publish(["src/first.ts", "tmp-probe/probe1.test.ts"])
  const [repeat1] = await deliverPostTool()
  assert.ok(repeat1)
  assert.equal(repeat1.form, "nudge")
  assert.doesNotMatch(repeat1.text, /\n/)
  assert.doesNotMatch(repeat1.text, /Informative note to all agents:/)
  assert.doesNotMatch(repeat1.text, /POST-EDIT ACCOUNTABILITY MIRROR/)
  assert.match(repeat1.text, /Post-edit check — newly modified file\(s\): tmp-probe\/probe1\.test\.ts\. Needed by an active request\?/)
  assert.ok(repeat1.text.length < 130, `expected compact 1-line repeat under 130 chars, got ${repeat1.text.length}: ${repeat1.text}`)
  assert.ok(repeat1.text.length * 3 < first.text.length, "compact repeat must cut full section framing noise substantially")

  // fillMessage preserves the compact 1-line text whether context marks are enabled or stripped.
  const withMarks = fillMessage("tool.after", { prompts: [repeat1], withdrawals: [], reports: [] }, { waited: [], includeContextMarks: true })
  const withoutMarks = fillMessage("tool.after", { prompts: [repeat1], withdrawals: [], reports: [] }, { waited: [], includeContextMarks: false })
  assert.equal(withMarks.text, repeat1.text)
  assert.equal(withoutMarks.text, repeat1.text)

  // Re-editing already-seen files emits nothing; additional new files in the same turn stay compact and name each new file once.
  assert.deepEqual(await deliverPostTool(), [])
  publish(["src/first.ts", "tmp-probe/probe1.test.ts", "tmp-probe/probe2.test.ts", "tmp-probe/probe3.test.ts"])
  const [repeat2] = await deliverPostTool()
  assert.ok(repeat2)
  assert.equal(repeat2.form, "nudge")
  assert.doesNotMatch(repeat2.text, /\n/)
  assert.match(repeat2.text, /tmp-probe\/probe2\.test\.ts, tmp-probe\/probe3\.test\.ts/)
  assert.doesNotMatch(repeat2.text, /probe1\.test\.ts|src\/first\.ts/)

  // Compaction resets to full section framing for the next newly modified file, then compacts again within that turn.
  await registryDeliveries(
    engine,
    key,
    { program: "claude-code", session: "s-compact-framing", moments: ["compaction"] },
    {},
  )
  publish(["src/first.ts", "tmp-probe/probe1.test.ts", "tmp-probe/probe2.test.ts", "tmp-probe/probe3.test.ts", "src/after-compact.ts"])
  const [afterCompact] = await deliverPostTool()
  assert.ok(afterCompact)
  assert.equal(afterCompact.form, "full")
  assert.match(afterCompact.text, /section rizzstructions\.instruction post-edit-mirror cmon-rizzstructions-/)
  assert.match(afterCompact.text, /src\/after-compact\.ts\. Does an active request need this change\?/)

  publish([
    "src/first.ts",
    "tmp-probe/probe1.test.ts",
    "tmp-probe/probe2.test.ts",
    "tmp-probe/probe3.test.ts",
    "src/after-compact.ts",
    "src/after-compact-2.ts",
  ])
  const [afterCompactRepeat] = await deliverPostTool()
  assert.ok(afterCompactRepeat)
  assert.equal(afterCompactRepeat.form, "nudge")
  assert.doesNotMatch(afterCompactRepeat.text, /\n/)
  assert.match(afterCompactRepeat.text, /src\/after-compact-2\.ts\. Needed by an active request\?/)

  // A new user turn restores full section framing once and compacts subsequent edits in that turn.
  engine.noteUserPrompt(key)
  publish([
    "src/first.ts",
    "tmp-probe/probe1.test.ts",
    "tmp-probe/probe2.test.ts",
    "tmp-probe/probe3.test.ts",
    "src/after-compact.ts",
    "src/after-compact-2.ts",
    "src/turn2-a.ts",
  ])
  const [turn2First] = await deliverPostTool()
  assert.ok(turn2First)
  assert.equal(turn2First.form, "full")
  assert.match(turn2First.text, /section rizzstructions\.instruction post-edit-mirror cmon-rizzstructions-/)
  assert.match(turn2First.text, /src\/turn2-a\.ts\. Does an active request need this change\?/)

  publish([
    "src/first.ts",
    "tmp-probe/probe1.test.ts",
    "tmp-probe/probe2.test.ts",
    "tmp-probe/probe3.test.ts",
    "src/after-compact.ts",
    "src/after-compact-2.ts",
    "src/turn2-a.ts",
    "src/turn2-b.ts",
  ])
  const [turn2Second] = await deliverPostTool()
  assert.ok(turn2Second)
  assert.equal(turn2Second.form, "nudge")
  assert.doesNotMatch(turn2Second.text, /\n/)
  assert.match(turn2Second.text, /src\/turn2-b\.ts\. Needed by an active request\?/)
})
