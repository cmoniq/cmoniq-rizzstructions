import test from "node:test"
import assert from "node:assert/strict"
import {
  RizzstructionsEngine,
  createAccountabilityInstructions,
  createResponseOpeningInstruction,
  type ContractOpeningSnapshot,
  type DeliverySink,
} from "../src/index.js"
/**
 * Proves TST-RIZ-001, TST-RIZ-005, TST-RIZ-021, TST-RIZ-022 — the system requirements whose proof this suite carries.
 */


test("Accountability Loop: multi-request card, post-edit mirror (once per new file), and drift heartbeat", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", [
    createResponseOpeningInstruction(),
    ...createAccountabilityInstructions({ heartbeatInterval: 3 }),
  ])

  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (t) => void pushed.push(t) }

  const workingSnap: ContractOpeningSnapshot = {
    phase: "working",
    isChatOnly: false,
    requests: [],
    activeRequests: [
      { meaning: "Diagnose WSL DNS stalls", expectedResult: "root cause reported", phase: "working" },
      { meaning: "Check WireGuard keepalive", expectedResult: "config verified", phase: "working" },
    ],
    paths: [],
    settled: [],
  }
  engine.setState("s1", "contract", workingSnap)

  // 1. Live Contract Card lists BOTH active requests + Files changed: none
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(pushed.length, 1)
  assert.match(pushed[0], /Diagnose WSL DNS stalls → expected: root cause reported/)
  assert.match(pushed[0], /Check WireGuard keepalive → expected: config verified/)
  assert.match(pushed[0], /Files changed so far: none/)

  // 2. Agent edits a file -> Post-Edit Sanity Mirror fires ONCE on next prompt
  engine.setState("s1", "contract", { ...workingSnap, paths: ["src/dns.ts"] })
  await engine.evaluate("s1", "tool.after", { tool: "edit", input: { filePath: "src/dns.ts" } }, sink)
  pushed.length = 0
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(pushed.length, 2) // card + post-edit mirror
  assert.match(pushed[1], /Accountability check — newly modified file\(s\): src\/dns\.ts/)

  // Next prompt with no new edits -> mirror does NOT repeat
  pushed.length = 0
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(pushed.length, 1) // card only

  // 3. After 2 more tool calls (total 3 = heartbeatInterval) -> Drift Heartbeat fires
  await engine.evaluate("s1", "tool.after", { tool: "read", input: { filePath: "a.ts" } }, sink)
  await engine.evaluate("s1", "tool.after", { tool: "shell", input: { command: "git status" } }, sink)
  pushed.length = 0
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(pushed.length, 2) // card + drift heartbeat
  assert.match(pushed[1], /Accountability checkpoint \(3 tool calls\)/)
  assert.match(pushed[1], /shell\(git status\)/)

  // 4. Validated phase -> card/heartbeat stop, response-opening fires WITH modified files mirror
  engine.setState("s1", "contract", {
    ...workingSnap,
    phase: "validated",
    requests: [{ meaning: "Diagnose WSL DNS stalls", outcome: "completed", thread: [] }],
    activeRequests: [],
    paths: ["src/dns.ts"],
  })
  pushed.length = 0
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(pushed.length, 1)
  assert.match(pushed[0], /Files modified in this session.*src\/dns\.ts/)
})

test("The card speaks again after a compaction: the requests in flight survive the summary", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", [
    createResponseOpeningInstruction(),
    ...createAccountabilityInstructions({ heartbeatInterval: 3 }),
  ])

  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (t) => void pushed.push(t) }

  const workingSnap: ContractOpeningSnapshot = {
    phase: "working",
    isChatOnly: false,
    requests: [],
    activeRequests: [
      { meaning: "Diagnose WSL DNS stalls", expectedResult: "root cause reported", phase: "working" },
    ],
    paths: [],
    settled: [],
  }
  engine.setState("s1", "contract", workingSnap)

  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(pushed.length, 1)
  pushed.length = 0

  // The compaction: the summary of the IDE drops the requests that were in flight, so the card
  // speaks them again.
  await engine.evaluate("s1", "compaction", {}, sink)
  assert.equal(pushed.length, 1)
  assert.match(pushed[0], /Diagnose WSL DNS stalls → expected: root cause reported/)
})

test("accountability-card surfaces higherGoal, ambiguity, and non-neutral mood/selfDisclosure while response-opening stays meaning-only", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", [
    createResponseOpeningInstruction(),
    ...createAccountabilityInstructions({ heartbeatInterval: 6 }),
  ])

  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (t) => void pushed.push(t) }

  engine.setState("s2", "contract", {
    phase: "working",
    isChatOnly: false,
    message: {
      selfDisclosure: "Simon wants the gate dependable before shipping.",
      mood: [{ target: "gate", sentiment: "frustrated" }],
    },
    requests: [],
    activeRequests: [
      {
        meaning: "Fix flaky pre-commit gate",
        expectedResult: "gate passes deterministically",
        higherGoal: "restore confidence in commit checks",
        ambiguity: { text: "keep retries or drop them", verdict: "unimportant" },
        phase: "working",
      },
    ],
    paths: [],
    settled: [],
  } satisfies ContractOpeningSnapshot)

  engine.noteUserPrompt("s2")
  await engine.evaluate("s2", "prompt", {}, sink)
  assert.equal(pushed.length, 1)
  assert.match(pushed[0]!, /goal: restore confidence in commit checks/)
  assert.match(pushed[0]!, /ambiguity \(unimportant\): keep retries or drop them/)
  assert.match(pushed[0]!, /User mood: gate: frustrated/)
  assert.match(pushed[0]!, /User context: Simon wants the gate dependable before shipping\./)

  // Response opening stays clean and meaning-only when validated.
  pushed.length = 0
  engine.setState("s2", "contract", {
    phase: "validated",
    isChatOnly: false,
    message: {
      selfDisclosure: "Simon wants the gate dependable before shipping.",
      mood: [{ target: "gate", sentiment: "frustrated" }],
    },
    requests: [
      {
        meaning: "Fix flaky pre-commit gate",
        outcome: "completed",
        thread: [],
        higherGoal: "restore confidence in commit checks",
        ambiguity: { text: "keep retries or drop them", verdict: "unimportant" },
      },
    ],
    activeRequests: [],
    paths: [],
    settled: [],
  } satisfies ContractOpeningSnapshot)
  engine.noteUserPrompt("s2")
  await engine.evaluate("s2", "prompt", {}, sink)
  assert.equal(pushed.length, 1)
  assert.match(pushed[0]!, /\*\*Requests in this message\*\*/)
  assert.doesNotMatch(pushed[0]!, /User mood:/)
  assert.doesNotMatch(pushed[0]!, /User context:/)
  assert.doesNotMatch(pushed[0]!, /restore confidence in commit checks/)
})
