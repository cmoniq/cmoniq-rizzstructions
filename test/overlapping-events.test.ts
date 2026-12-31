/**
 * Per-event isolation under overlapping async requests on the same session and across sessions
 * (t-92db2a, SRQ-RIZ-037, SRQ-RIZ-045, SRQ-RIZ-051).
 */
import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  HistoryStore,
  RizzstructionsEngine,
  ServiceSessions,
  type InjectionStepRecord,
  type ServiceEventRequest,
  type TargetRegistry,
} from "../src/index.js"
import { writeHistory } from "../src/service/history-writer.js"
import type { ModelAccess } from "../src/service/model-access.js"
import { registryDeliveries } from "../src/service/registry-deliveries.js"
import { machine, writeRegistry } from "./rizzplays-test-machine.js"

const COMPLETE_FORMS = { full: "Full body.", brief: "Brief body.", nudge: "Nudge." }

function createGate(): { readonly promise: Promise<void>; readonly release: () => void } {
  let release!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

function readSessionRecords(historyDir: string, program: string, session: string): InjectionStepRecord[] {
  const file = join(historyDir, `${program}__${session}.jsonl`)
  return readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as InjectionStepRecord)
}

test("SRQ-RIZ-037 + SRQ-RIZ-045 + SRQ-RIZ-051: overlapping requests with controlled async predicates keep failures, transitions and reasons isolated per event while other sessions progress independently", async () => {
  const historyDir = mkdtempSync(join(tmpdir(), "rizz-overlap-engine-"))
  try {
    const history = new HistoryStore({ dir: historyDir })
    const engine = new RizzstructionsEngine()
    const promptEntered = createGate()
    const releasePrompt = createGate()

    engine.register({
      id: "steady-rule",
      owner: "test",
      label: "Steady rule",
      priority: "high",
      on: ["prompt", "tool.after"],
      forms: COMPLETE_FORMS,
      when: (ctx) => ctx.payload["dropSteady"] !== true,
    })
    engine.register({
      id: "prompt-async",
      owner: "test",
      label: "Prompt async",
      priority: "normal",
      on: "prompt",
      forms: COMPLETE_FORMS,
      when: async (ctx) => {
        if (ctx.sessionID === "opencode/s1" && ctx.payload["hold"] === true) {
          promptEntered.release()
          await releasePrompt.promise
        }
        return ctx.payload["activatePromptAsync"] === true
      },
    })
    engine.register({
      id: "prompt-fail",
      owner: "test",
      label: "Prompt fail",
      priority: "normal",
      on: "prompt",
      forms: COMPLETE_FORMS,
      when: async (ctx) => {
        if (ctx.sessionID === "opencode/s1" && ctx.payload["failPrompt"] === true) {
          throw new Error("prompt predicate exploded")
        }
        return false
      },
    })
    engine.register({
      id: "tool-triggered",
      owner: "test",
      label: "Tool triggered",
      priority: "normal",
      on: "tool.after",
      trigger: {
        when: { tools: ["edit"] },
        followUpAction: "Verify the edited file.",
      },
      forms: COMPLETE_FORMS,
      when: async () => true,
    })
    engine.register({
      id: "tool-fail",
      owner: "test",
      label: "Tool fail",
      priority: "low",
      on: "tool.after",
      render: async (ctx) => {
        if (ctx.sessionID === "opencode/s1") throw new Error("tool render exploded")
        return undefined
      },
    })

    // Prime s1 so steady-rule is already active at step 1 before the overlapping pair.
    const primeReq: ServiceEventRequest = { program: "opencode", session: "s1", moments: ["prompt"] }
    const prime = await registryDeliveries(engine, "opencode/s1", primeReq, {})
    assert.equal(prime.groups[0]!.step, 1)
    assert.deepEqual([...prime.groups[0]!.after], ["steady-rule"])

    // Start req1 on s1 (blocks inside prompt-async's async `when`).
    const req1: ServiceEventRequest = { program: "opencode", session: "s1", moments: ["prompt"] }
    const req1Promise = registryDeliveries(engine, "opencode/s1", req1, {
      hold: true,
      activatePromptAsync: true,
      failPrompt: true,
    })
    await promptEntered.promise

    // While req1 is paused on s1, overlap req2 on the SAME session s1.
    const req2: ServiceEventRequest = {
      program: "opencode",
      session: "s1",
      moments: ["post-tool"],
      overrides: { tool: "edit" },
    }
    const req2Promise = registryDeliveries(engine, "opencode/s1", req2, { tool: "edit", dropSteady: true })

    // Meanwhile, a DIFFERENT session s2 must progress and finish BEFORE req1 is released.
    const req3: ServiceEventRequest = { program: "opencode", session: "s2", moments: ["prompt"] }
    const res3 = await registryDeliveries(engine, "opencode/s2", req3, { activatePromptAsync: true })
    assert.equal(res3.groups.length, 1)
    assert.equal(res3.groups[0]!.step, 1)
    assert.deepEqual(res3.groups[0]!.failures, [])
    assert.deepEqual(
      res3.groups[0]!.transitions.map(({ id, kind, reason }) => ({ id, kind, reason })),
      [
        { id: "steady-rule", kind: "activated", reason: "scope" },
        { id: "prompt-async", kind: "activated", reason: "scope" },
      ],
    )

    // Release req1 now and inspect both s1 events.
    releasePrompt.release()
    const [res1, res2] = await Promise.all([req1Promise, req2Promise])

    const g1 = res1.groups[0]!
    assert.equal(g1.step, 2)
    assert.deepEqual(g1.failures, [{ id: "prompt-fail", reason: "prompt predicate exploded" }])
    assert.deepEqual(g1.transitions, [{ id: "prompt-async", kind: "activated", reason: "scope" }])
    assert.equal(g1.reasons.get("prompt-async"), "activation")
    assert.equal(g1.reasons.has("tool-triggered"), false)
    assert.equal(g1.withdrawalReasons.size, 0)
    assert.deepEqual(
      g1.activePrompts.map((p) => p.id).sort(),
      ["prompt-async", "steady-rule"],
    )

    const g2 = res2.groups[0]!
    assert.equal(g2.step, 3)
    assert.deepEqual(g2.failures, [{ id: "tool-fail", reason: "tool render exploded" }])
    assert.deepEqual(g2.transitions, [
      { id: "tool-triggered", kind: "activated", reason: "trigger", followUpAction: "Verify the edited file." },
      { id: "steady-rule", kind: "deactivated", reason: "when-false" },
    ])
    assert.equal(g2.reasons.get("tool-triggered"), "activation")
    assert.equal(g2.reasons.has("prompt-async"), false)
    assert.equal(g2.withdrawalReasons.get("steady-rule"), "when=false")
    assert.deepEqual(
      g2.activePrompts.map((p) => p.id).sort(),
      ["prompt-async", "tool-triggered"],
    )

    // Writing both to history preserves each event's own snapshot without leaking across events.
    const recordedFailures = new Set<string>()
    const rec1 = writeHistory({
      request: req1,
      scopes: { handbooks: [], useTargets: [], domains: [] },
      groups: res1.groups,
      skillDeliveries: [],
      recordedFailures,
      history,
      now: () => 1000,
    })
    const rec2 = writeHistory({
      request: req2,
      scopes: { handbooks: [], useTargets: [], domains: [] },
      groups: res2.groups,
      skillDeliveries: [],
      recordedFailures,
      history,
      now: () => 2000,
    })
    assert.equal(rec1[0]!.step, 2)
    assert.deepEqual(rec1[0]!.failures, [{ id: "prompt-fail", reason: "prompt predicate exploded" }])
    assert.deepEqual(
      rec1[0]!.activePrompts.map((p) => p.id).sort(),
      ["prompt-async", "steady-rule"],
    )
    assert.equal(rec2[0]!.step, 3)
    assert.deepEqual(rec2[0]!.failures, [{ id: "tool-fail", reason: "tool render exploded" }])
    assert.deepEqual(
      rec2[0]!.activePrompts.map((p) => p.id).sort(),
      ["prompt-async", "tool-triggered"],
    )
  } finally {
    rmSync(historyDir, { recursive: true, force: true })
  }
})

