import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  RizzstructionsEngine,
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


test("Accountability Loop: multi-request card and post-edit mirror (once per new file)", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", [
    createResponseOpeningInstruction(),
    ...createAccountabilityInstructions(),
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

  // 1. Live Contract Card lists BOTH active requests
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(pushed.length, 1)
  assert.match(pushed[0], /Diagnose WSL DNS stalls → expected: root cause reported/)
  assert.match(pushed[0], /Check WireGuard keepalive → expected: config verified/)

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
  assert.match(pushed[0], /Diagnose WSL DNS stalls.*Check WireGuard keepalive/, "the short form names every request")
  assert.doesNotMatch(pushed[0], /root cause reported/, "the context holds the full card")

  // 3. Time alone brings nothing: no checkpoint, however many tool calls pass
  pushed.length = 0
  for (let call = 1; call <= 40; call++) {
    await engine.evaluate("s1", "tool.after", { tool: "read", input: { filePath: `src/f${call}.ts` } }, sink)
  }
  assert.deepEqual(pushed, [])

  // 4. Validated phase -> the card stops, response-opening fires WITH modified files mirror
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

test("observeOnly tool.after (canSay: false) queues the post-edit mirror until the next prompt", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", [
    createResponseOpeningInstruction(),
    ...createAccountabilityInstructions(),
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

  // Three observeOnly tool calls emit nothing during tool.after while tracking new paths.
  engine.setState("s-obs", "contract", { ...workingSnap, paths: ["src/queued.ts"] })
  await engine.evaluate("s-obs", "tool.after", { tool: "edit", input: { filePath: "src/queued.ts" } }, sink, { observeOnly: true })
  await engine.evaluate("s-obs", "tool.after", { tool: "read", input: { filePath: "src/a.ts" } }, sink, { observeOnly: true })
  await engine.evaluate("s-obs", "tool.after", { tool: "shell", input: { command: "git status" } }, sink, { observeOnly: true })
  assert.equal(pushed.length, 0)

  // Next speakable prompt flushes the active card and the post-edit mirror together.
  engine.noteUserPrompt("s-obs")
  await engine.evaluate("s-obs", "prompt", {}, sink)
  const combined = pushed.join("\n")
  assert.match(combined, /Verify observer queueing/)
  assert.match(combined, /Accountability check — newly modified file\(s\): src\/queued\.ts/)
})

test("post-edit-mirror bounds a long list of files so that a message always holds it", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", [
    createResponseOpeningInstruction(),
    ...createAccountabilityInstructions(),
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

  // One list of all these paths would take 20 kB, and the text could not come in full: the rest comes later.
  const fill = (event: string, prompts: ServiceDelivery[]) =>
    fillMessage(event, { prompts, withdrawals: [], reports: [] }, { waited: [], includeContextMarks: true })
  assert.deepEqual(fill("tool.after", [mirror]).prompts.map(({ id, form }) => [id, form]), [["post-edit-mirror", "full"]])
  for (let step = 0; step < 5; step++) await engine.evaluate("s-many", "tool.after", { tool: "read", input: {} }, sink)
  const checks = delivered.filter((d) => d.id === "post-edit-mirror")
  for (const check of checks) {
    assert.deepEqual(fill("tool.after", [check]).prompts.map(({ form }) => form), ["full"])
  }
  const named = checks.flatMap(({ text }) => text.match(/module-\d+\.ts/g) ?? [])
  assert.deepEqual(named.sort(), manyPaths.map((path) => path.split("/").at(-1)!).sort(), "every file, each one once")
  assert.deepEqual(fill("prompt", [card, mirror]).waitingPrompts, [])
})

