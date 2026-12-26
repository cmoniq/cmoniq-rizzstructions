import test from "node:test"
import assert from "node:assert/strict"
import {
  PromptFormValidationError,
  RizzstructionsEngine,
  createResponseOpeningInstruction,
  resolvePromptForms,
  selectPromptForm,
  validatePromptForms,
  type DeliverySink,
  type ContractOpeningSnapshot,
} from "../src/index.js"
/**
 * Proves TST-RIZ-001, TST-RIZ-020 — the system requirements whose proof this suite carries.
 */

/** Collects what the engine writes into the transcript of a session. */
function transcriptSink(): { sink: DeliverySink; texts: string[] } {
  const texts: string[] = []
  return { sink: { pushTranscript: (text) => void texts.push(text) }, texts }
}

test("a prompt speaks its full form once, and time alone brings no form of it again", async () => {
  const engine = new RizzstructionsEngine()
  const { sink, texts } = transcriptSink()

  engine.register({
    id: "reminder",
    owner: "test",
    label: "reminder",
    on: "prompt",
    priority: "normal",
    forms: {
      full: "FULL REMINDER BODY LONGER THAN ONE STEP",
      brief: "BRIEF",
      nudge: "NUDGE",
    },
  })

  // The first step activates the prompt: it speaks its full form.
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(texts, ["FULL REMINDER BODY LONGER THAN ONE STEP"])

  // The context holds the text now: neither a step nor a new message brings any form of it.
  texts.length = 0
  for (let step = 0; step < 40; step += 1) {
    engine.noteUserPrompt("s1")
    await engine.evaluate("s1", "prompt", {}, sink)
  }
  assert.deepEqual(texts, [])
})

test("a triggered prompt stays quiet until its trigger matches and speaks its full form then", async () => {
  const engine = new RizzstructionsEngine()
  const { sink, texts } = transcriptSink()

  engine.register({
    id: "cleanup",
    owner: "test",
    label: "cleanup",
    on: "prompt",
    priority: "high",
    trigger: {
      when: { promptMatches: "scratch" },
      followUpAction: "Remove the scratch files you created.",
    },
    forms: { full: "CLEAN UP NOW", brief: "Clean up scratch files.", nudge: "Clean up scratch." },
  })

  // Without the trigger the prompt says nothing at all.
  await engine.evaluate("s1", "prompt", { text: "hello" }, sink)
  assert.deepEqual(texts, [])

  // The trigger matches: the prompt speaks its full form.
  await engine.evaluate("s1", "prompt", { text: "clean up the scratch" }, sink)
  assert.deepEqual(texts, ["CLEAN UP NOW"])
})

test("an until window closes the prompt for good and the closing is announced in the transcript", async () => {
  const engine = new RizzstructionsEngine()
  const { sink, texts } = transcriptSink()

  engine.register({
    id: "turn-scoped",
    owner: "test",
    label: "turn scoped",
    on: "prompt",
    priority: "high",
    until: "turn-end",
    forms: { full: "ONLY THIS TURN", brief: "Only this turn.", nudge: "This turn." },
  })

  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(texts, ["ONLY THIS TURN"])

  // The next turn closes the window: the prompt leaves and the transcript says so.
  texts.length = 0
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(texts.length, 1)
  assert.match(texts[0], /\[terraform\]/)
  assert.match(texts[0], /turn scoped/)
  assert.equal(
    engine.getTrace("s1").some((t) => t.ruleId === "turn-scoped" && t.action === "withdrawn"),
    true,
  )

  // A prompt whose window is over does not come back.
  texts.length = 0
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(texts, [])
})

test("the closing of one prompt can open another one in the same moment", async () => {
  const engine = new RizzstructionsEngine()
  const { sink, texts } = transcriptSink()

  engine.register({
    id: "old",
    owner: "test",
    label: "old",
    on: "prompt",
    priority: "high",
    until: { promptMatches: "ready" },
    forms: { full: "OLD WINDOW", brief: "Old window.", nudge: "Old." },
  })
  engine.register({
    id: "new",
    owner: "test",
    label: "new",
    on: "prompt",
    priority: "high",
    trigger: { when: { promptMatches: "ready" }, followUpAction: "Take the new way." },
    forms: { full: "NEW WINDOW", brief: "New window.", nudge: "New." },
  })

  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", { text: "start" }, sink)
  assert.deepEqual(texts, ["OLD WINDOW"])

  // The same event closes the first window and opens the second one.
  texts.length = 0
  await engine.evaluate("s1", "prompt", { text: "ready" }, sink)
  assert.equal(texts.length, 2)
  assert.match(texts[0], /\[terraform\]/)
  assert.equal(texts[1], "NEW WINDOW")
})

