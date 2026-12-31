import test from "node:test"
import assert from "node:assert/strict"
import { ROOM_AT_PROMPT, ROOM_AT_TOOL_CALL } from "../src/tools/fill-message.js"
import {
  BASELINE_IDS,
  materializeBaselineWorkspace,
  OVERFLOW_SKILL_IDS,
  SANITIZED_HOST,
} from "./fixtures/baseline-playbook-fixture.js"
import {
  runBaselineIdeHook,
  startBaselineServiceHarness,
} from "./fixtures/baseline-runtime-fixture.js"
import {
  assertOrderedContextSections,
  compareIdeStepsWithHistory,
  extractOrderedContextSections,
  inferFormOfSection,
} from "./fixtures/baseline-order-assertions.js"

/**
 * Independent comparison of real `ide-adapter` final hook output against persisted service
 * `HistoryStore` records under both SRQ-RIZ-037 byte limits (7,500 B at prompt, 9,500 B at
 * tool call), including deferred-section spillover and brief-with-file downgrade (t-b12f3d).
 *
 * Production code is untouched. Observed mismatches between actual IDE hook output and service
 * history are captured as SRQ-compliant `KNOWN DISCREPANCY` todo cases and documented in
 * `test/baseline-discrepancies.md` with exact reproducible commands.
 */

const CROWDED_FOCUS = [
  `target:${BASELINE_IDS.handbook}`,
  `domain:${BASELINE_IDS.domain}`,
  `domain:${BASELINE_IDS.overflowDomain}`,
] as const