test("the card of a session with many long requests names every one of them in one message", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", createAccountabilityInstructions())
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
    ...createAccountabilityInstructions(),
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
    ...createAccountabilityInstructions(),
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

/** A session with two active requests, and what the instructions say in it. */
function startSession() {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", createAccountabilityInstructions())
  const contract: ContractOpeningSnapshot = {
    phase: "working",
    isChatOnly: false,
    requests: [],
    activeRequests: [
      { meaning: "Repair the invoice", expectedResult: "the total is right", phase: "working" },
      { meaning: "Translate the page", expectedResult: "the page is in French", phase: "working" },
    ],
    paths: [],
    settled: [],
  }
  const publish = (change: Partial<ContractOpeningSnapshot>) => engine.setState("s1", "contract", { ...contract, ...change })
  const say = async (event: "prompt" | "tool.after") => {
    if (event === "prompt") engine.noteUserPrompt("s1")
    return (await engine.evaluate("s1", event, {}, { pushTranscript: () => {} })).map(({ ruleId, form, text, brief }) => ({
      ruleId,
      form,
      text,
      brief,
    }))
  }
  return { publish, say }
}

test("every message of the developer shows the active requests, whatever state it is in", async () => {
  const { publish, say } = startSession()
  for (const phase of ["reading", "working", "unvalidated", "validated", "reported", "blocked", "question", "accepted"]) {
    publish({ phase })
    const [card] = await say("prompt")
    assert.equal(card?.ruleId, "accountability-card", phase)
    assert.match(card.text, /Repair the invoice[^]*Translate the page/, phase)
  }
  publish({ phase: "reading", activeRequests: [] })
  assert.deepEqual(await say("prompt"), [], "no request is active")
})

test("the check after an edit names only files of a repository, each one once", async () => {
  const folder = mkdtempSync(join(tmpdir(), "rizz-mirror-"))
  try {
    mkdirSync(join(folder, "other/.git"), { recursive: true })
    // A linked worktree holds a file with this name, not a folder.
    mkdirSync(join(folder, "linked"), { recursive: true })
    writeFileSync(join(folder, "linked/.git"), "gitdir: elsewhere")
    const { publish, say } = startSession()
    const named = async (paths: string[]) => {
      publish({ paths })
      return (await say("tool.after")).map(({ text }) => text)
    }

    const notes = join(folder, "notes.txt")
    assert.deepEqual(await named([notes]), [], "no repository holds a scratch file")

    const [first, ...rest] = await named([notes, "src/invoice.ts"])
    assert.deepEqual(rest, [])
    assert.match(first ?? "", /newly modified file\(s\): src\/invoice\.ts\. Does an active request need this change\?/)
    assert.doesNotMatch(first ?? "", /Repair the invoice/, "the card shows the requests")
    assert.deepEqual(await named([notes, "src/invoice.ts"]), [], "the file was named before")

    const elsewhere = [join(folder, "other/src/a.ts"), join(folder, "linked/b.ts")]
    const [second] = await named([notes, "src/invoice.ts", ...elsewhere])
    assert.match(second ?? "", /other\/src\/a\.ts.*linked\/b\.ts/)
    assert.doesNotMatch(second ?? "", /invoice|notes/)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test("a file that changes while no request is active is not named, now or later; a chat that changes one is asked", async () => {
  const { publish, say } = startSession()
  publish({ phase: "accepted", activeRequests: [], paths: ["src/a.ts"] })
  assert.deepEqual(await say("tool.after"), [])
  publish({ paths: ["src/a.ts"] })
  assert.deepEqual(await say("tool.after"), [])

  publish({ activeRequests: [], isChatOnly: true, paths: ["src/a.ts", "src/b.ts"] })
  assert.match((await say("tool.after"))[0]?.text ?? "", /src\/b\.ts/)
})

test("the list marks the current request in every form, and nothing when none is current", async () => {
  const { publish, say } = startSession()
  const requests = [
    { meaning: "Repair the invoice", phase: "working" },
    { meaning: "Translate the page", phase: "working", current: true as const },
  ]
  publish({ activeRequests: requests })
  const first = (await say("prompt"))[0]
  assert.equal(first?.form, "full")
  const full = first?.text ?? ""
  const brief = first?.brief ?? ""
  assert.match(full, /- \[working\] Repair the invoice/)
  assert.match(full, /- \[working\] \*\*← current\*\* Translate the page/)
  assert.match(brief, /- \[working\] Repair the invoice \| - \[working\] \*\*← current\*\* Translate the page/)

  const second = (await say("prompt"))[0]
  assert.equal(second?.form, "nudge")
  const nudge = second?.text ?? ""
  assert.ok(nudge.length < full.length, nudge)
  assert.match(nudge, /: Repair the invoice \| ← current Translate the page/)

  publish({ activeRequests: requests.map(({ meaning, phase }) => ({ meaning, phase })) })
  const noneCurrent = (await say("prompt"))[0]
  assert.equal(noneCurrent?.form, "full")
  assert.doesNotMatch(noneCurrent?.text ?? "", /current/)
  assert.doesNotMatch(noneCurrent?.brief ?? "", /current/)
  const noneCurrentNudge = (await say("prompt"))[0]
  assert.equal(noneCurrentNudge?.form, "nudge")
  assert.doesNotMatch(noneCurrentNudge?.text ?? "", /current/)
})

test("the check after an edit names every new file, also when one step changes more than a few", async () => {
  const { publish, say } = startSession()
  for (const count of [6, 7, 20]) {
    const paths = Array.from({ length: count }, (_, index) => `src/step-${count}/file-${index}.ts`)
    publish({ paths })
    const text = (await say("tool.after"))[0]?.text ?? ""
    for (const path of paths) assert.ok(text.includes(path), `${path} is missing in: ${text}`)
    assert.doesNotMatch(text, /more\)/)
  }
})