test("a prompt with an environment filter stays out of a session on another machine environment", async () => {
  const engine = new RizzstructionsEngine({ env: ["linux"] })
  const { sink, texts } = transcriptSink()

  engine.register({
    id: "wsl-only",
    owner: "test",
    label: "wsl only",
    on: "prompt",
    priority: "high",
    env: ["wsl"],
    forms: { full: "WSL ONLY", brief: "WSL only.", nudge: "WSL." },
  })

  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(texts, [])
  assert.equal(
    engine.getTrace("s1").some((t) => t.reason === "env-mismatch"),
    true,
  )

  // On the machine the prompt belongs to, it speaks.
  engine.setMachineEnv(["wsl"])
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(texts, ["WSL ONLY"])
})

test("priority ordering and the replacement of the rules of an owner", async () => {
  // The service compiles the rules of every owner and hands them to an engine: the rules of
  // an owner are replaced as a whole, so that a rule that is gone does not speak any more.
  const engine = new RizzstructionsEngine()

  engine.replaceOwnerRules("plugin-x", [
    { id: "high", owner: "plugin-x", label: "high", on: "prompt", priority: "critical", forms: { full: "SECOND", brief: "Second.", nudge: "2nd" } },
    { id: "low", owner: "plugin-x", label: "low", on: "prompt", priority: "low", forms: { full: "FIRST", brief: "First.", nudge: "1st" } },
  ])

  const { sink, texts } = transcriptSink()
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(texts, ["SECOND", "FIRST"])

  // The rules of the owner are replaced as a whole: the stale ones do not speak any more.
  engine.replaceOwnerRules("plugin-x", [
    { id: "only", owner: "plugin-x", label: "only", on: "prompt", forms: { full: "NEW", brief: "New.", nudge: "New" } },
  ])
  texts.length = 0
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(texts, ["NEW"])
})