test("SRQ-RIZ-037: two different sessions paused simultaneously on the same engine complete in arbitrary order with zero trace or failure cross-talk", async () => {
  const engine = new RizzstructionsEngine()
  const s1Entered = createGate()
  const s2Entered = createGate()
  const releaseS1 = createGate()
  const releaseS2 = createGate()

  engine.register({
    id: "concurrent-rule",
    owner: "test",
    label: "Concurrent rule",
    on: "prompt",
    forms: COMPLETE_FORMS,
    when: async (ctx) => {
      if (ctx.sessionID === "opencode/s1") {
        s1Entered.release()
        await releaseS1.promise
        return true
      }
      s2Entered.release()
      await releaseS2.promise
      throw new Error("s2-only failure")
    },
  })

  const p1 = registryDeliveries(engine, "opencode/s1", { program: "opencode", session: "s1", moments: ["prompt"] }, {})
  const p2 = registryDeliveries(engine, "opencode/s2", { program: "opencode", session: "s2", moments: ["prompt"] }, {})

  await Promise.all([s1Entered.promise, s2Entered.promise])

  releaseS2.release()
  const r2 = await p2
  assert.deepEqual(r2.groups[0]!.failures, [{ id: "concurrent-rule", reason: "s2-only failure" }])
  assert.deepEqual(r2.deliveries, [])
  assert.ok(r2.traces.every((entry) => entry.sessionID === "opencode/s2"))

  releaseS1.release()
  const r1 = await p1
  assert.deepEqual(r1.groups[0]!.failures, [])
  assert.deepEqual(
    r1.deliveries.map((d) => d.id),
    ["concurrent-rule"],
  )
  assert.ok(r1.traces.every((entry) => entry.sessionID === "opencode/s1"))
})

