import test from "node:test"
import assert from "node:assert/strict"
import {
  RizzstructionsEngine,
  compileServiceRules,
  createAccountabilityInstructions,
  createResponseOpeningInstruction,
  type ContractOpeningSnapshot,
  type DeliverySink,
  type ServiceDelivery,
} from "../src/index.js"
import { fillMessage } from "../src/tools/fill-message.js"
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

  // 2. Agent edits a file -> Post-Edit Sanity Mirror fires ONCE immediately on tool.after
  engine.setState("s1", "contract", { ...workingSnap, paths: ["src/dns.ts"] })
  pushed.length = 0
  await engine.evaluate("s1", "tool.after", { tool: "edit", input: { filePath: "src/dns.ts" } }, sink)
  assert.equal(pushed.length, 1) // post-edit mirror mid-turn
  assert.match(pushed[0], /Accountability check — newly modified file\(s\): src\/dns\.ts/)

  // Next tool call / prompt with no new edits -> mirror does NOT repeat
  pushed.length = 0
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(pushed.length, 1) // card only

  // 3. After 2 more tool calls (total 3 = heartbeatInterval) -> Drift Heartbeat fires immediately on tool.after
  pushed.length = 0
  await engine.evaluate("s1", "tool.after", { tool: "read", input: { filePath: "a.ts" } }, sink)
  assert.equal(pushed.length, 0)
  await engine.evaluate("s1", "tool.after", { tool: "shell", input: { command: "git status" } }, sink)
  assert.equal(pushed.length, 1) // drift heartbeat mid-turn
  assert.match(pushed[0], /Accountability checkpoint \(3 tool calls\)/)
  assert.match(pushed[0], /shell\(git status\)/)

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

test("observeOnly tool.after (canSay: false) queues post-edit mirror and drift heartbeat until the next prompt", async () => {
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
    activeRequests: [{ meaning: "Verify observer queueing", expectedResult: "flushes on prompt", phase: "working" }],
    paths: [],
    settled: [],
  }
  engine.setState("s-obs", "contract", workingSnap)
  engine.noteUserPrompt("s-obs")
  await engine.evaluate("s-obs", "prompt", {}, sink)
  pushed.length = 0

  // Three observeOnly tool calls emit nothing during tool.after while tracking new paths and tool count.
  engine.setState("s-obs", "contract", { ...workingSnap, paths: ["src/queued.ts"] })
  await engine.evaluate("s-obs", "tool.after", { tool: "edit", input: { filePath: "src/queued.ts" } }, sink, { observeOnly: true })
  await engine.evaluate("s-obs", "tool.after", { tool: "read", input: { filePath: "src/a.ts" } }, sink, { observeOnly: true })
  await engine.evaluate("s-obs", "tool.after", { tool: "shell", input: { command: "git status" } }, sink, { observeOnly: true })
  assert.equal(pushed.length, 0)

  // Next speakable prompt flushes active card, post-edit mirror, and drift heartbeat together.
  engine.noteUserPrompt("s-obs")
  await engine.evaluate("s-obs", "prompt", {}, sink)
  const combined = pushed.join("\n")
  assert.match(combined, /Verify observer queueing/)
  assert.match(combined, /Accountability check — newly modified file\(s\): src\/queued\.ts/)
  assert.match(combined, /Accountability checkpoint \(3 tool calls\)/)
})

