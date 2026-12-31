import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { TargetRegistry } from "../src/index.js"
import { readSessionState } from "../src/tools/session-state.js"
import {
  BASELINE_IDS,
  materializeBaselineWorkspace,
  SANITIZED_HOST,
} from "./fixtures/baseline-playbook-fixture.js"
import {
  createBaselineEngineHarness,
  runBaselineIdeHook,
  startBaselineServiceHarness,
} from "./fixtures/baseline-runtime-fixture.js"
import {
  assertOrderedContextSections,
  assertOrderedDeliveries,
  extractOrderedContextSections,
} from "./fixtures/baseline-order-assertions.js"

/**
 * Full 10-step instruction lifecycle replay across all five instruction kinds (t-b10fb7):
 *   1. focus
 *   2. trigger
 *   3. unrelated step
 *   4. new user turn
 *   5. program prompt (SRQ-RIZ-085)
 *   6. changed wording (SRQ-RIZ-026)
 *   7. compaction on a silent event (SRQ-RIZ-067)
 *   8. next speakable event (SRQ-RIZ-067)
 *   9. restart (SRQ-RIZ-012)
 *  10. deletion (SRQ-RIZ-012, SRQ-RIZ-040)
 *
 * Covers registry skill, equivalent governed rizzplay skill, project handbook, general reminder,
 * and momentary conditional instruction through both the public engine and the HTTP service.
 * Expectations are derived strictly from SRQs and final hook semantics; known discrepancies are
 * marked with `{ todo: "KNOWN DISCREPANCY ..." }` and documented in `baseline-discrepancies.md`.
 */

const FORBIDDEN_UNFOCUSED_OR_INACTIVE = [
  "Muted note full:",
  "Disabled guard full:",
  "WSL-only handbook rules:",
  "WSL-only craft rules:",
  "Overflow craft rules:",
  "This disabled governed tool must never appear.",
] as const

const CORE_FOCUS = [`target:${BASELINE_IDS.handbook}`, `domain:${BASELINE_IDS.domain}`] as const

function rewriteRegistryReminderAndMomentary(
  workspace: ReturnType<typeof materializeBaselineWorkspace>,
  reminderFull: string,
  momentaryFull: string,
): void {
  const registry = JSON.parse(readFileSync(join(workspace.playbookDir, "targets.json"), "utf8")) as TargetRegistry
  const updated: TargetRegistry = {
    ...registry,
    general: {
      ...registry.general,
      reminders: (registry.general?.reminders ?? []).map((item) =>
        item.id === BASELINE_IDS.reminder ? { ...item, forms: { ...item.forms, full: reminderFull } } : item,
      ),
    },
    targets: {
      ...registry.targets,
      [BASELINE_IDS.handbook]: {
        ...registry.targets![BASELINE_IDS.handbook]!,
        scopes: {
          ...registry.targets![BASELINE_IDS.handbook]!.scopes,
          develop: {
            ...registry.targets![BASELINE_IDS.handbook]!.scopes!.develop!,
            conditionalInstructions: (registry.targets![BASELINE_IDS.handbook]!.scopes!.develop!.conditionalInstructions ?? []).map(
              (ci) => (ci.id === BASELINE_IDS.momentary ? { ...ci, forms: { ...ci.forms, full: momentaryFull } } : ci),
            ),
          },
        },
      },
    },
  }
  workspace.rewritePlaybook("targets.json", `${JSON.stringify(updated, null, 2)}\n`)
}

