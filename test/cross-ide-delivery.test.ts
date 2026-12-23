import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  createAntigravityAdapter,
  createClaudeCodeAdapter,
  createCodexAdapter,
  createOpenCodeAdapter,
  isolatedIdeEnv,
  runHook,
} from "@cmoniq/cmoniq-ide-adapter"
import {
  CROSS_IDE_REGISTRY,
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

test("Claude Code 30-step single-prompt session paces skills/reminders and fires accountability + domain rules mid-turn", async () => {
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
    let sawDriftHeartbeat = false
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
      if (/Accountability checkpoint \(12 tool calls\)/.test(afterText)) sawDriftHeartbeat = true
      if (/# Testing Craft Rules/.test(afterText)) sawDomainRulesMidTurn = true
      if (/BREATH & ALIGN/.test(afterText)) sawMidTurnReminder = true

      const skillMatch = afterText.match(/SKILL: preact-workflow \((full|brief|nudge)\)/)
      if (skillMatch) skillForms.push({ step, form: skillMatch[1]! })
    }

    assert.equal(uncarried.length, 0, `unexpected uncarried actions: ${JSON.stringify(uncarried)}`)
    assert.equal(sawPostEditMirror, true, "post-edit-mirror must fire mid-turn on PostToolUse")
    assert.equal(sawDriftHeartbeat, true, "drift-heartbeat must fire mid-turn after 12 tool calls")
    assert.equal(sawDomainRulesMidTurn, true, "newly matched domain rules must deliver mid-turn on PostToolUse")
    assert.equal(sawMidTurnReminder, true, "general reminders must pace mid-turn on long autonomous turns")

    assert.ok(skillForms.length >= 2 && skillForms.length <= 5, `expected 2..5 paced skill deliveries in 30 steps, got ${JSON.stringify(skillForms)}`)
    assert.equal(skillForms.filter((entry) => entry.form === "full").length, 1, `short skill must not spam full in 30 steps: ${JSON.stringify(skillForms)}`)
    assert.ok(skillForms.some((entry) => entry.form === "nudge"), `expected decayed nudge refresh: ${JSON.stringify(skillForms)}`)
    assert.ok(skillForms.some((entry) => entry.form === "brief"), `expected decayed brief refresh: ${JSON.stringify(skillForms)}`)
    for (let i = 1; i < skillForms.length; i++) {
      assert.ok(
        skillForms[i]!.step - skillForms[i - 1]!.step >= 10,
        `no back-to-back skill bursts allowed: ${JSON.stringify(skillForms)}`,
      )
    }
  } finally {
    await fx.cleanup()
  }
})

test("OpenCode V2 paces long single-prompt turns and recovers lean briefs on compaction.after", async () => {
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

    let sawMidTurnNudge = false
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
      if (/SKILL: preact-workflow \(nudge\)/.test(afterTool)) sawMidTurnNudge = true
    }
    assert.equal(uncarried.length, 0)
    assert.equal(sawMirror, true, "OpenCode must deliver post-edit-mirror on tool.after")
    assert.equal(sawMidTurnNudge, true, "OpenCode must deliver decayed skill nudge mid-turn")

    const afterCompact = await run({
      kind: "session.compaction.ended",
      payload: { sessionID: session },
    })
    assert.match(afterCompact, /SKILL: preact-workflow \(brief\)/)
    assert.doesNotMatch(afterCompact, /SKILL: preact-workflow \(full\)/)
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

    // The very next speakable hook (PreToolUse) flushes lean compaction recovery: brief skill + contract card.
    const flushedText = await run({
      session_id: session,
      turn_id: "t1",
      cwd: "/work/preact-app",
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "npm test" },
    })
    assert.match(flushedText, /SKILL: preact-workflow \(brief\)/)
    assert.doesNotMatch(flushedText, /SKILL: preact-workflow \(full\)/)
    assert.match(flushedText, /Fix preact diff ordering/)
  } finally {
    await fx.cleanup()
  }
})

