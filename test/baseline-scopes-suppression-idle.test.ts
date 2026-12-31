import test from "node:test"
import assert from "node:assert/strict"
import type { TargetSessionSnapshot } from "../src/index.js"
import {
  BASELINE_IDS,
  materializeBaselineWorkspace,
  SANITIZED_HOST,
} from "./fixtures/baseline-playbook-fixture.js"
import {
  createBaselineEngineHarness,
  createBaselineServiceSessions,
  runBaselineIdeHook,
  startBaselineServiceHarness,
} from "./fixtures/baseline-runtime-fixture.js"
import {
  assertOrderedContextSections,
  assertOrderedDeliveries,
} from "./fixtures/baseline-order-assertions.js"

/**
 * Behavioural baseline for scopes, environments, repeat suppression, idle skill removal,
 * and intentional vs unintended source/host differences (t-3c3699).
 *
 * Covers:
 * - Nested scopes (repo + nested handbook + usage manual + craft domain) and restart restore (SRQ-RIZ-003, SRQ-RIZ-012)
 * - Disabled reminders, disabled conditional instructions, and disabled governed tools
 * - Wrong-environment scopes, instructions, and skills on Linux vs WSL (SRQ-RIZ-048)
 * - Request-only repeat suppression across turns for momentary instructions and both skill sources (SRQ-RIZ-047)
 * - Idle skill removal for both registry skills and governed rizzplay skills across engine and service (SRQ-RIZ-103)
 * - Intentional differences between sources (registry vs rizzplay) and between hosts (Claude Code, OpenCode, Codex, Antigravity)
 * - Unintended differences marked separately as KNOWN DISCREPANCY todo evidence without freezing buggy behaviour.
 */

const CORE_FOCUS = [`target:${BASELINE_IDS.handbook}`, `domain:${BASELINE_IDS.domain}`] as const