test("t-b12f3d: non-overflow lifecycle steps through real Claude Code adapter match service history 1-to-1", async () => {
  const workspace = materializeBaselineWorkspace({ enableSquirrelevant: true })
  const service = await startBaselineServiceHarness(workspace)
  const session = "ses-ide-clean-match"

  try {
    await service.focusOn("claude-code", session, `target:${BASELINE_IDS.handbook}`, `domain:${BASELINE_IDS.domain}`)

    const step1 = await runBaselineIdeHook(service, "claude-code", {
      hook_event_name: "UserPromptSubmit",
      session_id: session,
      prompt_id: "p-clean-1",
      prompt: "Inspect catalog",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedContextSections(
      step1.renderedText,
      [
        { kind: "rizzstructions.handbook", origin: BASELINE_IDS.handbookRule },
        { kind: "rizzstructions.domain", origin: BASELINE_IDS.domainRule },
        { kind: "rizzstructions.reminder", origin: BASELINE_IDS.reminderRule },
        { kind: "rizzstructions.skill", origin: `skill:${BASELINE_IDS.domainAlwaysSkill}` },
      ],
      { contextLabel: "clean prompt <= 7,500 B", maxBytes: ROOM_AT_PROMPT },
    )

    const step2 = await runBaselineIdeHook(service, "claude-code", {
      hook_event_name: "PostToolUse",
      session_id: session,
      prompt_id: "p-clean-1",
      tool_name: "Bash",
      tool_input: { command: "deployctl status && migrate up" },
      tool_response: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedContextSections(
      step2.renderedText,
      [
        { origin: BASELINE_IDS.momentaryRule },
        { origin: BASELINE_IDS.governedSkillRule },
        { kind: "rizzstructions.skill", origin: BASELINE_IDS.registrySkillOrigin },
      ],
      { contextLabel: "clean trigger tool.after <= 9,500 B", maxBytes: ROOM_AT_TOOL_CALL },
    )

    const step3 = await runBaselineIdeHook(service, "claude-code", {
      hook_event_name: "UserPromptSubmit",
      session_id: session,
      prompt_id: "p-clean-2",
      prompt: "Second turn",
      cwd: SANITIZED_HOST.cwd,
    })
    assert.equal(step3.renderedText, "")

    const step4 = await runBaselineIdeHook(service, "claude-code", {
      hook_event_name: "PostToolUse",
      session_id: session,
      prompt_id: "p-clean-2",
      tool_name: "Bash",
      tool_input: { command: "migrate status" },
      tool_response: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    assertOrderedContextSections(
      step4.renderedText,
      [{ kind: "rizzstructions.instruction", origin: `${BASELINE_IDS.momentaryRule}:nudge` }],
      { contextLabel: "clean nudge tool.after <= 9,500 B", maxBytes: ROOM_AT_TOOL_CALL },
    )

    const history = service.readHistory("claude-code", session, true)
    const comparisons = compareIdeStepsWithHistory(
      [
        { moment: "prompt", renderedText: step1.renderedText },
        { moment: "post-tool", renderedText: step2.renderedText },
        { moment: "prompt", renderedText: step3.renderedText },
        { moment: "post-tool", renderedText: step4.renderedText },
      ],
      history,
    )
    assert.equal(comparisons.length, 4)
    for (const cmp of comparisons) {
      assert.deepEqual(cmp.missingFromIde, [], `step ${cmp.stepIndex} (${cmp.moment}) missingFromIde`)
      assert.deepEqual(cmp.missingFromHistory, [], `step ${cmp.stepIndex} (${cmp.moment}) missingFromHistory`)
      assert.deepEqual(cmp.formMismatches, [], `step ${cmp.stepIndex} (${cmp.moment}) formMismatches`)
    }
  } finally {
    await service.close()
    workspace.cleanup()
  }
})

test("t-b12f3d: crowded playbook obeys 7,500 B prompt limit, defers overflow sections, and flushes them in order across subsequent tool calls", async () => {
  const workspace = materializeBaselineWorkspace({ enableSquirrelevant: true })
  const service = await startBaselineServiceHarness(workspace)
  const session = "ses-ide-prompt-limit"

  try {
    await service.focusOn("claude-code", session, ...CROWDED_FOCUS)

    // Step 1: UserPromptSubmit under 7,500 B limit.
    const promptOut = await runBaselineIdeHook(service, "claude-code", {
      hook_event_name: "UserPromptSubmit",
      session_id: session,
      prompt_id: "p-crowd-1",
      prompt: "Inspect crowded catalog workspace",
      cwd: SANITIZED_HOST.cwd,
    })
    assert.deepEqual(promptOut.uncarried, [])
    const promptBytes = Buffer.byteLength(promptOut.renderedText, "utf8")
    assert.ok(promptBytes > 0 && promptBytes <= ROOM_AT_PROMPT, `prompt output ${promptBytes} B must be within ${ROOM_AT_PROMPT} B`)
    const promptSections = extractOrderedContextSections(promptOut.renderedText)

    // All high-priority scopes & reminder fit first; lower-priority overflow skills spill over.
    const expectedAllOrigins = [
      BASELINE_IDS.handbookRule,
      BASELINE_IDS.domainRule,
      BASELINE_IDS.overflowDomainRule,
      BASELINE_IDS.reminderRule,
      ...OVERFLOW_SKILL_IDS.map((id) => `skill:${id}`),
      `skill:${BASELINE_IDS.domainAlwaysSkill}`,
    ]
    assert.ok(
      promptSections.length < expectedAllOrigins.length,
      `expected deferred section(s) under ${ROOM_AT_PROMPT} B prompt limit, got all ${promptSections.length}`,
    )

    // Steps 2..N: flush deferred sections via PostToolUse (9,500 B limit).
    const emittedOrigins = [...promptSections.map((s) => s.origin)]
    let flushSteps = 0
    while (emittedOrigins.length < expectedAllOrigins.length && flushSteps < 5) {
      flushSteps += 1
      const toolOut = await runBaselineIdeHook(service, "claude-code", {
        hook_event_name: "PostToolUse",
        session_id: session,
        prompt_id: "p-crowd-1",
        tool_name: "Bash",
        tool_input: { command: `echo step-${flushSteps}` },
        tool_response: "ok",
        cwd: SANITIZED_HOST.cwd,
      })
      assert.deepEqual(toolOut.uncarried, [])
      const toolBytes = Buffer.byteLength(toolOut.renderedText, "utf8")
      assert.ok(toolBytes <= ROOM_AT_TOOL_CALL, `tool flush #${flushSteps} (${toolBytes} B) exceeds ${ROOM_AT_TOOL_CALL} B`)
      if (toolOut.renderedText.trim()) {
        const flushed = extractOrderedContextSections(toolOut.renderedText)
        emittedOrigins.push(...flushed.map((s) => s.origin))
      }
    }

    assert.ok(flushSteps >= 1, "at least one deferred section must flush on a subsequent event")
    assert.equal(new Set(emittedOrigins).size, emittedOrigins.length, "no section may be duplicated across deferred flushes")
    assert.deepEqual([...emittedOrigins].sort(), [...expectedAllOrigins].sort(), "every due section arrives complete across prompt + flushes")

    // Follow-up unrelated tool call is completely silent once deferred queue drains.
    const quiet = await runBaselineIdeHook(service, "claude-code", {
      hook_event_name: "PostToolUse",
      session_id: session,
      prompt_id: "p-crowd-1",
      tool_name: "Bash",
      tool_input: { command: "ls" },
      tool_response: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    assert.equal(quiet.renderedText, "", "drained deferred queue must stay silent on subsequent step")
  } finally {
    await service.close()
    workspace.cleanup()
  }
})

test("t-b12f3d: crowded mid-turn tool call uses the 9,500 B tool-call budget (> 7,500 B) and defers overflow sections cleanly", async () => {
  const workspace = materializeBaselineWorkspace({ enableSquirrelevant: true })
  const service = await startBaselineServiceHarness(workspace)
  const session = "ses-ide-tool-limit"

  try {
    await service.focusOn("claude-code", session, `target:${BASELINE_IDS.handbook}`)
    const initial = await runBaselineIdeHook(service, "claude-code", {
      hook_event_name: "UserPromptSubmit",
      session_id: session,
      prompt_id: "p-tool-1",
      prompt: "Start clean turn",
      cwd: SANITIZED_HOST.cwd,
    })
    assert.ok(Buffer.byteLength(initial.renderedText, "utf8") <= ROOM_AT_PROMPT)

    // Mid-turn focus expands to overflow-craft + release-craft and triggers deploy + migrate (> 12 KB due on one PostToolUse).
    await service.focusOn("claude-code", session, ...CROWDED_FOCUS)
    const tool1 = await runBaselineIdeHook(service, "claude-code", {
      hook_event_name: "PostToolUse",
      session_id: session,
      prompt_id: "p-tool-1",
      tool_name: "Bash",
      tool_input: { command: "deployctl status && migrate up" },
      tool_response: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    const tool1Bytes = Buffer.byteLength(tool1.renderedText, "utf8")
    assert.ok(tool1Bytes > ROOM_AT_PROMPT, `tool call (${tool1Bytes} B) should utilize room above prompt limit (${ROOM_AT_PROMPT} B)`)
    assert.ok(tool1Bytes <= ROOM_AT_TOOL_CALL, `tool call (${tool1Bytes} B) must respect ${ROOM_AT_TOOL_CALL} B limit`)
    const tool1Sections = extractOrderedContextSections(tool1.renderedText)

    const tool2 = await runBaselineIdeHook(service, "claude-code", {
      hook_event_name: "PostToolUse",
      session_id: session,
      prompt_id: "p-tool-1",
      tool_name: "Bash",
      tool_input: { command: "ls" },
      tool_response: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    const tool2Bytes = Buffer.byteLength(tool2.renderedText, "utf8")
    assert.ok(tool2Bytes > 0 && tool2Bytes <= ROOM_AT_TOOL_CALL, `deferred flush (${tool2Bytes} B) must arrive within ${ROOM_AT_TOOL_CALL} B`)
    const tool2Sections = extractOrderedContextSections(tool2.renderedText)

    const combined = [...tool1Sections, ...tool2Sections].map((s) => s.origin)
    assert.equal(new Set(combined).size, combined.length, "no duplicate sections across tool1 + deferred tool2")
    assert.ok(combined.includes(BASELINE_IDS.momentaryRule), "momentary instruction delivered")
    assert.ok(combined.includes(BASELINE_IDS.governedSkillRule), "governed rizzplay skill delivered")
    assert.ok(combined.includes(BASELINE_IDS.registrySkillOrigin), "registry skill delivered")
    for (const id of OVERFLOW_SKILL_IDS) {
      assert.ok(combined.includes(`skill:${id}`), `overflow skill ${id} delivered across tool1/tool2`)
    }
  } finally {
    await service.close()
    workspace.cleanup()
  }
})

test("t-b12f3d: oversized skill (> 9,500 B) arrives as brief with source path through real Claude Code and OpenCode adapters", async () => {
  const workspace = materializeBaselineWorkspace({ enableSquirrelevant: true, includeOversizedSkill: true })
  const service = await startBaselineServiceHarness(workspace)

  try {
    for (const ide of ["claude-code", "opencode"] as const) {
      const sid = `ses-oversized-${ide}`
      await service.focusOn(ide, sid, `skill:${BASELINE_IDS.oversizedSkill}`)
      const payload =
        ide === "claude-code"
          ? {
              hook_event_name: "PostToolUse",
              session_id: sid,
              prompt_id: "p-over-1",
              tool_name: "Bash",
              tool_input: { command: "ls" },
              tool_response: "ok",
              cwd: SANITIZED_HOST.cwd,
            }
          : {
              kind: "tool.after",
              payload: { sessionID: sid, messageID: "m1", tool: "bash", input: { command: "ls" }, result: { output: "ok" } },
            }
      const out = await runBaselineIdeHook(service, ide, payload)
      assert.ok(Buffer.byteLength(out.renderedText, "utf8") <= ROOM_AT_TOOL_CALL)
      const sections = extractOrderedContextSections(out.renderedText)
      const oversized = sections.find((s) => s.origin === `skill:${BASELINE_IDS.oversizedSkill}`)
      assert.ok(oversized, `${ide} must deliver oversized skill section`)
      assert.equal(inferFormOfSection(oversized), "brief", `${ide} must downgrade > 9,500 B skill to brief (SRQ-RIZ-037)`)
      assert.match(oversized.body, /The full text is too long for a message\. Read it before you go on:/)
      assert.match(oversized.body, /SKILL\.md/)
    }
  } finally {
    await service.close()
    workspace.cleanup()
  }
})

test(
  "t-b12f3d / t-d4924c: service history commits deferred prompt sections only on the step where the IDE hook emits them (7,500 B limit)",
  async () => {
    const workspace = materializeBaselineWorkspace({ enableSquirrelevant: true })
    const service = await startBaselineServiceHarness(workspace)
    const session = "ses-mismatch-prompt-limit"

    try {
      await service.focusOn("claude-code", session, ...CROWDED_FOCUS)
      const step1 = await runBaselineIdeHook(service, "claude-code", {
        hook_event_name: "UserPromptSubmit",
        session_id: session,
        prompt_id: "p-mis-1",
        prompt: "Inspect crowded catalog workspace",
        cwd: SANITIZED_HOST.cwd,
      })
      const step2 = await runBaselineIdeHook(service, "claude-code", {
        hook_event_name: "PostToolUse",
        session_id: session,
        prompt_id: "p-mis-1",
        tool_name: "Bash",
        tool_input: { command: "ls" },
        tool_response: "ok",
        cwd: SANITIZED_HOST.cwd,
      })

      const history = service.readHistory("claude-code", session, true)
      const comparisons = compareIdeStepsWithHistory(
        [
          { moment: "prompt", renderedText: step1.renderedText },
          { moment: "post-tool", renderedText: step2.renderedText },
        ],
        history,
      )
      assert.deepEqual(
        comparisons[0]!.missingFromIde,
        [],
        "SRQ-RIZ-051 / SRQ-RIZ-037: history on prompt must not record sections deferred by the 7,500 B IDE byte limit",
      )
      assert.deepEqual(
        comparisons[1]!.missingFromHistory,
        [],
        "SRQ-RIZ-051 / SRQ-RIZ-037: history on post-tool must record the deferred sections actually emitted there",
      )
    } finally {
      await service.close()
      workspace.cleanup()
    }
  },
)

test(
  "t-b12f3d / t-d4924c: service history commits deferred tool-call sections only on the step where the IDE hook emits them (9,500 B limit)",
  async () => {
    const workspace = materializeBaselineWorkspace({ enableSquirrelevant: true })
    const service = await startBaselineServiceHarness(workspace)
    const session = "ses-mismatch-tool-limit"

    try {
      await service.focusOn("claude-code", session, `target:${BASELINE_IDS.handbook}`)
      const step0 = await runBaselineIdeHook(service, "claude-code", {
        hook_event_name: "UserPromptSubmit",
        session_id: session,
        prompt_id: "p-mis-tool-1",
        prompt: "Start clean turn",
        cwd: SANITIZED_HOST.cwd,
      })
      await service.focusOn("claude-code", session, ...CROWDED_FOCUS)
      const step1 = await runBaselineIdeHook(service, "claude-code", {
        hook_event_name: "PostToolUse",
        session_id: session,
        prompt_id: "p-mis-tool-1",
        tool_name: "Bash",
        tool_input: { command: "deployctl status && migrate up" },
        tool_response: "ok",
        cwd: SANITIZED_HOST.cwd,
      })
      const step2 = await runBaselineIdeHook(service, "claude-code", {
        hook_event_name: "PostToolUse",
        session_id: session,
        prompt_id: "p-mis-tool-1",
        tool_name: "Bash",
        tool_input: { command: "ls" },
        tool_response: "ok",
        cwd: SANITIZED_HOST.cwd,
      })

      const history = service.readHistory("claude-code", session, true)
      const comparisons = compareIdeStepsWithHistory(
        [
          { moment: "prompt", renderedText: step0.renderedText },
          { moment: "post-tool", renderedText: step1.renderedText },
          { moment: "post-tool", renderedText: step2.renderedText },
        ],
        history,
      )
      assert.deepEqual(
        comparisons[1]!.missingFromIde,
        [],
        "history on tool 1 must not record sections deferred by the 9,500 B tool-call limit",
      )
      assert.deepEqual(
        comparisons[2]!.missingFromHistory,
        [],
        "history on tool 2 must record the deferred sections actually emitted on tool 2",
      )
    } finally {
      await service.close()
      workspace.cleanup()
    }
  },
)

test(
  "t-b12f3d / t-d4924c: service history records brief form when real IDE hook downgrades an oversized skill to brief",
  async () => {
    const workspace = materializeBaselineWorkspace({ enableSquirrelevant: true, includeOversizedSkill: true })
    const service = await startBaselineServiceHarness(workspace)
    const session = "ses-mismatch-oversized-brief"

    try {
      await service.focusOn("claude-code", session, `skill:${BASELINE_IDS.oversizedSkill}`)
      const step1 = await runBaselineIdeHook(service, "claude-code", {
        hook_event_name: "PostToolUse",
        session_id: session,
        prompt_id: "p-mis-over-1",
        tool_name: "Bash",
        tool_input: { command: "ls" },
        tool_response: "ok",
        cwd: SANITIZED_HOST.cwd,
      })
      const history = service.readHistory("claude-code", session, true)
      const comparisons = compareIdeStepsWithHistory([{ moment: "post-tool", renderedText: step1.renderedText }], history)
      assert.deepEqual(
        comparisons[0]!.formMismatches,
        [],
        "history form must match actual IDE brief downgrade form instead of recording full",
      )
    } finally {
      await service.close()
      workspace.cleanup()
    }
  },
)