test("post-edit-mirror and accountability-card bound long modified-file lists so that a message always holds them", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", [
    createResponseOpeningInstruction(),
    ...createAccountabilityInstructions({ heartbeatInterval: 6 }),
  ])

  const delivered: ServiceDelivery[] = []
  engine.onDeliver((item) => {
    delivered.push({
      id: item.ruleId,
      owner: item.owner,
      label: item.label,
      form: item.form,
      text: item.text,
      brief: item.brief,
      priority: "high",
    })
  })
  const sink: DeliverySink = { pushTranscript: () => {} }
  const manyPaths = Array.from(
    { length: 200 },
    (_, i) => `.worktrees/de59e91b-dbba-49d6-b0b9-db3500fb79cf/08_devOps_projects/rizzstructions/src/module-${i}.ts`,
  )
  engine.setState("s-many", "contract", {
    phase: "working",
    isChatOnly: false,
    requests: [],
    activeRequests: [{ meaning: "Refactor delivery scheduler", expectedResult: "all tests pass", phase: "working" }],
    paths: manyPaths,
    settled: [],
  } satisfies ContractOpeningSnapshot)

  engine.noteUserPrompt("s-many")
  await engine.evaluate("s-many", "tool.after", { tool: "edit", input: { filePath: manyPaths[0] } }, sink)
  await engine.evaluate("s-many", "prompt", {}, sink)

  const mirror = delivered.find((d) => d.id === "post-edit-mirror")
  const card = delivered.find((d) => d.id === "accountability-card")
  assert.ok(mirror, "post-edit-mirror delivered")
  assert.ok(card, "accountability-card delivered")

  // An unbounded list of these paths would take 20 kB: neither text could come in full.
  const fill = (event: string, prompts: ServiceDelivery[]) =>
    fillMessage(event, { prompts, withdrawals: [], reports: [] }, { waited: [], includeContextMarks: true })
  assert.deepEqual(fill("tool.after", [mirror]).prompts.map(({ id, form }) => [id, form]), [["post-edit-mirror", "full"]])
  assert.match(mirror.text, /\+194 more/)
  assert.deepEqual(fill("prompt", [card, mirror]).waitingPrompts, [])
  assert.match(card.text, /\+194 more/)
})

test("the card of a session with many long requests names every one of them in one message", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", createAccountabilityInstructions({ heartbeatInterval: 6 }))
  const names = Array.from({ length: 14 }, (_, index) => `Request number ${index + 1}`)
  engine.setState("s-long", "contract", {
    phase: "working",
    isChatOnly: false,
    requests: [],
    activeRequests: names.map((name) => ({ meaning: `${name}: ${"a long description ".repeat(30)}`, expectedResult: "it works ".repeat(40), phase: "working" })),
    paths: [],
    settled: [],
  } satisfies ContractOpeningSnapshot)

  const [card] = await engine.evaluate("s-long", "prompt", {}, { pushTranscript: () => {} })
  assert.equal(card.ruleId, "accountability-card")
  const prompt: ServiceDelivery = { id: card.ruleId, owner: card.owner, label: card.label, form: card.form, text: card.text, brief: card.brief, priority: "high" }
  const message = fillMessage("prompt", { prompts: [prompt], withdrawals: [], reports: [] }, { waited: [], includeContextMarks: true })
  assert.deepEqual([message.prompts.length, message.waitingPrompts, message.reports], [1, [], []])
  for (const name of names) assert.ok(message.text.includes(`${name}:`), `${name} is missing`)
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

test("drift-heartbeat defaults to 12 tool calls (silent at 6 and 11, fires at 12)", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", [
    createResponseOpeningInstruction(),
    ...createAccountabilityInstructions(),
  ])

  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (t) => void pushed.push(t) }
  engine.setState("s-default-hb", "contract", {
    phase: "working",
    isChatOnly: false,
    requests: [],
    activeRequests: [{ meaning: "Tune drift heartbeat cadence", expectedResult: "fires at 12 calls", phase: "working" }],
    paths: [],
    settled: [],
  } satisfies ContractOpeningSnapshot)

  for (let i = 1; i <= 11; i++) {
    await engine.evaluate("s-default-hb", "tool.after", { tool: "read", input: { filePath: `src/f${i}.ts` } }, sink)
  }
  assert.equal(pushed.length, 0, "default drift-heartbeat must stay silent before 12 tool calls")

  await engine.evaluate("s-default-hb", "tool.after", { tool: "read", input: { filePath: "src/f12.ts" } }, sink)
  assert.equal(pushed.length, 1, "default drift-heartbeat must fire on the 12th tool call")
  assert.match(pushed[0]!, /Accountability checkpoint \(12 tool calls\)/)
})