test("Antigravity observes tool hooks silently (canSay: false) and flushes mirror, heartbeat, and domain on next prompt", async () => {
  const fx = await startCrossIdeFixture()
  const session = "ag-observe"
  const adapter = createAntigravityAdapter()
  const allUncarried: unknown[] = []
  const run = async (payload: Record<string, unknown>) => {
    // Hook-per-process IDE: fresh tool instance on every hook call.
    const { tool, uncarried } = createSpiedRizzTool(fx.configDir, fx.env)
    const res = await runHook({ adapter, tools: [tool], payload })
    allUncarried.push(...uncarried)
    return { stdout: res.stdout.trim(), text: parseAntigravityText(res.stdout) }
  }

  try {
    await publishWorkingContract(fx, "antigravity", session, [])
    const turn1 = await run({
      hookEventName: "PreInvocation",
      conversationId: session,
      invocationNum: 0,
      lastUserInput: "Fix preact vnode diff ordering",
    })
    assert.match(turn1.text, /SKILL: preact-workflow \(full\)/)
    assert.doesNotMatch(turn1.text, /SKILL: tdd-skill/)

    // Twelve tool calls during autonomous turn: all observeOnly -> silent stdout, zero uncarried drops.
    await publishWorkingContract(fx, "antigravity", session, ["src/diff/index.js"])
    for (let i = 1; i <= 12; i++) {
      const targetPath =
        i === 1
          ? "/work/preact-app/src/diff/index.js"
          : i === 2
            ? "/work/preact-app/test/diff.test.js"
            : `/work/preact-app/src/diff/r${i}.js`
      const before = await run({
        hookEventName: "PreToolUse",
        conversationId: session,
        toolCall: { name: "edit_file", args: { Path: targetPath } },
      })
      assert.equal(before.stdout, "")
      const after = await run({
        hookEventName: "PostToolUse",
        conversationId: session,
        toolCall: { name: "edit_file", args: { Path: targetPath } },
        result: "ok",
      })
      assert.equal(after.stdout, "")
    }
    assert.equal(allUncarried.length, 0)

    // Next PreInvocation (canSay: true) flushes mirror, heartbeat, and testing-craft domain observed on PostToolUse.
    const turn2 = await run({
      hookEventName: "PreInvocation",
      conversationId: session,
      invocationNum: 0,
      lastUserInput: "Continue with the remaining verification",
    })
    assert.match(turn2.text, /Accountability check — newly modified file\(s\): src\/diff\/index\.js/)
    assert.match(turn2.text, /Accountability checkpoint \(12 tool calls\)/)
    assert.match(turn2.text, /SKILL: tdd-skill \(full\)/)
    assert.match(turn2.text, /# Testing Craft Rules/)
  } finally {
    await fx.cleanup()
  }
})

test("offline observeOnly tool hooks stay silent and write no phantom state file when service is unreachable", async () => {
  const root = mkdtempSync(join(tmpdir(), "rizz-cross-ide-offline-"))
  writeFileSync(join(root, "targets.json"), JSON.stringify(CROSS_IDE_REGISTRY, null, 2))
  const stateDir = join(root, "state")
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...isolatedIdeEnv(root),
    RIZZSTRUCTIONS_CONFIG_DIR: root,
    RIZZSTRUCTIONS_STATE_DIR: stateDir,
    RIZZSTRUCTIONS_SERVICE_URL: "http://127.0.0.1:9",
    RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
  }
  try {
    const { tool, uncarried } = createSpiedRizzTool(root, env)
    const res = await runHook({
      adapter: createAntigravityAdapter(),
      tools: [tool],
      payload: {
        hookEventName: "PostToolUse",
        conversationId: "offline-ag",
        toolCall: { name: "edit_file", args: { Path: "/work/preact-app/test/a.test.js" } },
        result: "ok",
      },
    })
    assert.equal(uncarried.length, 0)
    assert.equal(res.stdout.trim(), "")
    assert.equal(existsSync(join(stateDir, "antigravity", "offline-ag.json")), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("Claude Code 5-item session staggers mid-turn refreshes so toolBytes never starves lower-priority skills", async () => {
  const fx = await startCrossIdeFixture()
  const session = "cc-stagger"
  const { tool } = createSpiedRizzTool(fx.configDir, fx.env)
  const adapter = createClaudeCodeAdapter()
  const run = async (payload: Record<string, unknown>) =>
    parseAdditionalContext((await runHook({ adapter, tools: [tool], payload })).stdout)

  try {
    await publishWorkingContract(fx, "claude-code", session, [])
    // Activate handbook + testing-craft domain + general reminder + both skills on Step 1 simultaneously.
    const step1 = await run({
      session_id: session,
      cwd: "/work/preact-app",
      hook_event_name: "UserPromptSubmit",
      prompt_id: "p1",
      prompt: "Fix preact vnode diff ordering bug in test/diff.test.js",
    })
    assert.match(step1, /SKILL: preact-workflow/)

    const omittedSteps: Array<{ step: number; notice: string }> = []
    let skillRefreshes = 0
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
      const omit = out.match(/Omitted \(instruction budget\):[^\n]+/)
      if (omit) omittedSteps.push({ step, notice: omit[0]! })
      if (/SKILL: preact-workflow \((brief|nudge)\)/.test(out)) skillRefreshes += 1
    }

    assert.deepEqual(omittedSteps, [], `staggered refreshes must not crowd toolBytes: ${JSON.stringify(omittedSteps)}`)
    assert.ok(skillRefreshes >= 2, `expected >= 2 mid-turn preact-workflow refreshes without starvation, got ${skillRefreshes}`)
  } finally {
    await fx.cleanup()
  }
})
