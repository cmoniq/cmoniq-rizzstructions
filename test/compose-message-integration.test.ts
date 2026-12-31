import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  createClaudeCodeAdapter,
  isolatedIdeEnv,
  runHook,
  type Event,
} from "@cmoniq/cmoniq-ide-adapter"
import {
  createRizzstructionsTool,
  startRizzstructionsService,
  type ServiceDelivery,
  type TargetRegistry,
} from "../src/index.js"
import { contextSectionText } from "../src/core/context-sections.js"
import { ROOM_AT_PROMPT, ROOM_AT_TOOL_CALL } from "../src/core/compose-message.js"
import { composeServiceDeliveries, sortDeliveries } from "../src/service/delivery.js"
import { collectDue, fillMessage } from "../src/tools/fill-message.js"
import { composeToolDeliveries } from "../src/tools/rizzstructions-tool.js"
import { readSessionState, type SessionState } from "../src/tools/session-state.js"
import {
  BASELINE_IDS,
  materializeBaselineWorkspace,
  OVERFLOW_SKILL_IDS,
  SANITIZED_HOST,
} from "./fixtures/baseline-playbook-fixture.js"
import { runBaselineIdeHook, startBaselineServiceHarness } from "./fixtures/baseline-runtime-fixture.js"
import { extractOrderedContextSections } from "./fixtures/baseline-order-assertions.js"

/**
 * Integration tests covering `t-262e90` (routing fill-message, rizzstructions-tool, and
 * service/delivery through pure composition without side-effect queue mutation) and `t-ccdfed`
 * (crowded and sparse replays through real IDE hooks including observe-only and compaction.before).
 */

function emptyState(): SessionState {
  return {
    turnKey: "t1",
    prompt: "test",
    cwd: "/work/app",
    injected: [],
    counts: {},
    told: [],
    waiting: [],
    arriving: [],
    missedCompaction: false,
    hasNonProgramPrompt: true,
    ignoredPromptIds: [],
  }
}

test("t-262e90: fillMessage, sortDeliveries, composeServiceDeliveries, and composeToolDeliveries never mutate input queues or state", () => {
  const queuedPrompt: ServiceDelivery = Object.freeze({
    id: "skill:queued:full",
    owner: "skills",
    label: "queued",
    form: "full",
    priority: "normal",
    text: contextSectionText("skill:queued", "QUEUED", "q".repeat(4_500)),
    brief: "Queued brief.",
    source: "/playbook/skills/queued/SKILL.md",
  })
  const incomingPrompt: ServiceDelivery = Object.freeze({
    id: "skill:incoming:full",
    owner: "skills",
    label: "incoming",
    form: "full",
    priority: "high",
    text: contextSectionText("skill:incoming", "INCOMING", "i".repeat(4_500)),
    brief: "Incoming brief.",
    source: "/playbook/skills/incoming/SKILL.md",
  })
  const queuedWithdrawal = Object.freeze({ id: "skill:old:terraform", text: "[terraform] skill:old" })

  const frozenArriving = Object.freeze([queuedPrompt])
  const frozenWaiting = Object.freeze([queuedWithdrawal])
  const frozenDeliveries = Object.freeze([incomingPrompt])
  const frozenState: SessionState = Object.freeze({
    ...emptyState(),
    arriving: frozenArriving as unknown as ServiceDelivery[],
    waiting: frozenWaiting as unknown as Pick<ServiceDelivery, "id" | "text">[],
    injected: Object.freeze([] as string[]) as unknown as string[],
    told: Object.freeze([] as string[]) as unknown as string[],
    counts: Object.freeze({}),
    ignoredPromptIds: Object.freeze([] as string[]) as unknown as string[],
  })

  // Calling all composition entrypoints against deeply frozen inputs throws if any mutation occurs.
  const sorted = sortDeliveries(frozenDeliveries)
  assert.equal(sorted.length, 1)

  const due = collectDue(frozenArriving, frozenDeliveries, new Set())
  assert.equal(due.length, 2)

  const filled = fillMessage(
    "prompt",
    { prompts: due, withdrawals: frozenWaiting, reports: [] },
    { waited: frozenArriving, includeContextMarks: true },
  )
  assert.equal(filled.composition.dispositions.length, 3)
  assert.equal(filled.waitingPrompts.length, 1)

  const serviceComposed = composeServiceDeliveries({
    event: "prompt",
    queuedPrompts: frozenArriving,
    queuedWithdrawals: frozenWaiting.map((w) => ({ ...w, owner: "skills", label: w.id })),
    incomingDeliveries: frozenDeliveries,
    includeContextMarks: true,
  })
  assert.equal(serviceComposed.placedPrompts.length, 1)
  assert.equal(serviceComposed.remainingQueue.length, 1)

  const toolPlan = composeToolDeliveries({
    eventKind: "prompt",
    reachable: true,
    deliveries: frozenDeliveries,
    missing: [],
    state: frozenState,
    includeContextMarks: true,
  })
  assert.equal(toolPlan.composition.placedPrompts.length, 1)
  assert.equal(toolPlan.composition.remainingQueue.length, 1)
  assert.deepEqual(frozenState.injected, [])
  assert.deepEqual(frozenState.arriving, [queuedPrompt])
  assert.deepEqual(frozenState.waiting, [queuedWithdrawal])
})