test("compileServiceRules passes targets.json attention.heartbeatInterval into drift-heartbeat", async () => {
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import("node:fs")
  const { tmpdir } = await import("node:os")
  const { join } = await import("node:path")
  const dir = mkdtempSync(join(tmpdir(), "rizz-hb-cfg-"))
  try {
    const toolsFile = join(dir, "cmoniq-tools.json")
    writeFileSync(toolsFile, JSON.stringify({ version: 1, tools: { rattorney: { enabled: true } } }), "utf8")
    mkdirSync(join(dir, "cfg"), { recursive: true })
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: dir, XDG_CONFIG_HOME: join(dir, ".config"), CMONIQ_TOOLS_FILE: toolsFile }
    const rules = await compileServiceRules({ attention: { heartbeatInterval: 4 } }, join(dir, "cfg"), [], env, "claude-code")
    const engine = new RizzstructionsEngine()
    engine.replaceOwnerRules("request-contract", rules.byOwner.get("request-contract") ?? [])

    const pushed: string[] = []
    const sink: DeliverySink = { pushTranscript: (t) => void pushed.push(t) }
    engine.setState("s-cfg-hb", "contract", {
      phase: "working",
      isChatOnly: false,
      requests: [],
      activeRequests: [{ meaning: "Configured heartbeat", expectedResult: "fires at 4 calls", phase: "working" }],
      paths: [],
      settled: [],
    } satisfies ContractOpeningSnapshot)

    for (let i = 1; i <= 3; i++) {
      await engine.evaluate("s-cfg-hb", "tool.after", { tool: "read", input: { filePath: `src/a${i}.ts` } }, sink)
    }
    assert.equal(pushed.length, 0, "configured heartbeatInterval=4 must stay silent before 4 calls")
    await engine.evaluate("s-cfg-hb", "tool.after", { tool: "read", input: { filePath: "src/a4.ts" } }, sink)
    assert.equal(pushed.length, 1, "configured heartbeatInterval=4 must fire on call 4")
    assert.match(pushed[0]!, /Accountability checkpoint \(4 tool calls\)/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("post-edit-mirror emits full check on first new file in a turn, compact brief on subsequent files, and full again next turn", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", [
    createResponseOpeningInstruction(),
    ...createAccountabilityInstructions({ heartbeatInterval: 20 }),
  ])

  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (t) => void pushed.push(t) }
  const baseSnap: ContractOpeningSnapshot = {
    phase: "working",
    isChatOnly: false,
    requests: [],
    activeRequests: [
      {
        meaning: "Implement ref cleanup callback support across core diff and unmount",
        expectedResult: "All 26 F2P and P2P Karma tests pass with clean mangle.json mapping",
        higherGoal: "Match React 19 ref cleanup semantics without inflating Preact bundle size",
        phase: "working",
      },
    ],
    paths: [],
    settled: [],
  }

  engine.setState("s-mirror-tier", "contract", baseSnap)
  engine.noteUserPrompt("s-mirror-tier")
  await engine.evaluate("s-mirror-tier", "prompt", {}, sink)
  pushed.length = 0

  // 1st newly modified file in turn 1 -> full accountability check
  engine.setState("s-mirror-tier", "contract", { ...baseSnap, paths: ["src/diff/index.js"] })
  await engine.evaluate("s-mirror-tier", "tool.after", { tool: "edit", input: { filePath: "src/diff/index.js" } }, sink)
  assert.equal(pushed.length, 1)
  const firstMirror = pushed[0]!
  assert.match(firstMirror, /Accountability check — newly modified file\(s\): src\/diff\/index\.js/)
  assert.match(firstMirror, /Compare directly against:/)

  // 2nd newly modified file in the SAME turn -> compact brief check (does not repeat full request wall)
  pushed.length = 0
  engine.setState("s-mirror-tier", "contract", { ...baseSnap, paths: ["src/diff/index.js", "src/diff/children.js"] })
  await engine.evaluate("s-mirror-tier", "tool.after", { tool: "edit", input: { filePath: "src/diff/children.js" } }, sink)
  assert.equal(pushed.length, 1)
  const secondMirror = pushed[0]!
  assert.match(secondMirror, /src\/diff\/children\.js/)
  assert.doesNotMatch(secondMirror, /Compare directly against:/)
  assert.doesNotMatch(secondMirror, /Match React 19 ref cleanup semantics/)
  assert.ok(secondMirror.length < firstMirror.length / 2, `expected compact follow-up mirror, got ${secondMirror.length} vs ${firstMirror.length}`)

  // 1st newly modified file in turn 2 -> full accountability check returns
  pushed.length = 0
  engine.noteUserPrompt("s-mirror-tier")
  await engine.evaluate("s-mirror-tier", "prompt", {}, sink)
  pushed.length = 0
  engine.setState("s-mirror-tier", "contract", {
    ...baseSnap,
    paths: ["src/diff/index.js", "src/diff/children.js", "mangle.json"],
  })
  await engine.evaluate("s-mirror-tier", "tool.after", { tool: "edit", input: { filePath: "mangle.json" } }, sink)
  assert.equal(pushed.length, 1)
  assert.match(pushed[0]!, /Accountability check — newly modified file\(s\): mangle\.json/)
  assert.match(pushed[0]!, /Compare directly against:/)
})