test("response-opening conditional instruction is silent during working, fires on validated/question with meanings only (no IDs)", async () => {
  const engine = new RizzstructionsEngine()
  engine.register(createResponseOpeningInstruction())

  const { sink, texts } = transcriptSink()

  // Working phase -> ZERO injection
  const workingSnap: ContractOpeningSnapshot = {
    phase: "working",
    isChatOnly: false,
    requests: [{ meaning: "Pin static WSL resolver", outcome: "in progress", thread: [] }],
    settled: [],
  }
  engine.setState("s1", "contract", workingSnap)
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(texts.length, 0)

  // Validated + question + settled -> fires right before reply with meaning-only opening & clarifying question enforcement
  const readySnap: ContractOpeningSnapshot = {
    phase: "validated",
    isChatOnly: false,
    requests: [
      {
        meaning: "Pin static WSL resolver",
        outcome: "completed",
        thread: ["Diagnose WSL DNS stalls", "Pin static WSL resolver"],
        evidence: "wsl_dns_check.sh 3/3 passed",
      },
      {
        meaning: "Run flaky integration suite",
        outcome: "judgement needed",
        thread: [],
        evidence: "2/3 passed, timeout on db fixture",
      },
      {
        meaning: "Add retry cap to sync script",
        outcome: "needs clarification",
        thread: [],
        questions: ["Should sync fail fast or warn after retries exhaust?"],
      },
    ],
    settled: [
      { meaning: "Diagnose WSL DNS stalls", kind: "superseded", commitUnlocked: false },
      { meaning: "Clean up legacy hooks", kind: "accepted", commitUnlocked: true },
    ],
  }
  engine.setState("s1", "contract", readySnap)
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(texts.length, 1)

  const text = texts[0]
  assert.match(text, /\*\*Requests in this message\*\*/)
  assert.match(text, /- \*\*Pin static WSL resolver\*\* · `completed` \*\(continues: Diagnose WSL DNS stalls → Pin static WSL resolver\)\*/)
  assert.match(text, /- \*\*Run flaky integration suite\*\* · `judgement needed`/)
  assert.match(text, /- \*\*Add retry cap to sync script\*\* · `needs clarification`/)
  assert.match(text, /\*Settled from earlier:\* \*\*Diagnose WSL DNS stalls\*\* \(superseded\) · \*\*Clean up legacy hooks\*\* \(accepted, commit unlocked\)/)
  assert.match(text, /MUST ask the clarifying question\(s\)/)
  assert.match(text, /Should sync fail fast or warn after retries exhaust\?/)
  assert.match(text, /ask for the user's judgement/)
  assert.match(text, /concise `tl;dr`/)
  assert.match(text, /1A, 2B/)
  assert.match(text, /ACTION REQUIRED — do not close yet/)
  // The conditional instruction carries the scope of the reply: the work of other sessions that does not bear
  // on the work of this session stays out of it.
  assert.match(text, /only when that work is directly related to, and important for, the work of the session at hand/)

  // Clean completed turn (no judgement, no clarification, no uncommitted paths) -> offers Layer 2 escalation
  const cleanSnap: ContractOpeningSnapshot = {
    phase: "validated",
    isChatOnly: false,
    requests: [{ meaning: "Verify config", outcome: "completed", thread: [], evidence: "passed" }],
    settled: [],
  }
  engine.setState("s1", "contract", cleanSnap)
  texts.length = 0
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(texts.length, 1)
  assert.match(texts[0], /CLEAN — safe to close session/)
  assert.match(texts[0], /escalate to `ACTION REQUIRED/)

  // After response sent (phase -> reported) -> silent again
  engine.setState("s1", "contract", { ...readySnap, phase: "reported" })
  texts.length = 0
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(texts.length, 0)
})

test("SRQ-RIZ-044: missing forms or unknown form requests fail loudly with no silent fallback", async () => {
  // Missing full, brief, or nudge reports exact missing forms loudly.
  assert.deepEqual(validatePromptForms({ full: "a", brief: "b", nudge: "c" }), [])
  assert.deepEqual(validatePromptForms({ brief: "b", nudge: "c" }), ["full"])
  assert.deepEqual(validatePromptForms({ full: "a", nudge: "c" }), ["brief"])
  assert.deepEqual(validatePromptForms({ full: "a", brief: "b" }), ["nudge"])
  assert.deepEqual(validatePromptForms({ full: "a", brief: "   ", nudge: "" }), ["brief", "nudge"])

  assert.throws(
    () => resolvePromptForms({ full: "only full" }, "test-prompt"),
    (err: unknown) => err instanceof PromptFormValidationError && /test-prompt/.test(err.message) && /brief, nudge/.test(err.message),
  )

  // Requesting an unknown form throws loudly instead of returning undefined or falling back.
  assert.throws(
    () => selectPromptForm({ full: "F", brief: "B", nudge: "N" }, "summary", "test-prompt"),
    (err: unknown) => err instanceof PromptFormValidationError && /Unknown prompt form "summary"/.test(err.message),
  )

  // Registering a static prompt without all three forms throws loudly at registration time.
  const engine = new RizzstructionsEngine()
  assert.throws(
    () => engine.register({ id: "incomplete-static", owner: "test", label: "incomplete", on: "prompt", forms: { full: "only full" } as any }),
    PromptFormValidationError,
  )

  // A dynamic render() returning incomplete forms is refused on evaluation too: the trace names the
  // prompt and the form it lacks, nothing of it is delivered, and the other prompts still speak.
  engine.register({
    id: "incomplete-dynamic",
    owner: "test",
    label: "incomplete dynamic",
    on: "prompt",
    render: () => ({ forms: { full: "only full", brief: "only brief" } as any }),
  })
  engine.register({ id: "complete", owner: "test", label: "complete", on: "prompt", forms: { full: "F", brief: "B", nudge: "N" } })
  const { sink, texts } = transcriptSink()
  const delivered = await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(delivered.map(({ ruleId }) => ruleId), ["complete"])
  assert.deepEqual(texts, ["F"])
  const refusal = engine.getTrace("s1").find(({ ruleId }) => ruleId === "incomplete-dynamic")
  assert.equal(refusal?.action, "error")
  assert.match(refusal?.reason ?? "", /"incomplete-dynamic" is missing required form\(s\): nudge/)
})