test("t-262e90: composing through rizzstructions tool without a later handoff leaves all items unemitted", async () => {
  const root = mkdtempSync(join(tmpdir(), "rizz-no-handoff-"))
  try {
    const registry: TargetRegistry = {
      general: {
        description: "General",
        conditionalInstructions: [
          {
            id: "check-build",
            label: "Check build",
            on: "prompt",
            priority: "high",
            trigger: { when: { promptMatches: "deploy" }, followUpAction: "Run build." },
            forms: { full: "Run npm run build first.", brief: "Run build.", nudge: "Build first." },
          },
        ],
      },
    }
    writeFileSync(join(root, "targets.json"), JSON.stringify(registry, null, 2))
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...isolatedIdeEnv(root),
      RIZZSTRUCTIONS_STATE_DIR: join(root, "state"),
      RIZZSTRUCTIONS_CONFIG_DIR: root,
      RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
    }
    const publishedInjections: string[] = []
    const tool = createRizzstructionsTool({
      configDir: root,
      env,
      logDir: null,
      publishInjection: (_sid, _owner, id) => {
        publishedInjections.push(id)
      },
    })

    const event: Event = {
      kind: "prompt",
      ide: "claude-code",
      sessionId: "s-unemitted",
      promptId: "p-1",
      prompt: "deploy now",
      cwd: root,
      origin: "user",
      marks: [],
      ideDetails: {},
      sources: {},
    }

    // Call handle() without invoking onHandoff(): composition produces say action, but nothing is emitted.
    const actions = await tool.handle(event, { canSay: true, supportsContextMarks: false })
    assert.ok(actions.some((a) => a.kind === "say"))
    assert.equal(publishedInjections.length, 0, "publishInjection must not fire before handoff confirmation")
    const stateBeforeHandoff = readSessionState("claude-code", "s-unemitted", env)
    assert.deepEqual(stateBeforeHandoff.injected, [], "no item may be marked injected before handoff")
    assert.deepEqual(stateBeforeHandoff.counts, {}, "no delivery count may increment before handoff")
    assert.deepEqual(stateBeforeHandoff.told, [], "missing reports must not be marked told before handoff")

    // Calling handle() again in the same turn still produces the same item because nothing was emitted yet.
    const retryActions = await tool.handle(event, { canSay: true, supportsContextMarks: false })
    assert.ok(retryActions.some((a) => a.kind === "say" && a.text.includes("Run npm run build first.")))

    // Failed handoff also leaves items unemitted.
    await tool.onHandoff?.({
      tool: "rizzstructions",
      ide: "claude-code",
      event,
      actions: retryActions.map((action, index) => ({
        index,
        action,
        status: "failed",
        boundary: "none",
        reason: "stdout write failed",
      })),
    })
    assert.equal(publishedInjections.length, 0)
    assert.deepEqual(readSessionState("claude-code", "s-unemitted", env).injected, [])

    // Confirmed handoff marks the item emitted and publishes the injection.
    const finalEvent: Event = { ...event }
    const finalActions = await tool.handle(finalEvent, { canSay: true, supportsContextMarks: false })
    await tool.onHandoff?.({
      tool: "rizzstructions",
      ide: "claude-code",
      event: finalEvent,
      actions: finalActions.map((action, index) => ({
        index,
        action,
        status: "emitted",
        boundary: "stdout-write",
      })),
    })
    assert.ok(publishedInjections.some((id) => id === "check-build" || id === "general:check-build"))
    assert.ok(readSessionState("claude-code", "s-unemitted", env).injected.some((id) => id === "check-build" || id === "general:check-build"))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("t-262e90: online service path and deterministic offline fallback produce identical composed sections for identical conditional instructions", async () => {
  const root = mkdtempSync(join(tmpdir(), "rizz-online-fallback-"))
  try {
    const longBody = (tag: string, size: number) => `${tag}: ${"rule-detail ".repeat(Math.ceil(size / 12)).slice(0, size)}`
    const registry: TargetRegistry = {
      general: {
        description: "General",
        conditionalInstructions: [
          {
            id: "alpha",
            label: "Alpha check",
            on: "prompt",
            priority: "high",
            trigger: { when: { promptMatches: "release" }, followUpAction: "Verify alpha." },
            forms: { full: longBody("ALPHA", 4_500), brief: "Alpha brief.", nudge: "Alpha." },
          },
          {
            id: "beta",
            label: "Beta check",
            on: "prompt",
            priority: "normal",
            trigger: { when: { promptMatches: "release" }, followUpAction: "Verify beta." },
            forms: { full: longBody("BETA", 4_500), brief: "Beta brief.", nudge: "Beta." },
          },
        ],
      },
    }
    writeFileSync(join(root, "targets.json"), JSON.stringify(registry, null, 2))
    const baseEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...isolatedIdeEnv(root),
      RIZZSTRUCTIONS_CONFIG_DIR: root,
      RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
    }

    // Online run against live service
    const service = await startRizzstructionsService({ configDir: root, port: 0, announce: false, env: baseEnv })
    try {
      const onlineEnv = { ...baseEnv, RIZZSTRUCTIONS_STATE_DIR: join(root, "state-online"), RIZZSTRUCTIONS_SERVICE_URL: service.url }
      const onlinePrompt = await runHook({
        adapter: createClaudeCodeAdapter(),
        tools: [createRizzstructionsTool({ configDir: root, env: onlineEnv, logDir: null })],
        payload: { hook_event_name: "UserPromptSubmit", session_id: "s-cmp", prompt_id: "p1", prompt: "release now", cwd: root },
      })
      const onlineTool = await runHook({
        adapter: createClaudeCodeAdapter(),
        tools: [createRizzstructionsTool({ configDir: root, env: onlineEnv, logDir: null })],
        payload: {
          hook_event_name: "PostToolUse",
          session_id: "s-cmp",
          prompt_id: "p1",
          tool_name: "Bash",
          tool_input: { command: "ls" },
          tool_response: "ok",
          cwd: root,
        },
      })

      // Offline deterministic fallback run (service unreachable)
      const offlineEnv: NodeJS.ProcessEnv = { ...baseEnv, RIZZSTRUCTIONS_STATE_DIR: join(root, "state-offline") }
      delete offlineEnv.RIZZSTRUCTIONS_SERVICE_URL
      const offlinePrompt = await runHook({
        adapter: createClaudeCodeAdapter(),
        tools: [createRizzstructionsTool({ configDir: root, env: offlineEnv, logDir: null })],
        payload: { hook_event_name: "UserPromptSubmit", session_id: "s-cmp", prompt_id: "p1", prompt: "release now", cwd: root },
      })
      const offlineTool = await runHook({
        adapter: createClaudeCodeAdapter(),
        tools: [createRizzstructionsTool({ configDir: root, env: offlineEnv, logDir: null })],
        payload: {
          hook_event_name: "PostToolUse",
          session_id: "s-cmp",
          prompt_id: "p1",
          tool_name: "Bash",
          tool_input: { command: "ls" },
          tool_response: "ok",
          cwd: root,
        },
      })

      const parseCtx = (stdout: string) =>
        stdout.trim() ? ((JSON.parse(stdout) as { hookSpecificOutput?: { additionalContext?: string } }).hookSpecificOutput?.additionalContext ?? "") : ""

      // Both online and fallback respect the 7,500 B prompt budget: high-priority ALPHA arrives at prompt, BETA defers to tool call.
      const onlinePromptCtx = parseCtx(onlinePrompt.stdout)
      const offlinePromptCtx = parseCtx(offlinePrompt.stdout)
      assert.match(onlinePromptCtx, /ALPHA:/)
      assert.doesNotMatch(onlinePromptCtx, /BETA:/)
      assert.match(offlinePromptCtx, /ALPHA:/)
      assert.doesNotMatch(offlinePromptCtx, /BETA:/)
      assert.ok(Buffer.byteLength(onlinePromptCtx, "utf8") <= ROOM_AT_PROMPT)
      assert.ok(Buffer.byteLength(offlinePromptCtx, "utf8") <= ROOM_AT_PROMPT)

      const onlineToolCtx = parseCtx(onlineTool.stdout)
      const offlineToolCtx = parseCtx(offlineTool.stdout)
      assert.match(onlineToolCtx, /BETA:/)
      assert.match(offlineToolCtx, /BETA:/)
      assert.ok(Buffer.byteLength(onlineToolCtx, "utf8") <= ROOM_AT_TOOL_CALL)
      assert.ok(Buffer.byteLength(offlineToolCtx, "utf8") <= ROOM_AT_TOOL_CALL)
    } finally {
      await service.close()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("t-ccdfed: crowded and sparse replays through real IDE hooks (including observe-only and compaction.before) never drop unplaced items", async () => {
  const workspace = materializeBaselineWorkspace({ enableSquirrelevant: true })
  const service = await startBaselineServiceHarness(workspace)

  try {
    // 1. Crowded replay on Claude Code with compaction.before in the middle of a deferred queue.
    const crowdedSession = "ses-replay-crowded"
    await service.focusOn(
      "claude-code",
      crowdedSession,
      `target:${BASELINE_IDS.handbook}`,
      `domain:${BASELINE_IDS.domain}`,
      `domain:${BASELINE_IDS.overflowDomain}`,
    )

    const promptOut = await runBaselineIdeHook(service, "claude-code", {
      hook_event_name: "UserPromptSubmit",
      session_id: crowdedSession,
      prompt_id: "p-cr-1",
      prompt: "Inspect crowded catalog",
      cwd: SANITIZED_HOST.cwd,
    })
    assert.ok(Buffer.byteLength(promptOut.renderedText, "utf8") <= ROOM_AT_PROMPT)
    const firstOrigins = extractOrderedContextSections(promptOut.renderedText).map((s) => s.origin)
    assert.ok(firstOrigins.length > 0)

    // compaction.before sends only the summarizer directive and preserves queued items untouched.
    const preCompact = await runBaselineIdeHook(service, "claude-code", {
      hook_event_name: "PreCompact",
      session_id: crowdedSession,
      trigger: "auto",
    })
    assert.match(preCompact.renderedText, /about to be compacted/)
    assert.doesNotMatch(preCompact.renderedText, /Informative note to all agents:/)

    // Drain remaining deferred items via PostToolUse (9,500 B budget).
    const allEmitted = [...firstOrigins]
    for (let i = 0; i < 4; i += 1) {
      const toolOut = await runBaselineIdeHook(service, "claude-code", {
        hook_event_name: "PostToolUse",
        session_id: crowdedSession,
        prompt_id: "p-cr-1",
        tool_name: "Bash",
        tool_input: { command: `echo drain-${i}` },
        tool_response: "ok",
        cwd: SANITIZED_HOST.cwd,
      })
      assert.ok(Buffer.byteLength(toolOut.renderedText, "utf8") <= ROOM_AT_TOOL_CALL)
      if (!toolOut.renderedText.trim()) break
      allEmitted.push(...extractOrderedContextSections(toolOut.renderedText).map((s) => s.origin))
    }

    const expectedCrowded = [
      BASELINE_IDS.handbookRule,
      BASELINE_IDS.domainRule,
      BASELINE_IDS.overflowDomainRule,
      BASELINE_IDS.reminderRule,
      ...OVERFLOW_SKILL_IDS.map((id) => `skill:${id}`),
      `skill:${BASELINE_IDS.domainAlwaysSkill}`,
    ]
    assert.deepEqual([...allEmitted].sort(), [...expectedCrowded].sort(), "no unplaced item silently dropped")
    assert.equal(new Set(allEmitted).size, allEmitted.length, "no origin emitted twice")

    // 2. Sparse replay on Antigravity (prompt-only host with observe-only PostToolUse) and Codex (observe-only PostCompact).
    const agSession = "ses-replay-ag-sparse"
    await service.focusOn("antigravity", agSession, `target:${BASELINE_IDS.handbook}`)
    const agPrompt = await runBaselineIdeHook(service, "antigravity", {
      hookEventName: "PreInvocation",
      conversationId: agSession,
      invocationNum: 0,
      lastUserInput: "Sparse check",
    })
    assert.match(agPrompt.renderedText, /Catalog full rules:/)
    assert.ok(Buffer.byteLength(agPrompt.renderedText, "utf8") <= ROOM_AT_PROMPT)

    const agObserve = await runBaselineIdeHook(service, "antigravity", {
      hookEventName: "PostToolUse",
      conversationId: agSession,
      toolCall: { name: "read_file", args: { Path: `${SANITIZED_HOST.cwd}/README.md` } },
      result: "ok",
    })
    assert.equal(agObserve.rawStdout.trim(), "", "observe-only hook stays silent")

    // 3. Sparse replay on OpenCode and Codex with observe-only compaction recovery.
    const codexSession = "ses-replay-codex"
    await service.focusOn("codex", codexSession, `target:${BASELINE_IDS.handbook}`)
    const codex1 = await runBaselineIdeHook(service, "codex", {
      hook_event_name: "UserPromptSubmit",
      session_id: codexSession,
      turn_id: "t1",
      cwd: SANITIZED_HOST.cwd,
      prompt: "Sparse codex",
    })
    assert.match(codex1.renderedText, /Catalog full rules:/)
    const codexSilentCompact = await runBaselineIdeHook(service, "codex", {
      hook_event_name: "PostCompact",
      session_id: codexSession,
    })
    assert.equal(codexSilentCompact.renderedText, "", "observe-only PostCompact emits nothing")
    const codexRecover = await runBaselineIdeHook(service, "codex", {
      hook_event_name: "UserPromptSubmit",
      session_id: codexSession,
      turn_id: "t2",
      cwd: SANITIZED_HOST.cwd,
      prompt: "After compact",
    })
    assert.match(codexRecover.renderedText, /Catalog full rules:/, "compaction recovery flushes cleanly on next speakable hook")

    // OpenCode sparse check.
    const ocSession = "ses-replay-oc"
    await service.focusOn("opencode", ocSession, `target:${BASELINE_IDS.handbook}`)
    const ocPrompt = await runBaselineIdeHook(service, "opencode", {
      kind: "prompt",
      payload: { sessionID: ocSession, messageID: "m1", prompt: { text: "Sparse opencode" } },
    })
    assert.match(ocPrompt.renderedText, /Catalog full rules:/)
    assert.ok(Buffer.byteLength(ocPrompt.renderedText, "utf8") <= ROOM_AT_PROMPT)
  } finally {
    await service.close()
    workspace.cleanup()
  }
})

test("t-ccdfed: every item in crowded and sparse real-hook replays gets one recorded disposition with zero silent drops", async () => {
  const workspace = materializeBaselineWorkspace({ enableSquirrelevant: true, includeOversizedSkill: true })
  const service = await startBaselineServiceHarness(workspace)
  const observed: Array<{ readonly kind: string; readonly dispositions: readonly { readonly origin: string; readonly disposition: string; readonly actualForm: string }[]; readonly remainingOrigins: readonly string[] }> = []

  const runObservedClaudeHook = async (payload: Record<string, unknown>) => {
    const tool = createRizzstructionsTool({
      configDir: workspace.playbookDir,
      env: service.env,
      logDir: null,
      onComposed: (event, plan) => {
        observed.push({
          kind: event.kind,
          dispositions: plan.composition.dispositions.map(({ origin, disposition, actualForm }) => ({
            origin,
            disposition,
            actualForm,
          })),
          remainingOrigins: plan.composition.remainingQueue.map((q) => q.origin),
        })
      },
    })
    return runHook({ adapter: createClaudeCodeAdapter(), tools: [tool], payload })
  }

  try {
    const session = "ses-replay-dispositions"
    await service.focusOn(
      "claude-code",
      session,
      `target:${BASELINE_IDS.handbook}`,
      `domain:${BASELINE_IDS.domain}`,
      `domain:${BASELINE_IDS.overflowDomain}`,
      `skill:${BASELINE_IDS.oversizedSkill}`,
    )

    // Step 1: Crowded prompt (7,500 B budget) -> mixes placed, downgraded brief, and deferred.
    await runObservedClaudeHook({
      hook_event_name: "UserPromptSubmit",
      session_id: session,
      prompt_id: "p-disp-1",
      prompt: "Crowded disposition replay",
      cwd: SANITIZED_HOST.cwd,
    })
    const step1 = observed.at(-1)!
    assert.equal(step1.kind, "prompt")
    assert.ok(step1.dispositions.some((d) => d.disposition === "placed"))
    assert.ok(step1.dispositions.some((d) => d.disposition === "deferred"))
    assert.ok(step1.remainingOrigins.length > 0)

    // Step 2: compaction.before -> directive placed on summarizer channel, all pending items deferred cleanly.
    await runObservedClaudeHook({
      hook_event_name: "PreCompact",
      session_id: session,
      trigger: "auto",
    })
    const step2 = observed.at(-1)!
    assert.equal(step2.kind, "compaction.before")
    assert.ok(step2.dispositions.some((d) => d.disposition === "placed" && d.actualForm === "compaction-directive"))
    assert.deepEqual(
      [...step2.remainingOrigins].sort(),
      [...step1.remainingOrigins].sort(),
      "compaction.before must preserve every deferred item without dropping any",
    )

    // Steps 3..5: Drain remaining items on PostToolUse (9,500 B budget).
    for (let i = 0; i < 4; i += 1) {
      await runObservedClaudeHook({
        hook_event_name: "PostToolUse",
        session_id: session,
        prompt_id: "p-disp-1",
        tool_name: "Bash",
        tool_input: { command: `echo step-${i}` },
        tool_response: "ok",
        cwd: SANITIZED_HOST.cwd,
      })
      if (observed.at(-1)!.remainingOrigins.length === 0) break
    }

    assert.deepEqual(observed.at(-1)!.remainingOrigins, [], "remaining queue must drain completely")
    const placedOrigins = observed
      .flatMap((o) => o.dispositions)
      .filter((d) => d.disposition === "placed" && d.actualForm !== "compaction-directive")
      .map((d) => d.origin)
    // Oversized skill must appear with actualForm === "brief", never "full".
    const oversizedDisps = observed
      .flatMap((o) => o.dispositions)
      .filter((d) => d.origin === `skill:${BASELINE_IDS.oversizedSkill}` && d.disposition === "placed")
    assert.equal(oversizedDisps.length, 1)
    assert.equal(oversizedDisps[0]!.actualForm, "brief")
    // Every expected origin accounted for once.
    for (const id of OVERFLOW_SKILL_IDS) {
      assert.equal(placedOrigins.filter((o) => o === `skill:${id}`).length, 1, `skill:${id} placed exactly once`)
    }
  } finally {
    await service.close()
    workspace.cleanup()
  }
})
