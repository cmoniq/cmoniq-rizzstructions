import test from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import {
  createAntigravityAdapter,
  createClaudeCodeAdapter,
  createCodexAdapter,
  createOpenCodeAdapter,
  runHook,
} from "@cmoniq/cmoniq-ide-adapter"
import {
  createSpiedRizzTool,
  parseAdditionalContext,
  parseAntigravityText,
  publishWorkingContract,
  startCrossIdeFixture,
} from "./fixtures/cross-ide-delivery.js"

/**
 * Cross-IDE end-to-end delivery suite driving all four real ide-adapter adapters
 * (Claude Code, OpenCode V2, Codex, Antigravity) against a live rizzstructions service.
 *
 * Proves append-only pacing (SRQ-RIZ-047), mid-turn accountability (SRQ-RIZ-005),
 * capability-driven observeOnly + deferred compaction recovery (SRQ-RIZ-037, SRQ-RIZ-067, SRQ-AIA-003).
 */

test("Claude Code 30-step single-prompt session brings skills/reminders once and fires accountability + domain rules mid-turn (WF-RIZ-05)", async () => {
  const fx = await startCrossIdeFixture()
  const session = "cc-30"
  const { tool, uncarried } = createSpiedRizzTool(fx.configDir, fx.env)
  const adapter = createClaudeCodeAdapter()
  const run = async (payload: Record<string, unknown>) => {
    const res = await runHook({ adapter, tools: [tool], payload })
    return parseAdditionalContext(res.stdout)
  }

  try {
    await publishWorkingContract(fx, "claude-code", session, [])
    const step1 = await run({
      session_id: session,
      cwd: "/work/preact-app",
      hook_event_name: "UserPromptSubmit",
      prompt_id: "p1",
      prompt: "Fix preact vnode diff ordering bug",
    })
    assert.match(step1, /SKILL: preact-workflow \(full\)/)
    assert.match(step1, /BREATH & ALIGN/)
    assert.match(step1, /Fix preact diff ordering/)

    const skillForms: Array<{ step: number; form: string }> = [{ step: 1, form: "full" }]
    let sawPostEditMirror = false
    let sawCheckpoint = false
    let sawDomainRulesMidTurn = false
    let sawMidTurnReminder = false

    for (let step = 2; step <= 30; step++) {
      const isEditDiff = step === 2
      const isEditTest = step === 4
      const toolName = isEditDiff || isEditTest ? "Edit" : "Read"
      const filePath = isEditDiff
        ? "/work/preact-app/src/diff/index.js"
        : isEditTest
          ? "/work/preact-app/test/diff.test.js"
          : `/work/preact-app/src/diff/file-${step}.js`

      if (isEditDiff) await publishWorkingContract(fx, "claude-code", session, ["src/diff/index.js"])
      if (isEditTest) await publishWorkingContract(fx, "claude-code", session, ["src/diff/index.js", "test/diff.test.js"])

      // PreToolUse must never step or emit skills (zero double-stepping per tool call).
      const beforeText = await run({
        session_id: session,
        cwd: "/work/preact-app",
        hook_event_name: "PreToolUse",
        prompt_id: "p1",
        tool_name: toolName,
        tool_input: { file_path: filePath },
      })
      assert.doesNotMatch(beforeText, /SKILL: preact-workflow/, `PreToolUse at step ${step} must not emit skills`)

      const afterText = await run({
        session_id: session,
        cwd: "/work/preact-app",
        hook_event_name: "PostToolUse",
        prompt_id: "p1",
        tool_name: toolName,
        tool_input: { file_path: filePath },
        tool_response: {},
      })
      if (/Accountability check — newly modified file/.test(afterText)) sawPostEditMirror = true
      if (/checkpoint/i.test(afterText)) sawCheckpoint = true
      if (/# Testing Craft Rules/.test(afterText)) sawDomainRulesMidTurn = true
      if (/BREATH & ALIGN/.test(afterText)) sawMidTurnReminder = true

      const skillMatch = afterText.match(/SKILL: preact-workflow \((full|brief|nudge)\)/)
      if (skillMatch) skillForms.push({ step, form: skillMatch[1]! })
    }

    assert.equal(uncarried.length, 0, `unexpected uncarried actions: ${JSON.stringify(uncarried)}`)
    assert.equal(sawPostEditMirror, true, "post-edit-mirror must fire mid-turn on PostToolUse")
    assert.equal(sawCheckpoint, false, "no number of tool calls brings a checkpoint")
    assert.equal(sawDomainRulesMidTurn, true, "newly matched domain rules must deliver mid-turn on PostToolUse")
    // The context holds the reminder and the skill since the first message: no step brings them again.
    assert.equal(sawMidTurnReminder, false, "a reminder must not come again while the context holds it")
    assert.deepEqual(skillForms, [{ step: 1, form: "full" }])
  } finally {
    await fx.cleanup()
  }
})

test("OpenCode V2 stays silent about a skill in a long turn and brings it back in full on compaction.after", async () => {
  const fx = await startCrossIdeFixture()
  const session = "oc-25"
  const transcript: string[] = []
  const adapter = createOpenCodeAdapter(
    {
      session: {
        synthetic: async ({ text }: { sessionID: string; text: string }) => {
          transcript.push(text)
        },
      },
    },
    { cwd: "/work/preact-app" },
  )
  const { tool, uncarried } = createSpiedRizzTool(fx.configDir, fx.env)
  const run = async (payload: Record<string, unknown>) => {
    const before = transcript.length
    await runHook({ adapter, tools: [tool], payload })
    return transcript.slice(before).join("\n")
  }

  try {
    await publishWorkingContract(fx, "opencode", session, [])
    const first = await run({
      kind: "prompt",
      payload: { sessionID: session, messageID: "m1", prompt: { text: "Fix preact vnode diff ordering" } },
    })
    assert.match(first, /SKILL: preact-workflow \(full\)/)

    let sawSkillAgain = false
    let sawMirror = false
    for (let step = 2; step <= 22; step++) {
      const path = step === 2 ? "/work/preact-app/src/diff/index.js" : `/work/preact-app/src/diff/f-${step}.js`
      if (step === 2) await publishWorkingContract(fx, "opencode", session, ["src/diff/index.js"])
      const beforeTool = await run({
        kind: "tool.before",
        payload: { sessionID: session, messageID: "m1", tool: "edit", input: { path } },
      })
      assert.doesNotMatch(beforeTool, /SKILL: preact-workflow/)

      const afterTool = await run({
        kind: "tool.after",
        payload: { sessionID: session, messageID: "m1", tool: "edit", input: { path }, result: { output: "ok" } },
      })
      if (/Accountability check — newly modified file/.test(afterTool)) sawMirror = true
      if (/SKILL: preact-workflow/.test(afterTool)) sawSkillAgain = true
    }
    assert.equal(uncarried.length, 0)
    assert.equal(sawMirror, true, "OpenCode must deliver post-edit-mirror on tool.after")
    assert.equal(sawSkillAgain, false, "a skill must not come again while the context holds it")

    const afterCompact = await run({
      kind: "session.compaction.ended",
      payload: { sessionID: session },
    })
    assert.match(afterCompact, /SKILL: preact-workflow \(full\)/)
    assert.match(afterCompact, /Fix preact diff ordering/)
  } finally {
    await fx.cleanup()
  }
})

test("Codex defers PostCompact recovery (canSay: false) with zero uncarried drops and flushes on next speakable hook", async () => {
  const fx = await startCrossIdeFixture()
  const session = "codex-compact"
  const adapter = createCodexAdapter(fx.env)
  const { tool, uncarried } = createSpiedRizzTool(fx.configDir, fx.env)
  const run = async (payload: Record<string, unknown>) => {
    const res = await runHook({ adapter, tools: [tool], payload })
    return parseAdditionalContext(res.stdout)
  }

  try {
    await publishWorkingContract(fx, "codex", session, [])
    const promptText = await run({
      session_id: session,
      turn_id: "t1",
      cwd: "/work/preact-app",
      hook_event_name: "UserPromptSubmit",
      prompt: "Fix preact vnode diff ordering",
    })
    assert.match(promptText, /SKILL: preact-workflow \(full\)/)
    assert.doesNotMatch(promptText, /Informative note to all agents:/, "Codex omits squirrelevant context marks")

    await publishWorkingContract(fx, "codex", session, ["src/diff/index.js"])
    const editText = await run({
      session_id: session,
      turn_id: "t1",
      cwd: "/work/preact-app",
      hook_event_name: "PostToolUse",
      tool_name: "apply_patch",
      tool_input: { command: "*** Update File: /work/preact-app/src/diff/index.js\n@@\n-a\n+b" },
      tool_response: "patched",
    })
    assert.match(editText, /Accountability check — newly modified file/)

    // PostCompact has canSay: false in Codex -> observeOnly must emit nothing and queue recovery.
    const compactText = await run({
      session_id: session,
      hook_event_name: "PostCompact",
    })
    assert.equal(compactText, "")
    assert.equal(uncarried.length, 0, `Codex PostCompact must not emit uncarried actions: ${JSON.stringify(uncarried)}`)

    // The very next speakable hook (PreToolUse) brings back what the context lost: the skill + contract card.
    const flushedText = await run({
      session_id: session,
      turn_id: "t1",
      cwd: "/work/preact-app",
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "npm test" },
    })
    assert.match(flushedText, /SKILL: preact-workflow \(full\)/)
    assert.match(flushedText, /Fix preact diff ordering/)
  } finally {
    await fx.cleanup()
  }
})