test("t-3c3699: nested scopes (repo + nested handbook + usage manual + domain) select together and survive restart (SRQ-RIZ-003, SRQ-RIZ-012)", async () => {
  const workspace = materializeBaselineWorkspace()
  const service = await startBaselineServiceHarness(workspace)
  const engineHarness = await createBaselineEngineHarness(workspace)
  const session = SANITIZED_HOST.sessionId

  try {
    // Service path: focused session edits a nested billing file and runs a ledgerctl command.
    await service.focusOn("claude-code", session, `domain:${BASELINE_IDS.domain}`)
    const nestedEdit = await service.postEvent("claude-code", session, ["post-tool"], {
      tool: "edit",
      path: `${SANITIZED_HOST.cwd}/catalog/billing/invoice.ts`,
      cwd: SANITIZED_HOST.cwd,
      repo: SANITIZED_HOST.repo,
      output: "ok",
    })
    assertOrderedDeliveries(
      nestedEdit.deliveries,
      [
        { id: BASELINE_IDS.handbookRule, form: "full" },
        { id: BASELINE_IDS.nestedHandbookRule, form: "full" },
        { id: BASELINE_IDS.domainRule, form: "full" },
        { id: BASELINE_IDS.reminderRule, form: "full" },
        { id: `skill:${BASELINE_IDS.domainAlwaysSkill}:full`, form: "full" },
      ],
      {
        contextLabel: "service nested handbook edit",
        requiredSubstrings: ["Catalog full rules:", "Billing nested rules:"],
        forbiddenSubstrings: ["Ledger manual rules:", "WSL-only handbook rules:"],
      },
    )

    // Tool call selects the usage manual alongside both nested handbooks.
    const callLedger = await service.postEvent("claude-code", session, ["post-tool"], {
      tool: "bash",
      command: "ledgerctl list",
      cwd: SANITIZED_HOST.cwd,
      output: "ok",
    })
    assertOrderedDeliveries(
      callLedger.deliveries,
      [
        { id: BASELINE_IDS.usageManualRule, form: "full" },
        { id: `skill:${BASELINE_IDS.usageManualSkill}:full`, form: "full" },
      ],
      {
        contextLabel: "service usage manual alongside nested handbooks",
        requiredSubstrings: ["Ledger manual rules:", "Run ledgerctl with --dry-run"],
      },
    )

    // SRQ-RIZ-012: restarting the service restores BOTH nested project handbooks + usage manual.
    await service.restart()
    const afterRestart = await service.postEvent("claude-code", session, ["post-tool"], {
      tool: "bash",
      command: "ls",
      cwd: SANITIZED_HOST.cwd,
      output: "ok",
    })
    assertOrderedDeliveries(afterRestart.deliveries, [], {
      contextLabel: "nested scopes stay held across service restart",
    })

    const afterCompaction = await service.postEvent("claude-code", session, ["compaction"], { cwd: SANITIZED_HOST.cwd })
    const recoveredIds = afterCompaction.deliveries.map((d) => d.id)
    assert.ok(recoveredIds.includes(BASELINE_IDS.handbookRule), "root handbook must survive restart + compaction")
    assert.ok(recoveredIds.includes(BASELINE_IDS.nestedHandbookRule), "second nested handbook must survive restart + compaction")
    assert.ok(recoveredIds.includes(BASELINE_IDS.usageManualRule), "called usage manual must survive restart + compaction")

    // Public engine path: explicit nested TargetSessionSnapshot + called manual delivers all nested scopes.
    const nestedSnapshot: TargetSessionSnapshot = {
      handbooks: [BASELINE_IDS.handbook, BASELINE_IDS.nestedHandbook],
      derived: true,
      unmatched: false,
      skills: [],
      lastPrompt: "Update nested billing",
      useTargets: [{ id: BASELINE_IDS.usageManual, skills: [BASELINE_IDS.usageManualSkill] }],
      activeDomains: [{ id: BASELINE_IDS.domain, source: "project", skills: [] }],
    }
    engineHarness.setScopes(session, nestedSnapshot)
    engineHarness.setFocus(session, [`domain:${BASELINE_IDS.domain}`])
    engineHarness.setCalledManuals(session, [BASELINE_IDS.usageManual])
    const engineStep = await engineHarness.step(session, "prompt", { text: "Check billing" }, { noteTurn: true })
    assertOrderedDeliveries(
      engineStep.deliveries,
      [
        { id: BASELINE_IDS.handbookRule, form: "full" },
        { id: BASELINE_IDS.nestedHandbookRule, form: "full" },
        { id: BASELINE_IDS.usageManualRule, form: "full" },
        { id: BASELINE_IDS.domainRule, form: "full" },
        { id: BASELINE_IDS.reminderRule, form: "full" },
        { id: `skill:${BASELINE_IDS.usageManualSkill}`, form: "full" },
        { id: `skill:${BASELINE_IDS.domainAlwaysSkill}`, form: "full" },
      ],
      { contextLabel: "engine nested scopes" },
    )
  } finally {
    await service.close()
    workspace.cleanup()
  }
})