test("SRQ-RIZ-037 + SRQ-RIZ-051: overlapping ServiceSessions evaluations serialize per session while another session progresses independently", async () => {
  const { env, dir } = machine()
  const historyDir = join(dir, "history")
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  writeRegistry(env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    quotapus: { enabled: false },
  })
  const registry: TargetRegistry = {
    general: {
      reminders: [{ id: "stay-calm", title: "Stay calm", forms: COMPLETE_FORMS }],
      conditionalInstructions: [
        {
          id: "post-edit-check",
          label: "Post edit check",
          on: ["tool.after"],
          trigger: { when: { tools: ["edit"] }, followUpAction: "Review edits." },
          forms: COMPLETE_FORMS,
        },
      ],
    },
    targets: {
      alpha: { description: "Alpha project." },
      beta: { description: "Beta project." },
    },
  }
  writeFileSync(join(configDir, "targets.json"), JSON.stringify(registry, null, 2))

  const modelEntered = createGate()
  const releaseModel = createGate()
  const model: ModelAccess = {
    async ask(prompt: string) {
      if (prompt.includes("BLOCK_S1")) {
        modelEntered.release()
        await releaseModel.promise
        return { ok: true, content: JSON.stringify({ target: "alpha", confidence: 0.9, reason: "matched alpha" }) }
      }
      return { ok: true, content: JSON.stringify({ target: "beta", confidence: 0.9, reason: "matched beta" }) }
    },
  }

  const history = new HistoryStore({ dir: historyDir })
  const sessions = new ServiceSessions({ configDir, history, model, env })
  try {
    const s1PromptPromise = sessions.evaluate({
      program: "opencode",
      session: "s1",
      moments: ["prompt"],
      overrides: { prompt: "BLOCK_S1 work on alpha" },
    })
    await modelEntered.promise

    const s1ToolPromise = sessions.evaluate({
      program: "opencode",
      session: "s1",
      moments: ["post-tool"],
      overrides: { tool: "edit", path: "/workspace/alpha/src/index.ts" },
    })

    const s2Answer = await sessions.evaluate({
      program: "opencode",
      session: "s2",
      moments: ["prompt"],
      overrides: { prompt: "work on beta" },
    })
    assert.equal(s2Answer.ok, true)
    assert.ok(s2Answer.deliveries.some((d) => d.id === "reminder:stay-calm"))

    releaseModel.release()
    const [s1PromptAnswer, s1ToolAnswer] = await Promise.all([s1PromptPromise, s1ToolPromise])
    assert.ok(s1PromptAnswer.deliveries.some((d) => d.id === "reminder:stay-calm"))
    assert.ok(!s1PromptAnswer.deliveries.some((d) => d.id === "general:post-edit-check"))
    assert.ok(s1ToolAnswer.deliveries.some((d) => d.id === "general:post-edit-check"))

    const s1Records = readSessionRecords(historyDir, "opencode", "s1")
    assert.equal(s1Records.length, 2)
    assert.equal(s1Records[0]!.seq, 1)
    assert.equal(s1Records[0]!.step, 1)
    assert.equal(s1Records[0]!.moment, "prompt")
    assert.deepEqual(
      s1Records[0]!.activePrompts.map((p) => p.id),
      ["reminder:stay-calm"],
    )
    assert.equal(s1Records[1]!.seq, 2)
    assert.equal(s1Records[1]!.step, 2)
    assert.equal(s1Records[1]!.moment, "post-tool")
    assert.deepEqual(
      s1Records[1]!.activePrompts.map((p) => p.id).sort(),
      ["general:post-edit-check", "reminder:stay-calm"],
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