test("Antigravity brings the texts of the tool hooks before the next call of the model, and none again at the next prompt", async () => {
  const fx = await startCrossIdeFixture()
  const session = "ag-tool-texts"
  const adapter = createAntigravityAdapter()
  const allUncarried: unknown[] = []
  const run = async (payload: Record<string, unknown>) => {
    // Hook-per-process IDE: fresh tool instance on every hook call.
    const { tool, uncarried } = createSpiedRizzTool(fx.configDir, fx.env)
    const res = await runHook({ adapter, tools: [tool], payload: { conversationId: session, ...payload } })
    allUncarried.push(...uncarried)
    return { stdout: res.stdout.trim(), text: parseAntigravityText(res.stdout) }
  }
  const edit = async (path: string) => {
    const toolCall = { name: "edit_file", args: { Path: path } }
    assert.equal((await run({ hookEventName: "PreToolUse", toolCall })).stdout, "", "a tool hook takes no text")
    assert.equal((await run({ hookEventName: "PostToolUse", toolCall, result: "ok" })).stdout, "", "a tool hook takes no text")
  }

  try {
    await publishWorkingContract(fx, "antigravity", session, [])
    const prompt = await run({ hookEventName: "PreInvocation", invocationNum: 0, lastUserInput: "Fix preact vnode diff ordering" })
    assert.match(prompt.text, /SKILL: preact-workflow \(full\)/)
    assert.doesNotMatch(prompt.text, /SKILL: tdd-skill/)

    await publishWorkingContract(fx, "antigravity", session, ["src/diff/index.js"])
    await edit("/work/preact-app/src/diff/index.js")
    const afterCode = await run({ hookEventName: "PreInvocation", invocationNum: 1 })
    assert.match(afterCode.text, /Accountability check — newly modified file\(s\): src\/diff\/index\.js/)

    await edit("/work/preact-app/test/diff.test.js")
    const afterTest = await run({ hookEventName: "PreInvocation", invocationNum: 2 })
    assert.match(afterTest.text, /SKILL: tdd-skill \(full\)/)
    assert.match(afterTest.text, /# Testing Craft Rules/)

    const nextPrompt = await run({ hookEventName: "PreInvocation", invocationNum: 0, lastUserInput: "Continue with the remaining verification" })
    assert.doesNotMatch(nextPrompt.text, /SKILL: tdd-skill \(full\)|# Testing Craft Rules/)
    assert.equal(allUncarried.length, 0)
  } finally {
    await fx.cleanup()
  }
})

test("a long Claude Code turn brings every text once and none of them again", async () => {
  const fx = await startCrossIdeFixture()
  const session = "cc-stagger"
  const { tool } = createSpiedRizzTool(fx.configDir, fx.env)
  const adapter = createClaudeCodeAdapter()
  const run = async (payload: Record<string, unknown>) =>
    parseAdditionalContext((await runHook({ adapter, tools: [tool], payload })).stdout)

  try {
    await publishWorkingContract(fx, "claude-code", session, [])
    // The handbook, the domain, the general reminder and both skills start with the first message.
    const step1 = await run({
      session_id: session,
      cwd: "/work/preact-app",
      hook_event_name: "UserPromptSubmit",
      prompt_id: "p1",
      prompt: "Fix preact vnode diff ordering bug in test/diff.test.js",
    })
    assert.match(step1, /SKILL: preact-workflow/)

    const spoken = [step1]
    for (let step = 2; step <= 35; step++) {
      const out = await run({
        session_id: session,
        cwd: "/work/preact-app",
        hook_event_name: "PostToolUse",
        prompt_id: "p1",
        tool_name: "Read",
        tool_input: { file_path: `/work/preact-app/test/f-${step}.test.js` },
        tool_response: {},
      })
      spoken.push(out)
    }

    const turn = spoken.join("\n")
    for (const text of ["# Preact Rules", "# Testing Craft Rules", "# Preact Workflow", "Reproduce the bug in a failing test", "Pause before edits"]) {
      assert.equal(turn.split(text).length - 1, 1, `"${text}" must come exactly once`)
    }
    assert.doesNotMatch(turn, /(brief|nudge): |Verify each edit|Stay aligned/, "no shorter form follows a text that the context holds")
  } finally {
    await fx.cleanup()
  }
})