test("t-3c3699: disabled reminders, conditional instructions, and governed tools never enter engine or service", async () => {
  const workspace = materializeBaselineWorkspace({ includeDisabledTool: true })
  const service = await startBaselineServiceHarness(workspace)
  const engineHarness = await createBaselineEngineHarness(workspace)
  const session = SANITIZED_HOST.sessionId

  try {
    await service.focusOn("claude-code", session, ...CORE_FOCUS)
    const serviceAnswer = await service.postEvent("claude-code", session, ["post-tool"], {
      tool: "bash",
      command: "migrate up && deployctl status",
      output: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    const serviceText = serviceAnswer.deliveries.map((d) => d.text).join("\n")
    const serviceIds = serviceAnswer.deliveries.map((d) => d.id)
    assert.ok(!serviceIds.includes(BASELINE_IDS.disabledReminderRule))
    assert.ok(!serviceIds.includes(BASELINE_IDS.disabledMomentaryRule))
    assert.ok(!serviceIds.includes(BASELINE_IDS.disabledToolSkillRule))
    assert.doesNotMatch(serviceText, /Muted note full:|Disabled guard full:|This disabled governed tool must never appear/)

    engineHarness.setFocus(session, [...CORE_FOCUS])
    const engineStep = await engineHarness.step(
      session,
      "tool.after",
      { tool: "bash", command: "migrate up && deployctl status", output: "ok" },
      { noteTool: true },
    )
    const engineIds = engineStep.deliveries.map((d) => d.id)
    assert.ok(!engineIds.includes(BASELINE_IDS.disabledReminderRule))
    assert.ok(!engineIds.includes(BASELINE_IDS.disabledMomentaryRule))
    assert.ok(!engineIds.includes(BASELINE_IDS.disabledToolSkillRule))
  } finally {
    await service.close()
    workspace.cleanup()
  }
})

test("t-3c3699: wrong-environment scopes, skills, and instructions stay out on Linux and enter on WSL (SRQ-RIZ-048)", async () => {
  const workspace = materializeBaselineWorkspace()
  const session = SANITIZED_HOST.sessionId
  const envFocus = [
    `target:${BASELINE_IDS.handbook}`,
    `target:${BASELINE_IDS.wrongEnvHandbook}`,
    `domain:${BASELINE_IDS.wrongEnvDomain}`,
  ] as const

  try {
    // Public engine on Linux vs WSL
    const linuxEngine = await createBaselineEngineHarness(workspace, { machineEnv: SANITIZED_HOST.linuxEnv })
    linuxEngine.setFocus(session, [...envFocus])
    const linuxEngineStep = await linuxEngine.step(session, "prompt", { text: "Check interop behavior" }, { noteTurn: true })
    assertOrderedDeliveries(
      linuxEngineStep.deliveries,
      [
        { id: BASELINE_IDS.handbookRule, form: "full" },
        { id: BASELINE_IDS.reminderRule, form: "full" },
      ],
      {
        contextLabel: "engine Linux excludes WSL scopes/skills/instructions",
        forbiddenSubstrings: ["WSL-only handbook", "WSL-only craft", "Use /mnt/c paths", "WSL guard full:"],
      },
    )

    const wslEngine = await createBaselineEngineHarness(workspace, { machineEnv: SANITIZED_HOST.wslEnv })
    wslEngine.setFocus(session, [...envFocus])
    const wslEngineStep = await wslEngine.step(session, "prompt", { text: "Check interop behavior" }, { noteTurn: true })
    assertOrderedDeliveries(
      wslEngineStep.deliveries,
      [
        { id: BASELINE_IDS.handbookRule, form: "full" },
        { id: BASELINE_IDS.wrongEnvHandbookRule, form: "full" },
        { id: BASELINE_IDS.wrongEnvDomainRule, form: "full" },
        { id: BASELINE_IDS.reminderRule, form: "full" },
        { id: BASELINE_IDS.wrongEnvMomentaryRule, form: "full" },
        { id: `skill:${BASELINE_IDS.wrongEnvSkill}`, form: "full" },
      ],
      {
        contextLabel: "engine WSL includes WSL scopes/skills/instructions",
        requiredSubstrings: ["WSL-only handbook", "WSL-only craft", "Use /mnt/c paths", "WSL guard full:"],
      },
    )

    // ServiceSessions on Linux vs WSL
    const linuxService = createBaselineServiceSessions(workspace, SANITIZED_HOST.linuxEnv)
    linuxService.sessions.publish({ program: "claude-code", session: "s-linux", namespace: "contract", value: { focus: { abilities: envFocus } } })
    const linuxAnswer = await linuxService.sessions.evaluate({
      program: "claude-code",
      session: "s-linux",
      moments: ["prompt"],
      overrides: { prompt: "Check interop behavior", cwd: SANITIZED_HOST.cwd },
    })
    assertOrderedDeliveries(
      linuxAnswer.deliveries,
      [
        { id: BASELINE_IDS.handbookRule, form: "full" },
        { id: BASELINE_IDS.reminderRule, form: "full" },
      ],
      {
        contextLabel: "ServiceSessions Linux excludes WSL content",
        forbiddenSubstrings: ["WSL-only handbook", "WSL-only craft", "Use /mnt/c paths", "WSL guard full:"],
      },
    )

    const wslService = createBaselineServiceSessions(workspace, SANITIZED_HOST.wslEnv)
    wslService.sessions.publish({ program: "claude-code", session: "s-wsl", namespace: "contract", value: { focus: { abilities: envFocus } } })
    const wslAnswer = await wslService.sessions.evaluate({
      program: "claude-code",
      session: "s-wsl",
      moments: ["prompt"],
      overrides: { prompt: "Check interop behavior", cwd: SANITIZED_HOST.cwd },
    })
    assertOrderedDeliveries(
      wslAnswer.deliveries,
      [
        { id: BASELINE_IDS.handbookRule, form: "full" },
        { id: BASELINE_IDS.wrongEnvHandbookRule, form: "full" },
        { id: BASELINE_IDS.wrongEnvDomainRule, form: "full" },
        { id: BASELINE_IDS.reminderRule, form: "full" },
        { id: BASELINE_IDS.wrongEnvMomentaryRule, form: "full" },
        { id: `skill:${BASELINE_IDS.wrongEnvSkill}:full`, form: "full" },
      ],
      {
        contextLabel: "ServiceSessions WSL includes WSL content",
        requiredSubstrings: ["WSL-only handbook", "WSL-only craft", "Use /mnt/c paths", "WSL guard full:"],
      },
    )
  } finally {
    workspace.cleanup()
  }
})

test("t-3c3699: request-only repeat suppression silences repeated turns for momentary instructions and both skill sources (SRQ-RIZ-047)", async () => {
  const workspace = materializeBaselineWorkspace()
  const service = await startBaselineServiceHarness(workspace)
  const engineHarness = await createBaselineEngineHarness(workspace)
  const session = SANITIZED_HOST.sessionId
  const deployContract = {
    phase: "working",
    isChatOnly: false,
    focus: { abilities: [...CORE_FOCUS] },
    requests: [],
    activeRequests: [{ meaning: "Deploy catalog release", expectedResult: "healthy deploy", phase: "working" }],
    settled: [],
    paths: [],
  }

  try {
    // Service path
    await service.publishContract("claude-code", session, deployContract)
    const turn1 = await service.postEvent("claude-code", session, ["prompt"], { prompt: "Work on step 1", cwd: SANITIZED_HOST.cwd })
    assertOrderedDeliveries(
      turn1.deliveries,
      [
        { id: BASELINE_IDS.handbookRule, form: "full" },
        { id: BASELINE_IDS.domainRule, form: "full" },
        { id: BASELINE_IDS.reminderRule, form: "full" },
        { id: BASELINE_IDS.requestOnlyMomentaryRule, form: "full" },
        { id: BASELINE_IDS.governedSkillRule, form: "full" },
        { id: BASELINE_IDS.registrySkillDelivery, form: "full" },
        { id: `skill:${BASELINE_IDS.domainAlwaysSkill}:full`, form: "full" },
      ],
      { contextLabel: "service request-only turn 1" },
    )

    // Subsequent turns with the same open request produce zero nudges or duplicates.
    for (const turnLabel of ["turn 2", "turn 3"]) {
      const repeat = await service.postEvent("claude-code", session, ["prompt"], { prompt: `Continue ${turnLabel}`, cwd: SANITIZED_HOST.cwd })
      assertOrderedDeliveries(repeat.deliveries, [], { contextLabel: `service request-only ${turnLabel} stays silent` })
    }

    // Compaction drops held text -> next prompt returns request-only momentary in full once again.
    await service.postEvent("claude-code", session, ["compaction"], { cwd: SANITIZED_HOST.cwd })
    const afterCompactPrompt = await service.postEvent("claude-code", session, ["prompt"], {
      prompt: "Continue after compaction",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedDeliveries(
      afterCompactPrompt.deliveries,
      [{ id: BASELINE_IDS.requestOnlyMomentaryRule, form: "full" }],
      { contextLabel: "service request-only returns in full after compaction" },
    )

    // Public engine path
    engineHarness.setContract(session, deployContract)
    engineHarness.setFocus(session, [...CORE_FOCUS])
    const engTurn1 = await engineHarness.step(session, "prompt", { text: "Work on step 1" }, { noteTurn: true })
    assert.ok(engTurn1.deliveries.some((d) => d.id === BASELINE_IDS.requestOnlyMomentaryRule && d.form === "full"))
    assert.ok(engTurn1.deliveries.some((d) => d.id === BASELINE_IDS.governedSkillRule && d.form === "full"))
    assert.ok(engTurn1.deliveries.some((d) => d.id === BASELINE_IDS.registrySkillOrigin && d.form === "full"))

    const engTurn2 = await engineHarness.step(session, "prompt", { text: "Continue turn 2" }, { noteTurn: true })
    assertOrderedDeliveries(engTurn2.deliveries, [], { contextLabel: "engine request-only turn 2 stays silent" })
  } finally {
    await service.close()
    workspace.cleanup()
  }
})

test("t-3c3699: idle skill removal prunes both registry and governed rizzplay skills symmetrically after an idle compaction (SRQ-RIZ-103)", async () => {
  const workspace = materializeBaselineWorkspace()
  const service = await startBaselineServiceHarness(workspace)
  const engineHarness = await createBaselineEngineHarness(workspace)
  const session = SANITIZED_HOST.sessionId

  const waitingSkillIds = (deliveries: readonly { id: string }[]) =>
    deliveries
      .map((d) => d.id)
      .filter((id) => id === BASELINE_IDS.governedSkillRule || id === BASELINE_IDS.registrySkillDelivery || id === BASELINE_IDS.registrySkillOrigin)

  try {
    // 1. Service path: both waiting skills activate -> survive compaction 1 -> pruned silently on compaction 2 -> reactivate on next match.
    await service.focusOn("claude-code", session, ...CORE_FOCUS)
    const trigger1 = await service.postEvent("claude-code", session, ["prompt"], { prompt: "Prepare deploy", cwd: SANITIZED_HOST.cwd })
    assert.deepEqual(waitingSkillIds(trigger1.deliveries), [BASELINE_IDS.governedSkillRule, BASELINE_IDS.registrySkillDelivery])

    const compact1 = await service.postEvent("claude-code", session, ["compaction"], { cwd: SANITIZED_HOST.cwd })
    assert.deepEqual(waitingSkillIds(compact1.deliveries), [BASELINE_IDS.governedSkillRule, BASELINE_IDS.registrySkillDelivery])

    await service.postEvent("claude-code", session, ["prompt"], { prompt: "Inspect unrelated layout", cwd: SANITIZED_HOST.cwd })
    const compact2 = await service.postEvent("claude-code", session, ["compaction"], { cwd: SANITIZED_HOST.cwd })
    assert.deepEqual(waitingSkillIds(compact2.deliveries), [], "both idle skills must leave on compaction 2")
    assert.deepEqual(compact2.withdrawals, [], "SRQ-RIZ-103: idle skill removal at compaction is silent")

    const afterPruneUnrelated = await service.postEvent("claude-code", session, ["prompt"], { prompt: "Still unrelated", cwd: SANITIZED_HOST.cwd })
    assert.deepEqual(waitingSkillIds(afterPruneUnrelated.deliveries), [])

    const reactivate = await service.postEvent("claude-code", session, ["prompt"], { prompt: "Now deploy again", cwd: SANITIZED_HOST.cwd })
    assert.deepEqual(waitingSkillIds(reactivate.deliveries), [BASELINE_IDS.governedSkillRule, BASELINE_IDS.registrySkillDelivery])

    // Focus pin keeps both skills across consecutive compactions without matches.
    const focusedSession = "ses-focus-pin"
    await service.focusOn("claude-code", focusedSession, ...CORE_FOCUS, `skill:${BASELINE_IDS.registrySkill}`, `skill:${BASELINE_IDS.governedSkill}`)
    await service.postEvent("claude-code", focusedSession, ["prompt"], { prompt: "Unrelated work", cwd: SANITIZED_HOST.cwd })
    for (const round of [1, 2]) {
      const comp = await service.postEvent("claude-code", focusedSession, ["compaction"], { cwd: SANITIZED_HOST.cwd })
      assert.deepEqual(waitingSkillIds(comp.deliveries), [BASELINE_IDS.governedSkillRule, BASELINE_IDS.registrySkillDelivery], `focus pin round ${round}`)
    }

    // Public engine path: governed rizzplay skill + registry skill both prune on compaction 2.
    engineHarness.setFocus(session, [...CORE_FOCUS])
    const eTrigger = await engineHarness.step(session, "prompt", { text: "Prepare deploy" }, { noteTurn: true })
    assert.deepEqual(waitingSkillIds(eTrigger.deliveries), [BASELINE_IDS.governedSkillRule, BASELINE_IDS.registrySkillOrigin])

    const eCompact1 = await engineHarness.step(session, "compaction", {})
    assert.deepEqual(waitingSkillIds(eCompact1.deliveries), [BASELINE_IDS.governedSkillRule, BASELINE_IDS.registrySkillOrigin])

    await engineHarness.step(session, "prompt", { text: "Unrelated work" }, { noteTurn: true })
    const eCompact2 = await engineHarness.step(session, "compaction", {})
    assert.deepEqual(waitingSkillIds(eCompact2.deliveries), [], "engine path prunes both idle skills on compaction 2")
    const engineTraceWithdraw = engineHarness.engine
      .getTrace(session)
      .find((entry) => entry.ruleId === BASELINE_IDS.governedSkillRule && entry.action === "withdrawn" && entry.reason === "compaction")
    assert.ok(engineTraceWithdraw, "engine trace records compaction withdrawal for idle governed rizzplay skill")
  } finally {
    await service.close()
    workspace.cleanup()
  }
})

test("t-3c3699: intentional source differences between registry skills and governed rizzplay skills", async () => {
  const workspace = materializeBaselineWorkspace()
  const service = await startBaselineServiceHarness(workspace)
  const session = "ses-source-diff"

  try {
    // S1 & S2: Governed rizzplay skill is tool-owned (available on trigger even when domain:release-craft is NOT focused),
    //          while registry skill is scope-owned (gated by domain:release-craft unless explicitly named by focus).
    await service.focusOn("claude-code", session, `target:${BASELINE_IDS.handbook}`)
    const onlyCatalog = await service.postEvent("claude-code", session, ["prompt"], {
      prompt: "Prepare deploy",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedDeliveries(
      onlyCatalog.deliveries,
      [
        { id: BASELINE_IDS.handbookRule, form: "full" },
        { id: BASELINE_IDS.reminderRule, form: "full" },
        { id: BASELINE_IDS.governedSkillRule, form: "full" },
      ],
      {
        contextLabel: "intentional source diff S1/S2: tool-owned rizzplay speaks without domain focus, domain-owned registry skill stays gated",
        forbiddenSubstrings: ["Verify staged artifacts, health probes"],
      },
    )

    // S3: Focusing domain:release-craft lists waiting registry skill in domain rules (SRQ-RIZ-004),
    //     while governed tool skills belong to tool:beacon and are not listed inside domain rules.
    const listSession = "ses-scope-list"
    await service.focusOn("claude-code", listSession, `domain:${BASELINE_IDS.domain}`)
    const domainPrompt = await service.postEvent("claude-code", listSession, ["prompt"], {
      prompt: "Check build hygiene",
      cwd: SANITIZED_HOST.cwd,
    })
    const domainRule = domainPrompt.deliveries.find((d) => d.id === BASELINE_IDS.domainRule)
    assert.ok(domainRule)
    assert.match(domainRule.text, /registry-deploy/)
    assert.match(domainRule.text, /you prepare a deployment/)
    assert.doesNotMatch(domainRule.text, /use-beacon/)
  } finally {
    await service.close()
    workspace.cleanup()
  }
})

test("t-3c3699: intentional host differences across Claude Code, OpenCode, Codex, and Antigravity", async () => {
  const workspace = materializeBaselineWorkspace({ enableSquirrelevant: true })
  const service = await startBaselineServiceHarness(workspace)

  try {
    // H1 & H4: Claude Code & OpenCode emit SRQ-HRN-101 context marks; focus drop emits terraform via reportActions fallback.
    for (const ide of ["claude-code", "opencode"] as const) {
      const sid = `ses-host-${ide}`
      await service.focusOn(ide, sid, ...CORE_FOCUS)
      const promptPayload =
        ide === "claude-code"
          ? { hook_event_name: "UserPromptSubmit", session_id: sid, prompt_id: "p1", prompt: "Inspect catalog", cwd: SANITIZED_HOST.cwd }
          : { kind: "prompt", payload: { sessionID: sid, messageID: "m1", prompt: { text: "Inspect catalog" } } }
      const first = await runBaselineIdeHook(service, ide, promptPayload)
      assertOrderedContextSections(
        first.renderedText,
        [
          { kind: "rizzstructions.handbook", origin: BASELINE_IDS.handbookRule },
          { kind: "rizzstructions.domain", origin: BASELINE_IDS.domainRule },
          { kind: "rizzstructions.reminder", origin: BASELINE_IDS.reminderRule },
          { kind: "rizzstructions.skill", origin: `skill:${BASELINE_IDS.domainAlwaysSkill}` },
        ],
        { contextLabel: `intentional host diff H1 (${ide} includes marks)` },
      )
      assert.deepEqual(first.uncarried, [])

      // Drop domain from focus -> host cannot natively withdraw, so reportActions speaks terraform.
      await service.focusOn(ide, sid, `target:${BASELINE_IDS.handbook}`)
      const toolPayload =
        ide === "claude-code"
          ? { hook_event_name: "PostToolUse", session_id: sid, prompt_id: "p1", tool_name: "Bash", tool_input: { command: "ls" }, tool_response: "ok", cwd: SANITIZED_HOST.cwd }
          : { kind: "tool.after", payload: { sessionID: sid, messageID: "m1", tool: "bash", input: { command: "ls" }, result: { output: "ok" } } }
      const dropped = await runBaselineIdeHook(service, ide, toolPayload)
      assert.match(dropped.renderedText, /\[terraform\]/, `${ide} withdraws dropped domain via terraform say fallback (H4)`)
      assert.deepEqual(dropped.uncarried, [])
    }

    // H1 & H2: Codex strips context marks and defers PostCompact (canSay: false) to the next speakable hook.
    const codexSession = "ses-host-codex"
    await service.focusOn("codex", codexSession, ...CORE_FOCUS)
    const codexPrompt = await runBaselineIdeHook(service, "codex", {
      hook_event_name: "UserPromptSubmit",
      session_id: codexSession,
      turn_id: "t1",
      cwd: SANITIZED_HOST.cwd,
      prompt: "Inspect catalog",
    })
    assert.match(codexPrompt.renderedText, /Catalog full rules:/)
    assert.doesNotMatch(codexPrompt.renderedText, /Informative note to all agents:/, "Codex strips context marks (H1)")

    const codexCompact = await runBaselineIdeHook(service, "codex", {
      hook_event_name: "PostCompact",
      session_id: codexSession,
    })
    assert.equal(codexCompact.renderedText, "", "Codex PostCompact is observe-only (H2)")
    assert.deepEqual(codexCompact.uncarried, [])

    const codexFlush = await runBaselineIdeHook(service, "codex", {
      hook_event_name: "PreToolUse",
      session_id: codexSession,
      turn_id: "t1",
      cwd: SANITIZED_HOST.cwd,
      tool_name: "Bash",
      tool_input: { command: "ls" },
    })
    assert.match(codexFlush.renderedText, /Catalog full rules:/, "Codex flushes deferred compaction recovery on next speakable hook (H2)")

    // H1 & H3: Antigravity strips context marks, observes PostToolUse silently (canSay: false), and flushes on next PreInvocation.
    const agSession = "ses-host-ag"
    await service.focusOn("antigravity", agSession, `target:${BASELINE_IDS.handbook}`)
    const agFirst = await runBaselineIdeHook(service, "antigravity", {
      hookEventName: "PreInvocation",
      conversationId: agSession,
      invocationNum: 0,
      lastUserInput: "Inspect catalog",
    })
    assert.match(agFirst.renderedText, /Catalog full rules:/)
    assert.doesNotMatch(agFirst.renderedText, /Informative note to all agents:/, "Antigravity strips context marks (H1)")

    await service.focusOn("antigravity", agSession, ...CORE_FOCUS)
    const agTool = await runBaselineIdeHook(service, "antigravity", {
      hookEventName: "PostToolUse",
      conversationId: agSession,
      toolCall: { name: "read_file", args: { Path: `${SANITIZED_HOST.cwd}/catalog/index.ts` } },
      result: "ok",
    })
    assert.equal(agTool.rawStdout.trim(), "", "Antigravity PostToolUse is observe-only (H3)")
    assert.deepEqual(agTool.uncarried, [])

    const agNext = await runBaselineIdeHook(service, "antigravity", {
      hookEventName: "PreInvocation",
      conversationId: agSession,
      invocationNum: 0,
      lastUserInput: "Continue work",
    })
    assert.match(agNext.renderedText, /Release craft rules:/, "Antigravity flushes mid-turn domain arrival on next PreInvocation (H3)")
  } finally {
    await service.close()
    workspace.cleanup()
  }
})

test(
  "t-3c3699 / t-6c37df: public engine observeOnly compaction defers idle skill pruning to the next speakable event",
  async () => {
    const workspace = materializeBaselineWorkspace()
    const engineHarness = await createBaselineEngineHarness(workspace)
    const session = SANITIZED_HOST.sessionId
    try {
      engineHarness.setFocus(session, [...CORE_FOCUS])
      await engineHarness.step(session, "prompt", { text: "Prepare deploy" }, { noteTurn: true })
      await engineHarness.step(session, "compaction", {})
      await engineHarness.step(session, "prompt", { text: "Unrelated work" }, { noteTurn: true })

      // Silent compaction followed by speakable tool.after should prune idle governed rizzplay skill.
      await engineHarness.step(session, "compaction", {}, { observeOnly: true })
      const recovery = await engineHarness.step(session, "tool.after", { tool: "bash", command: "ls", output: "ok" }, { noteTool: true })
      const ids = recovery.rawEngineDeliveries.map((d) => d.ruleId)
      assert.equal(
        ids.includes(BASELINE_IDS.governedSkillRule),
        false,
        "SRQ-RIZ-103: idle skill must not return after silent compaction + speakable recovery",
      )
    } finally {
      workspace.cleanup()
    }
  },
)

test(
  "t-3c3699 / t-6c37df: focus-named then triggered registry skill outside its domain stays retained symmetrically with governed rizzplay skill on focus move",
  async () => {
    const workspace = materializeBaselineWorkspace()
    const service = await startBaselineServiceHarness(workspace)
    const session = "ses-focus-move-parity"
    try {
      await service.focusOn("claude-code", session, `target:${BASELINE_IDS.handbook}`, `skill:${BASELINE_IDS.registrySkill}`, `skill:${BASELINE_IDS.governedSkill}`)
      await service.postEvent("claude-code", session, ["prompt"], { prompt: "Start session", cwd: SANITIZED_HOST.cwd })
      // Trigger matches both skills while both are focus-named.
      await service.postEvent("claude-code", session, ["post-tool"], {
        tool: "bash",
        command: "deployctl status",
        output: "ok",
        cwd: SANITIZED_HOST.cwd,
      })
      // Move focus away from the two skills.
      await service.focusOn("claude-code", session, `target:${BASELINE_IDS.handbook}`)
      const afterMove = await service.postEvent("claude-code", session, ["post-tool"], {
        tool: "bash",
        command: "ls",
        output: "ok",
        cwd: SANITIZED_HOST.cwd,
      })
      const withdrawnIds = afterMove.withdrawals.map((w) => (w.owner === "skills" ? `skill:${w.id}` : w.id))
      assert.deepEqual(
        withdrawnIds,
        [],
        "a skill whose trigger matched during the session should behave symmetrically across registry and rizzplay sources when focus moves",
      )
    } finally {
      await service.close()
      workspace.cleanup()
    }
  },
)
