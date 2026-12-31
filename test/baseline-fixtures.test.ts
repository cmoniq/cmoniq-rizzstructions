import test from "node:test"
import assert from "node:assert/strict"
import {
  BASELINE_EPOCH_MS,
  BASELINE_IDS,
  createDeterministicClock,
  materializeBaselineWorkspace,
  SANITIZED_HOST,
  snapshotWorkspaceFixture,
} from "./fixtures/baseline-playbook-fixture.js"
import {
  createBaselineEngineHarness,
  startBaselineServiceHarness,
} from "./fixtures/baseline-runtime-fixture.js"

/**
 * Self-test for the Phase 1 behavioural baseline fixtures (t-2df09f).
 *
 * Verifies:
 * 1. Two consecutive runs build byte-for-byte identical normalized fixtures and deterministic clocks.
 * 2. Mutating state, playbook files, or session memory in one run leaks zero state into the next run.
 * 3. The crowded playbook contains all five instruction kinds (registry skill, governed rizzplay
 *    skill, handbook, reminder, momentary instruction) and loads in both the public engine and
 *    the service harness without model calls or live config access.
 */

test("t-2df09f: two consecutive fixture builds produce identical normalized trees and clocks", () => {
  const first = materializeBaselineWorkspace()
  const second = materializeBaselineWorkspace()
  try {
    assert.notEqual(first.root, second.root, "each run must own an isolated root directory")
    assert.deepEqual(snapshotWorkspaceFixture(first), snapshotWorkspaceFixture(second))

    const clockA = createDeterministicClock()
    const clockB = createDeterministicClock()
    assert.equal(clockA.now(), BASELINE_EPOCH_MS)
    assert.deepEqual([clockA.tick(), clockA.tick(), clockA.iso()], [clockB.tick(), clockB.tick(), clockB.iso()])
  } finally {
    first.cleanup()
    second.cleanup()
  }
})

test("t-2df09f: mutating playbook, memory, and history in one run leaks zero state into the next run", async () => {
  const runOne = materializeBaselineWorkspace()
  const runTwo = materializeBaselineWorkspace()
  const serviceOne = await startBaselineServiceHarness(runOne)
  const serviceTwo = await startBaselineServiceHarness(runTwo)
  try {
    await serviceOne.focusOn("claude-code", SANITIZED_HOST.sessionId, `target:${BASELINE_IDS.handbook}`, `domain:${BASELINE_IDS.domain}`)
    const firstAnswer = await serviceOne.postEvent("claude-code", SANITIZED_HOST.sessionId, ["prompt"], {
      prompt: "Prepare the deploy release",
      cwd: SANITIZED_HOST.cwd,
    })
    assert.ok(firstAnswer.deliveries.length > 0)

    // Mutate runOne's playbook and trigger a second step; runTwo must remain completely untouched.
    runOne.rewritePlaybook(`targets/${BASELINE_IDS.handbook}/AGENTS.md`, "MUTATED HANDBOOK ONLY IN RUN ONE")
    await serviceOne.postEvent("claude-code", SANITIZED_HOST.sessionId, ["post-tool"], {
      tool: "bash",
      command: "ls",
      output: "ok",
    })

    assert.deepEqual(serviceTwo.readHistory("claude-code", SANITIZED_HOST.sessionId), [], "runTwo history must start empty")
    await serviceTwo.focusOn("claude-code", SANITIZED_HOST.sessionId, `target:${BASELINE_IDS.handbook}`, `domain:${BASELINE_IDS.domain}`)
    const secondAnswer = await serviceTwo.postEvent("claude-code", SANITIZED_HOST.sessionId, ["prompt"], {
      prompt: "Prepare the deploy release",
      cwd: SANITIZED_HOST.cwd,
    })
    const secondText = secondAnswer.deliveries.map((d) => d.text).join("\n")
    assert.doesNotMatch(secondText, /MUTATED HANDBOOK ONLY IN RUN ONE/)
    assert.match(secondText, /Catalog full rules:/)
    assert.deepEqual(
      secondAnswer.deliveries.map((d) => `${d.id}:${d.form}`),
      firstAnswer.deliveries.map((d) => `${d.id}:${d.form}`),
      "second isolated run must match first run's clean initial deliveries identically",
    )
  } finally {
    await serviceOne.close()
    await serviceTwo.close()
    runOne.cleanup()
    runTwo.cleanup()
  }
})

test("t-2df09f: crowded playbook contains all five instruction kinds and loads in both engine and service harnesses", async () => {
  const workspace = materializeBaselineWorkspace({ includeOversizedSkill: true })
  const engineHarness = await createBaselineEngineHarness(workspace)
  const serviceHarness = await startBaselineServiceHarness(workspace)
  try {
    // 1. Public engine path: activate focus + trigger all five instruction kinds.
    engineHarness.setFocus(SANITIZED_HOST.sessionId, [`target:${BASELINE_IDS.handbook}`, `domain:${BASELINE_IDS.domain}`])
    const enginePrompt = await engineHarness.step(
      SANITIZED_HOST.sessionId,
      "prompt",
      { text: "Prepare the deploy release", command: "migrate up" },
      { noteTurn: true },
    )
    const engineIds = enginePrompt.deliveries.map((d) => d.id)
    assert.ok(engineIds.includes(BASELINE_IDS.registrySkillOrigin), `missing registry skill in engine: ${engineIds}`)
    assert.ok(engineIds.includes(BASELINE_IDS.governedSkillRule), `missing governed rizzplay skill in engine: ${engineIds}`)
    assert.ok(engineIds.includes(BASELINE_IDS.handbookRule), `missing handbook in engine: ${engineIds}`)
    assert.ok(engineIds.includes(BASELINE_IDS.reminderRule), `missing reminder in engine: ${engineIds}`)
    assert.ok(engineIds.includes(BASELINE_IDS.momentaryRule), `missing momentary instruction in engine: ${engineIds}`)

    // 2. Service path: activate same focus + trigger all five instruction kinds.
    await serviceHarness.focusOn(
      "claude-code",
      SANITIZED_HOST.sessionId,
      `target:${BASELINE_IDS.handbook}`,
      `domain:${BASELINE_IDS.domain}`,
    )
    const servicePrompt = await serviceHarness.postEvent("claude-code", SANITIZED_HOST.sessionId, ["prompt"], {
      prompt: "Prepare the deploy release",
      command: "migrate up",
      cwd: SANITIZED_HOST.cwd,
    })
    const serviceIds = servicePrompt.deliveries.map((d) => d.id)
    assert.ok(serviceIds.includes(BASELINE_IDS.registrySkillDelivery), `missing registry skill in service: ${serviceIds}`)
    assert.ok(serviceIds.includes(BASELINE_IDS.governedSkillRule), `missing governed rizzplay skill in service: ${serviceIds}`)
    assert.ok(serviceIds.includes(BASELINE_IDS.handbookRule), `missing handbook in service: ${serviceIds}`)
    assert.ok(serviceIds.includes(BASELINE_IDS.reminderRule), `missing reminder in service: ${serviceIds}`)
    assert.ok(serviceIds.includes(BASELINE_IDS.momentaryRule), `missing momentary instruction in service: ${serviceIds}`)
    assert.equal(serviceHarness.readHistory("claude-code", SANITIZED_HOST.sessionId).length, 1)
  } finally {
    await serviceHarness.close()
    workspace.cleanup()
  }
})