test("t-b10fb7: service lifecycle replay covers all 10 steps for all five instruction kinds in exact order", async () => {
  const workspace = materializeBaselineWorkspace()
  const harness = await startBaselineServiceHarness(workspace)
  const session = SANITIZED_HOST.sessionId

  try {
    // 1. FOCUS: select handbook + release-craft domain; waiting skills & momentary stay quiet.
    await harness.focusOn("claude-code", session, ...CORE_FOCUS)
    const step1 = await harness.postEvent("claude-code", session, ["prompt"], {
      prompt: "Inspect catalog architecture",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedDeliveries(
      step1.deliveries,
      [
        { id: BASELINE_IDS.handbookRule, form: "full" },
        { id: BASELINE_IDS.domainRule, form: "full" },
        { id: BASELINE_IDS.reminderRule, form: "full" },
        { id: `skill:${BASELINE_IDS.domainAlwaysSkill}:full`, form: "full" },
      ],
      {
        contextLabel: "service step 1 (focus)",
        requiredSubstrings: [
          "Catalog full rules:",
          "Release craft rules:",
          "Steady checks full:",
          "Tag builds only from clean commits.",
          BASELINE_IDS.registrySkill,
        ],
        forbiddenSubstrings: [
          ...FORBIDDEN_UNFOCUSED_OR_INACTIVE,
          "Verify staged artifacts, health probes",
          "Verify beacon rollout flags",
          "Check migration full:",
          "Release freeze full:",
        ],
      },
    )

    // 2. TRIGGER: activate registry skill, equivalent governed rizzplay skill, and momentary instruction.
    const step2 = await harness.postEvent("claude-code", session, ["post-tool"], {
      tool: "bash",
      command: "deployctl status && migrate up",
      output: "ready",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedDeliveries(
      step2.deliveries,
      [
        { id: BASELINE_IDS.momentaryRule, form: "full" },
        { id: BASELINE_IDS.governedSkillRule, form: "full" },
        { id: BASELINE_IDS.registrySkillDelivery, form: "full" },
      ],
      {
        contextLabel: "service step 2 (trigger)",
        requiredSubstrings: [
          "Check migration full:",
          "**Follow-up action:** Verify the migration rollback script before applying.",
          "Verify beacon rollout flags",
          "Verify staged artifacts, health probes",
        ],
        forbiddenSubstrings: [
          ...FORBIDDEN_UNFOCUSED_OR_INACTIVE,
          "Catalog full rules:",
          "Steady checks full:",
          "Tag builds only from clean commits.",
        ],
      },
    )

    // 3. UNRELATED STEP: all five instruction kinds stay silent, and same-turn re-trigger stays silent.
    const step3 = await harness.postEvent("claude-code", session, ["post-tool"], {
      tool: "bash",
      command: "ls -la",
      output: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedDeliveries(step3.deliveries, [], { contextLabel: "service step 3 (unrelated step)" })
    assert.deepEqual(step3.withdrawals, [], "momentary step-end closes silently without withdrawal terraform")

    const sameTurnRetrigger = await harness.postEvent("claude-code", session, ["post-tool"], {
      tool: "bash",
      command: "migrate status",
      output: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedDeliveries(sameTurnRetrigger.deliveries, [], {
      contextLabel: "service step 3b (same-turn re-trigger suppressed by SRQ-RIZ-047)",
    })

    // 4. NEW USER TURN: held items stay silent; re-triggering momentary emits nudge once per turn.
    const step4Prompt = await harness.postEvent("claude-code", session, ["prompt"], {
      prompt: "Continue verifying the migration",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedDeliveries(step4Prompt.deliveries, [], { contextLabel: "service step 4a (new user turn)" })

    const step4Nudge = await harness.postEvent("claude-code", session, ["post-tool"], {
      tool: "bash",
      command: "migrate status",
      output: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedDeliveries(
      step4Nudge.deliveries,
      [{ id: BASELINE_IDS.momentaryRule, form: "nudge" }],
      {
        contextLabel: "service step 4b (new-turn momentary nudge)",
        requiredSubstrings: ["Check migration nudge:"],
        forbiddenSubstrings: [
          ...FORBIDDEN_UNFOCUSED_OR_INACTIVE,
          "Check migration full:",
          "Catalog full rules:",
          "Steady checks full:",
          "Verify staged artifacts",
          "Verify beacon rollout flags",
        ],
      },
    )
    const nudgeSections = extractOrderedContextSections(step4Nudge.deliveries[0]!.text)
    assert.equal(nudgeSections[0]!.origin, `${BASELINE_IDS.momentaryRule}:nudge`)

    const step4SecondNudge = await harness.postEvent("claude-code", session, ["post-tool"], {
      tool: "bash",
      command: "migrate status",
      output: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedDeliveries(step4SecondNudge.deliveries, [], {
      contextLabel: "service step 4c (second nudge in same turn suppressed)",
    })

    // 5. PROGRAM PROMPT (SRQ-RIZ-085 via real IDE hook boundary): silent on program notification,
    //    preserves turnKey and stored prompt, delivers newly due waiting reminder at next tool call.
    const hookPrompt = await runBaselineIdeHook(harness, "claude-code", {
      hook_event_name: "UserPromptSubmit",
      session_id: session,
      prompt_id: `${SANITIZED_HOST.promptIdPrefix}-turn5`,
      prompt: "Check pending release work",
      cwd: SANITIZED_HOST.cwd,
    })
    assert.equal(hookPrompt.renderedText, "", "all held texts stay silent on user hook turn")

    await harness.focusOn("claude-code", session, ...CORE_FOCUS, `reminder:${BASELINE_IDS.waitingReminder}`)
    const programNotif = await runBaselineIdeHook(harness, "claude-code", {
      hook_event_name: "UserPromptSubmit",
      session_id: session,
      prompt_id: `${SANITIZED_HOST.promptIdPrefix}-program-notif`,
      prompt: "<task-notification><task-id>bg-1</task-id><status>completed</status></task-notification>",
      cwd: SANITIZED_HOST.cwd,
    })
    assert.equal(programNotif.rawStdout.trim(), "", "SRQ-RIZ-085: program prompt after user prompt emits no text")
    const stateAfterProgram = readSessionState("claude-code", session, harness.env)
    assert.equal(stateAfterProgram.turnKey, `${SANITIZED_HOST.promptIdPrefix}-turn5`)
    assert.equal(stateAfterProgram.prompt, "Check pending release work")

    const afterProgramTool = await runBaselineIdeHook(harness, "claude-code", {
      hook_event_name: "PostToolUse",
      session_id: session,
      prompt_id: `${SANITIZED_HOST.promptIdPrefix}-program-notif`,
      tool_name: "Read",
      tool_input: { file_path: `${SANITIZED_HOST.cwd}/catalog/index.ts` },
      tool_response: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedContextSections(
      afterProgramTool.renderedText,
      [{ kind: "rizzstructions.reminder", origin: BASELINE_IDS.waitingReminderRule }],
      {
        contextLabel: "service step 5 (due text arrives at next speakable tool call after program prompt)",
        requiredSubstrings: ["Release freeze full:"],
        forbiddenSubstrings: [...FORBIDDEN_UNFOCUSED_OR_INACTIVE, "Catalog full rules:", "Steady checks full:"],
      },
    )

    // 6. CHANGED WORDING: update full text of all five instruction kinds; unchanged scopes stay quiet.
    workspace.rewritePlaybook(
      `targets/${BASELINE_IDS.handbook}/AGENTS.md`,
      "# Catalog Handbook v2\nCatalog revised rules v2: enforce zero-downtime migration checks.\n",
    )
    workspace.rewritePlaybook(
      `domains/${BASELINE_IDS.domain}/skills/${BASELINE_IDS.registrySkill}/SKILL.md`,
      `---\nname: ${BASELINE_IDS.registrySkill}\ndescription: Registry deployment checklist v2\n---\n# Registry Deploy Checklist v2\nRevised registry deploy steps v2.\n`,
    )
    workspace.rewriteBeaconDeck(
      "slices/overview.md",
      "# Beacon Deploy Skill v2\nRevised beacon deploy steps v2.\n",
    )
    rewriteRegistryReminderAndMomentary(
      workspace,
      "Steady checks full v2: keep every revised baseline step deterministic.",
      "Check migration full v2: verify revised forward and rollback SQL steps.",
    )

    const step6Immediate = await harness.postEvent("claude-code", session, ["post-tool"], {
      tool: "bash",
      command: "ls",
      output: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedDeliveries(
      step6Immediate.deliveries,
      [
        { id: BASELINE_IDS.handbookRule, form: "full" },
        { id: BASELINE_IDS.reminderRule, form: "full" },
        { id: BASELINE_IDS.governedSkillRule, form: "full" },
        { id: BASELINE_IDS.registrySkillDelivery, form: "full" },
      ],
      {
        contextLabel: "service step 6a (changed wording delivers updated non-momentary kinds in full)",
        requiredSubstrings: [
          "Catalog revised rules v2:",
          "Steady checks full v2:",
          "Revised beacon deploy steps v2.",
          "Revised registry deploy steps v2.",
        ],
        forbiddenSubstrings: [
          ...FORBIDDEN_UNFOCUSED_OR_INACTIVE,
          "Release craft rules:",
          "Tag builds only from clean commits.",
          "Check migration full v2:",
        ],
      },
    )

    const step6Momentary = await harness.postEvent("claude-code", session, ["post-tool"], {
      tool: "bash",
      command: "migrate verify",
      output: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedDeliveries(
      step6Momentary.deliveries,
      [{ id: BASELINE_IDS.momentaryRule, form: "full" }],
      {
        contextLabel: "service step 6b (changed momentary wording delivers full on next trigger)",
        requiredSubstrings: ["Check migration full v2:"],
        forbiddenSubstrings: [...FORBIDDEN_UNFOCUSED_OR_INACTIVE, "Check migration nudge:"],
      },
    )

    // 7. COMPACTION ON A SILENT EVENT (observeOnly: true): delivers nothing immediately.
    const step7SilentCompact = await harness.postEvent(
      "claude-code",
      session,
      ["compaction"],
      { cwd: SANITIZED_HOST.cwd },
      { observeOnly: true },
    )
    assertOrderedDeliveries(step7SilentCompact.deliveries, [], {
      contextLabel: "service step 7 (silent compaction)",
    })
    assert.deepEqual(step7SilentCompact.withdrawals, [])

    // 8. NEXT SPEAKABLE EVENT: every active non-momentary instruction returns in full; momentary waits.
    const step8Recover = await harness.postEvent("claude-code", session, ["post-tool"], {
      tool: "bash",
      command: "ls",
      output: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedDeliveries(
      step8Recover.deliveries,
      [
        { id: BASELINE_IDS.handbookRule, form: "full" },
        { id: BASELINE_IDS.domainRule, form: "full" },
        { id: BASELINE_IDS.reminderRule, form: "full" },
        { id: BASELINE_IDS.governedSkillRule, form: "full" },
        { id: BASELINE_IDS.registrySkillDelivery, form: "full" },
        { id: `skill:${BASELINE_IDS.domainAlwaysSkill}:full`, form: "full" },
        { id: BASELINE_IDS.waitingReminderRule, form: "full" },
      ],
      {
        contextLabel: "service step 8a (post-compaction speakable recovery)",
        requiredSubstrings: [
          "Catalog revised rules v2:",
          "Release craft rules:",
          "Steady checks full v2:",
          "Revised beacon deploy steps v2.",
          "Revised registry deploy steps v2.",
          "Tag builds only from clean commits.",
          "Release freeze full:",
        ],
        forbiddenSubstrings: [...FORBIDDEN_UNFOCUSED_OR_INACTIVE, "Check migration full v2:", "Check migration nudge:"],
      },
    )

    const step8MomentaryReturn = await harness.postEvent("claude-code", session, ["post-tool"], {
      tool: "bash",
      command: "migrate apply",
      output: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedDeliveries(
      step8MomentaryReturn.deliveries,
      [{ id: BASELINE_IDS.momentaryRule, form: "full" }],
      {
        contextLabel: "service step 8b (momentary returns in full after compaction when re-triggered)",
        requiredSubstrings: ["Check migration full v2:"],
      },
    )

    // 9. RESTART: persisted memory & contract restore held state with zero duplicate deliveries.
    await harness.restart()
    const step9AfterRestart = await harness.postEvent("claude-code", session, ["post-tool"], {
      tool: "bash",
      command: "ls",
      output: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedDeliveries(step9AfterRestart.deliveries, [], {
      contextLabel: "service step 9a (post-restart silence on held instructions)",
    })

    await harness.postEvent("claude-code", session, ["prompt"], { prompt: "Next turn after restart", cwd: SANITIZED_HOST.cwd })
    const step9NudgeAfterRestart = await harness.postEvent("claude-code", session, ["post-tool"], {
      tool: "bash",
      command: "migrate check",
      output: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedDeliveries(
      step9NudgeAfterRestart.deliveries,
      [{ id: BASELINE_IDS.momentaryRule, form: "nudge" }],
      { contextLabel: "service step 9b (momentary held hash survives restart and nudges)" },
    )

    // 10. DELETION: session-deleted forgets all memory/contracts; a restarted session starts fresh.
    await harness.postEvent("claude-code", session, ["session-deleted"], { cwd: SANITIZED_HOST.cwd })
    await harness.restart()
    await harness.focusOn("claude-code", session, ...CORE_FOCUS)
    const step10Fresh = await harness.postEvent("claude-code", session, ["prompt"], {
      prompt: "Fresh session after deletion",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedDeliveries(
      step10Fresh.deliveries,
      [
        { id: BASELINE_IDS.handbookRule, form: "full" },
        { id: BASELINE_IDS.domainRule, form: "full" },
        { id: BASELINE_IDS.reminderRule, form: "full" },
        { id: `skill:${BASELINE_IDS.domainAlwaysSkill}:full`, form: "full" },
      ],
      {
        contextLabel: "service step 10 (fresh session after deletion)",
        forbiddenSubstrings: [
          ...FORBIDDEN_UNFOCUSED_OR_INACTIVE,
          "Revised registry deploy steps v2.",
          "Revised beacon deploy steps v2.",
          "Release freeze full:",
          "Check migration full v2:",
        ],
      },
    )
  } finally {
    await harness.close()
    workspace.cleanup()
  }
})

test("t-b10fb7: public engine lifecycle replay covers focus, trigger, unrelated, new turn, changed wording, silent compaction, recovery, restart, and deletion", async () => {
  const workspace = materializeBaselineWorkspace()
  const engineHarness = await createBaselineEngineHarness(workspace)
  const session = SANITIZED_HOST.sessionId

  try {
    // 1. FOCUS
    engineHarness.setFocus(session, [...CORE_FOCUS])
    const step1 = await engineHarness.step(session, "prompt", { text: "Inspect catalog architecture" }, { noteTurn: true })
    assertOrderedDeliveries(
      step1.deliveries,
      [
        { id: BASELINE_IDS.handbookRule, form: "full" },
        { id: BASELINE_IDS.domainRule, form: "full" },
        { id: BASELINE_IDS.reminderRule, form: "full" },
        { id: `skill:${BASELINE_IDS.domainAlwaysSkill}`, form: "full" },
      ],
      {
        contextLabel: "engine step 1 (focus)",
        requiredSubstrings: ["Catalog full rules:", "Release craft rules:", "Steady checks full:"],
        forbiddenSubstrings: [
          ...FORBIDDEN_UNFOCUSED_OR_INACTIVE,
          "Verify staged artifacts, health probes",
          "Verify beacon rollout flags",
          "Check migration full:",
        ],
      },
    )

    // 2. TRIGGER
    const step2 = await engineHarness.step(
      session,
      "tool.after",
      { tool: "bash", command: "deployctl status && migrate up", output: "ready" },
      { noteTool: true },
    )
    assertOrderedDeliveries(
      step2.deliveries,
      [
        { id: BASELINE_IDS.momentaryRule, form: "full" },
        { id: BASELINE_IDS.governedSkillRule, form: "full" },
        { id: BASELINE_IDS.registrySkillOrigin, form: "full" },
      ],
      {
        contextLabel: "engine step 2 (trigger)",
        requiredSubstrings: [
          "Check migration full:",
          "**Follow-up action:** Verify the migration rollback script before applying.",
          "Verify beacon rollout flags",
          "Verify staged artifacts, health probes",
        ],
        forbiddenSubstrings: [...FORBIDDEN_UNFOCUSED_OR_INACTIVE, "Catalog full rules:", "Steady checks full:"],
      },
    )

    // 3. UNRELATED STEP
    const step3 = await engineHarness.step(session, "tool.after", { tool: "bash", command: "ls", output: "ok" }, { noteTool: true })
    assertOrderedDeliveries(step3.deliveries, [], { contextLabel: "engine step 3 (unrelated step)" })

    // 4. NEW USER TURN + RE-TRIGGER
    const step4Prompt = await engineHarness.step(session, "prompt", { text: "Continue verifying" }, { noteTurn: true })
    assertOrderedDeliveries(step4Prompt.deliveries, [], { contextLabel: "engine step 4a (new user turn)" })

    const step4Nudge = await engineHarness.step(
      session,
      "tool.after",
      { tool: "bash", command: "migrate status", output: "ok" },
      { noteTool: true },
    )
    assertOrderedDeliveries(step4Nudge.deliveries, [{ id: BASELINE_IDS.momentaryRule, form: "nudge" }], {
      contextLabel: "engine step 4b (momentary nudge on new turn)",
      requiredSubstrings: ["Check migration nudge:"],
      forbiddenSubstrings: ["Check migration full:"],
    })

    // 6. CHANGED WORDING (step 5 program-prompt suppression does not exist in public engine; documented in discrepancies)
    workspace.rewritePlaybook(
      `targets/${BASELINE_IDS.handbook}/AGENTS.md`,
      "# Catalog Handbook v2\nCatalog revised rules v2.\n",
    )
    workspace.rewritePlaybook(
      `domains/${BASELINE_IDS.domain}/skills/${BASELINE_IDS.registrySkill}/SKILL.md`,
      `---\nname: ${BASELINE_IDS.registrySkill}\ndescription: Registry deploy v2\n---\nRevised registry deploy v2.\n`,
    )
    workspace.rewriteBeaconDeck("slices/overview.md", "# Beacon Deploy v2\nRevised beacon deploy v2.\n")
    rewriteRegistryReminderAndMomentary(workspace, "Steady checks full v2.", "Check migration full v2.")
    await engineHarness.reloadRules()

    const step6 = await engineHarness.step(session, "tool.after", { tool: "bash", command: "ls", output: "ok" }, { noteTool: true })
    assertOrderedDeliveries(
      step6.deliveries,
      [
        { id: BASELINE_IDS.handbookRule, form: "full" },
        { id: BASELINE_IDS.reminderRule, form: "full" },
        { id: BASELINE_IDS.governedSkillRule, form: "full" },
        { id: BASELINE_IDS.registrySkillOrigin, form: "full" },
      ],
      {
        contextLabel: "engine step 6a (changed wording)",
        requiredSubstrings: ["Catalog revised rules v2.", "Steady checks full v2.", "Revised beacon deploy v2.", "Revised registry deploy v2."],
        forbiddenSubstrings: ["Release craft rules:", "Check migration full v2."],
      },
    )

    // 7. COMPACTION ON A SILENT EVENT (observeOnly: true) -> returns empty.
    const step7 = await engineHarness.step(session, "compaction", {}, { observeOnly: true })
    assertOrderedDeliveries(step7.deliveries, [], { contextLabel: "engine step 7 (silent compaction)" })

    // 8. NEXT SPEAKABLE EVENT (unified engine recovers ALL active rules, governed skills, and registry skills)
    const step8Engine = await engineHarness.step(session, "tool.after", { tool: "bash", command: "ls", output: "ok" }, { noteTool: true })
    assertOrderedDeliveries(
      step8Engine.rawEngineDeliveries.map((d) => ({ id: d.ruleId, form: d.form, text: d.text })),
      [
        { id: BASELINE_IDS.handbookRule, form: "full" },
        { id: BASELINE_IDS.domainRule, form: "full" },
        { id: BASELINE_IDS.reminderRule, form: "full" },
        { id: BASELINE_IDS.governedSkillRule, form: "full" },
        { id: BASELINE_IDS.registrySkillOrigin, form: "full" },
        { id: `skill:${BASELINE_IDS.domainAlwaysSkill}`, form: "full" },
      ],
      {
        contextLabel: "engine step 8 (speakable recovery of all active rules and skills after silent compaction)",
        forbiddenSubstrings: ["Check migration full v2.", "Check migration nudge:"],
      },
    )

    // 9. RESTART via exportSessions/importSessions: zero duplicate deliveries.
    await engineHarness.restart()
    const step9 = await engineHarness.step(session, "tool.after", { tool: "bash", command: "ls", output: "ok" }, { noteTool: true })
    assertOrderedDeliveries(step9.deliveries, [], { contextLabel: "engine step 9 (post-restart silence)" })

    // 10. DELETION: clearSession forgets state; re-focusing delivers fresh initial set.
    engineHarness.deleteSession(session)
    engineHarness.setFocus(session, [...CORE_FOCUS])
    const step10 = await engineHarness.step(session, "prompt", { text: "Fresh engine session" }, { noteTurn: true })
    assertOrderedDeliveries(
      step10.deliveries,
      [
        { id: BASELINE_IDS.handbookRule, form: "full" },
        { id: BASELINE_IDS.domainRule, form: "full" },
        { id: BASELINE_IDS.reminderRule, form: "full" },
        { id: `skill:${BASELINE_IDS.domainAlwaysSkill}`, form: "full" },
      ],
      {
        contextLabel: "engine step 10 (fresh after deletion)",
        forbiddenSubstrings: ["Revised registry deploy v2.", "Revised beacon deploy v2.", "Check migration full v2."],
      },
    )
  } finally {
    workspace.cleanup()
  }
})

test("t-b10fb7 / t-ca78bf: changing only a governed rizzdeck file without editing targets.json refreshes live in a running service", async () => {
  const workspace = materializeBaselineWorkspace()
  const harness = await startBaselineServiceHarness(workspace)
  const session = SANITIZED_HOST.sessionId
  try {
    await harness.focusOn("claude-code", session, ...CORE_FOCUS)
    await harness.postEvent("claude-code", session, ["prompt"], { prompt: "Prepare deploy", cwd: SANITIZED_HOST.cwd })

    // Rewrite ONLY the governed rizzdeck slice without touching targets.json.
    workspace.rewriteBeaconDeck("slices/overview.md", "# Beacon Deploy Solo Edit\nSolo deck revision v3.\n")
    const next = await harness.postEvent("claude-code", session, ["post-tool"], {
      tool: "bash",
      command: "ls",
      output: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedDeliveries(
      next.deliveries,
      [{ id: BASELINE_IDS.governedSkillRule, form: "full" }],
      {
        contextLabel: "SRQ-RIZ-026 solo rizzdeck edit refresh",
        requiredSubstrings: ["Solo deck revision v3."],
      },
    )
  } finally {
    await harness.close()
    workspace.cleanup()
  }
})

test(
  "t-b10fb7 / t-6c37df: session-deleted drops state silently without emitting partial skill-only withdrawal terraforms",
  async () => {
    const workspace = materializeBaselineWorkspace()
    const harness = await startBaselineServiceHarness(workspace)
    const session = SANITIZED_HOST.sessionId
    try {
      await harness.focusOn("claude-code", session, ...CORE_FOCUS)
      await harness.postEvent("claude-code", session, ["prompt"], { prompt: "Prepare deploy", cwd: SANITIZED_HOST.cwd })
      const deleted = await harness.postEvent("claude-code", session, ["session-deleted"], { cwd: SANITIZED_HOST.cwd })
      assert.deepEqual(deleted.deliveries, [], "a deleted session has no live transcript and should not emit skill withdrawal deliveries")
      assert.deepEqual(deleted.withdrawals, [], "a deleted session should not emit partial skill-only withdrawals")
    } finally {
      await harness.close()
      workspace.cleanup()
    }
  },
)

test("t-b10fb7 / t-ca78bf: governed rizzplay skills emit section kind rizzstructions.skill", async () => {
  const workspace = materializeBaselineWorkspace()
  const harness = await startBaselineServiceHarness(workspace)
  const session = SANITIZED_HOST.sessionId
  try {
    await harness.focusOn("claude-code", session, ...CORE_FOCUS)
    const answer = await harness.postEvent("claude-code", session, ["prompt"], {
      prompt: "Prepare deploy",
      cwd: SANITIZED_HOST.cwd,
    })
    const governedDelivery = answer.deliveries.find((d) => d.id === BASELINE_IDS.governedSkillRule)
    assert.ok(governedDelivery, "governed rizzplay skill should be delivered")
    const sections = extractOrderedContextSections(governedDelivery.text)
    assert.equal(sections[0]!.kind, "rizzstructions.skill", "SRQ-HRN-101 / context.md: a skill must use kind rizzstructions.skill")
  } finally {
    await harness.close()
    workspace.cleanup()
  }
})
