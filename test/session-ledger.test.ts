import test from "node:test"
import assert from "node:assert/strict"
import { FOCUS_STATE_NAMESPACE } from "../src/core/focus.js"
import { digestText } from "../src/core/known-text.js"
import type { SessionRuntime } from "../src/core/ledger.js"
import { semanticsOfInstruction } from "../src/core/lifecycle-policy.js"
import {
  activeIdsOfRuntime,
  commitPlannedDelivery,
  commitPlannedWithdrawal,
  executeUnifiedStep,
  planUnifiedStep,
  rollbackPlannedDelivery,
} from "../src/core/session-ledger.js"
import type {
  ConditionalInstruction,
  DeliverySink,
  InstructionContext,
  InstructionEvent,
  TraceEntry,
} from "../src/core/types.js"

function makeRuntime(turn = 1): SessionRuntime {
  return {
    createdAt: 1000,
    turn,
    toolCalls: 0,
    steps: 0,
    state: new Map(),
    notes: new Map(),
    rules: new Map(),
  }
}

function makeCtx(
  rt: SessionRuntime,
  event: InstructionEvent,
  payload: Record<string, unknown> = {},
  now = 2000,
): InstructionContext {
  return {
    sessionID: "ses-1",
    event,
    payload,
    turn: rt.turn,
    toolCalls: rt.toolCalls,
    now,
    state: <T = unknown>(ns: string) => rt.state.get(ns) as T | undefined,
    notes: rt.notes,
  }
}

function collectSink(): { sink: DeliverySink; writes: Array<{ text: string; instruction: string; form?: string; harness: string }> } {
  const writes: Array<{ text: string; instruction: string; form?: string; harness: string }> = []
  return {
    writes,
    sink: {
      pushTranscript: (text, metadata) => {
        writes.push({ text, ...metadata })
      },
    },
  }
}

function waitingSkill(
  id: string,
  owner: string,
  ability: string,
  commandPattern: string,
  opts: { when?: (ctx: InstructionContext) => boolean; full?: string; priority?: "critical" | "high" | "normal" | "low" } = {},
): ConditionalInstruction {
  const full = opts.full ?? `Full body of ${id}`
  return {
    id,
    owner,
    label: id,
    ability,
    priority: opts.priority ?? "normal",
    on: ["prompt", "tool.after", "compaction"],
    trigger: { when: { commandMatches: commandPattern }, followUpAction: `Follow ${id}.` },
    forms: { full, brief: `Brief of ${id}`, nudge: `Nudge of ${id}` },
    ...(opts.when ? { when: opts.when } : {}),
  }
}

test("t-87e753 (Check 1): focus-only joins, triggered retention, multiple owners, idle removal at consecutive compactions, and focus-pinned skills", async () => {
  const rt = makeRuntime(1)
  const { sink, writes } = collectSink()
  let webDomainActive = false

  // Two skills from different owners ("skills" playbook + "beacon" rizzplay) + a second owner with same local ability name.
  const playbookSkill = waitingSkill("skill:web-craft", "skills", "skill:web-craft", "\\bstylelint\\b", {
    when: () => webDomainActive,
  })
  const rizzplaySkill = waitingSkill("rizzplay:beacon:skill:deploy", "beacon", "skill:deploy", "\\bbeacon deploy\\b")
  const alphaSkill = waitingSkill("rizzplay:alpha:skill:deploy", "alpha", "skill:deploy", "\\balpha deploy\\b")
  const rules = [playbookSkill, rizzplaySkill, alphaSkill]

  // 1. Focus-only join: naming skill:web-craft outside its owning domain brings it in without trigger.
  rt.state.set(FOCUS_STATE_NAMESPACE, { abilities: ["skill:web-craft"] })
  const joinOut = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "prompt", { text: "unrelated" }),
    event: "prompt",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.deepEqual(joinOut.deliveries.map((d) => [d.ruleId, d.form, d.reason]), [["skill:web-craft", "full", "activation"]])
  assert.equal(rt.rules.get("skill:web-craft")?.onlyNamed, true)
  assert.equal(rt.rules.get("skill:web-craft")?.activatedOutsideScope, true)

  // Dropping focus before trigger ever matches withdraws the focus-only join.
  rt.state.set(FOCUS_STATE_NAMESPACE, { abilities: [] })
  const dropOut = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "tool.after", { tool: "bash", command: "ls" }),
    event: "tool.after",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.deepEqual(dropOut.deliveries.map((d) => [d.ruleId, d.form]), [["skill:web-craft", "withdrawal"]])
  assert.equal(rt.rules.get("skill:web-craft")?.active, false)
  assert.equal(rt.rules.get("skill:web-craft")?.knownText, undefined)

  // 2. Triggered retention outside owning domain + multiple owners sharing ability "skill:deploy":
  // Focus names skill:web-craft, then its trigger matches -> upgrades from focus-only to triggered retention.
  rt.state.set(FOCUS_STATE_NAMESPACE, { abilities: ["skill:web-craft"] })
  await executeUnifiedStep({ rt, ctx: makeCtx(rt, "prompt", { text: "start" }), event: "prompt", rules, machineEnv: [], observeOnly: false, sink })
  await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "tool.after", { tool: "bash", command: "stylelint src/*.css" }),
    event: "tool.after",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.equal(rt.rules.get("skill:web-craft")?.onlyNamed, false)

  // Trigger ONLY beacon (owner "beacon"), NOT alpha (owner "alpha"), even though both share ability "skill:deploy".
  const beaconAct = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "tool.after", { tool: "bash", command: "beacon deploy prod" }),
    event: "tool.after",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.deepEqual(beaconAct.deliveries.map((d) => [d.ruleId, d.owner, d.form]), [["rizzplay:beacon:skill:deploy", "beacon", "full"]])
  assert.equal(rt.rules.get("rizzplay:alpha:skill:deploy")?.active, false)

  // Focus moves away from skill:web-craft (while webDomainActive is still false): BOTH triggered skills stay retained symmetrically!
  rt.state.set(FOCUS_STATE_NAMESPACE, { abilities: ["domain:other"] })
  const focusMove = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "tool.after", { tool: "bash", command: "echo still working" }),
    event: "tool.after",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.deepEqual(focusMove.deliveries, [], "triggered playbook skill and rizzplay skill both stay retained when focus moves")
  assert.equal(rt.rules.get("skill:web-craft")?.active, true)
  assert.equal(rt.rules.get("rizzplay:beacon:skill:deploy")?.active, true)

  // 3. Idle removal at consecutive compactions (SRQ-RIZ-103) + focus-pinned skill survival:
  // Pin skill:deploy via focus (which pins beacon, which is active), leave skill:web-craft unpinned.
  rt.state.set(FOCUS_STATE_NAMESPACE, { abilities: ["skill:deploy"] })

  // Compaction 1: both skills are not yet idle -> re-delivered with reason "compaction" and marked isIdle = true.
  // Also alpha opens because focus now names skill:deploy (focus-only join).
  const comp1 = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "compaction", {}),
    event: "compaction",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.deepEqual(
    comp1.deliveries.map((d) => [d.ruleId, d.reason]),
    [
      ["skill:web-craft", "compaction"],
      ["rizzplay:beacon:skill:deploy", "compaction"],
      ["rizzplay:alpha:skill:deploy", "activation"],
    ],
  )
  assert.equal(rt.rules.get("skill:web-craft")?.isIdle, true)

  // Compaction 2 (consecutive, zero trigger matches since Compaction 1):
  // - skill:web-craft is unpinned & idle -> silently removed (no withdrawal notice, trace records compaction withdrawal).
  // - beacon & alpha are focus-pinned -> survive consecutive compaction and re-deliver!
  const comp2 = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "compaction", {}),
    event: "compaction",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.deepEqual(
    comp2.deliveries.map((d) => [d.ruleId, d.reason]),
    [
      ["rizzplay:beacon:skill:deploy", "compaction"],
      ["rizzplay:alpha:skill:deploy", "compaction"],
    ],
  )
  assert.equal(rt.rules.get("skill:web-craft")?.active, false)
  assert.ok(
    comp2.traces.some((t) => t.ruleId === "skill:web-craft" && t.action === "withdrawn" && t.reason === "compaction"),
    "idle skill removal recorded in trace with reason compaction",
  )

  // Next trigger match for removed skill counts as a fresh activation (not compaction), once in its own scope.
  webDomainActive = true
  const reAct = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "tool.after", { tool: "bash", command: "stylelint app.css" }),
    event: "tool.after",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.deepEqual(reAct.deliveries.map((d) => [d.ruleId, d.reason]), [["skill:web-craft", "activation"]])
  assert.ok(writes.length > 0)
})

test("t-87e753 (Check 1b): observeOnly compaction defers idle-skill pruning to next speakable event without double-pruning", async () => {
  const rt = makeRuntime(1)
  const { sink } = collectSink()
  const skill = waitingSkill("rizzplay:tool:skill:lint", "tool", "skill:lint", "\\blint\\b")

  // Trigger skill.
  await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "tool.after", { tool: "bash", command: "lint src" }),
    event: "tool.after",
    rules: [skill],
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.equal(rt.rules.get(skill.id)?.active, true)

  // Observe-only compaction 1: drops knownText and sets pendingCompaction, does NOT run idle pruning yet.
  const obs1 = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "compaction", {}),
    event: "compaction",
    rules: [skill],
    machineEnv: [],
    observeOnly: true,
    sink,
  })
  assert.deepEqual(obs1.deliveries, [])
  assert.equal(rt.pendingCompaction, true)
  assert.equal(rt.rules.get(skill.id)?.knownText, undefined)
  assert.equal(rt.rules.get(skill.id)?.isIdle, false)

  // Next speakable prompt flushes compaction 1 ONCE: marks isIdle = true and re-delivers with reason "compaction".
  const recover1 = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "prompt", { text: "continue" }),
    event: "prompt",
    rules: [skill],
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.equal(rt.pendingCompaction, undefined)
  assert.equal(rt.rules.get(skill.id)?.isIdle, true)
  assert.deepEqual(recover1.deliveries.map((d) => [d.ruleId, d.reason]), [[skill.id, "compaction"]])

  // Observe-only compaction 2, then speakable prompt: flushes compaction 2 -> removes idle skill silently!
  await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "compaction", {}),
    event: "compaction",
    rules: [skill],
    machineEnv: [],
    observeOnly: true,
    sink,
  })
  const afterObs2 = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "prompt", { text: "unrelated prompt" }),
    event: "prompt",
    rules: [skill],
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.deepEqual(afterObs2.deliveries, [])
  assert.equal(rt.rules.get(skill.id)?.active, false)
  assert.ok(afterObs2.traces.some((t) => t.ruleId === skill.id && t.action === "withdrawn" && t.reason === "compaction"))
})

test("t-87e753 (Check 2): same-event close and open, scoped exits/returns, changed wording, deleted rules after refresh, request-only matches, and once-per-turn nudge ceiling", async () => {
  const rt = makeRuntime(1)
  const { sink } = collectSink()
  let activeScope: "alpha" | "beta" = "alpha"
  let wordingVersion = 1

  const alphaRule: ConditionalInstruction = {
    id: "rule:domain:alpha",
    owner: "project-handbooks",
    label: "alpha rules",
    on: ["prompt", "tool.after"],
    until: "scope-end",
    when: () => activeScope === "alpha",
    render: () => ({
      forms: {
        full: `Alpha rules v${wordingVersion}`,
        brief: `Alpha brief v${wordingVersion}`,
        nudge: `Alpha nudge v${wordingVersion}`,
      },
    }),
  }
  const betaRule: ConditionalInstruction = {
    id: "rule:domain:beta",
    owner: "project-handbooks",
    label: "beta rules",
    on: ["prompt", "tool.after"],
    until: "scope-end",
    when: () => activeScope === "beta",
    forms: { full: "Beta rules", brief: "Beta brief", nudge: "Beta nudge" },
  }
  const stepEndRule: ConditionalInstruction = {
    id: "general:git-guard",
    owner: "project-handbooks",
    label: "git guard",
    on: ["tool.before"],
    trigger: { when: { commandMatches: "^git push" }, followUpAction: "Confirm push." },
    until: "step-end",
    forms: { full: "GIT PUSH FULL", brief: "GIT PUSH BRIEF", nudge: "GIT PUSH NUDGE" },
  }
  const requestOnlyRule: ConditionalInstruction = {
    id: "general:deploy-req",
    owner: "project-handbooks",
    label: "deploy request rule",
    on: ["prompt", "tool.after"],
    trigger: { when: { requestMatches: "deploy" }, followUpAction: "Run deploy checklist." },
    until: "step-end",
    forms: { full: "DEPLOY REQ FULL", brief: "DEPLOY REQ BRIEF", nudge: "DEPLOY REQ NUDGE" },
  }
  const ephemeralRule: ConditionalInstruction = {
    id: "reminder:temp",
    owner: "rizzstructions",
    label: "temp reminder",
    on: ["prompt"],
    forms: { full: "TEMP FULL", brief: "TEMP BRIEF", nudge: "TEMP NUDGE" },
  }

  assert.equal(semanticsOfInstruction(alphaRule), "ongoing")
  assert.equal(semanticsOfInstruction(stepEndRule), "one-off")
  assert.equal(semanticsOfInstruction(requestOnlyRule), "one-off")

  let rules: ConditionalInstruction[] = [alphaRule, betaRule, stepEndRule, requestOnlyRule, ephemeralRule]

  // 1. Initial prompt activates alphaRule, ephemeralRule, and requestOnlyRule via open request.
  rt.state.set("contract", {
    phase: "working",
    activeRequests: [{ meaning: "Deploy billing service", expectedResult: "healthy", phase: "working" }],
  })
  const p1 = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "prompt", { text: "hello" }),
    event: "prompt",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.deepEqual(
    p1.deliveries.map((d) => [d.ruleId, d.form, d.reason]),
    [
      ["rule:domain:alpha", "full", "activation"],
      ["general:deploy-req", "full", "activation"],
      ["reminder:temp", "full", "activation"],
    ],
  )

  // 2. Changed wording: alphaRule updates to v2 -> re-delivers full form with new wording while remaining active.
  wordingVersion = 2
  const changed = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "tool.after", { tool: "read", path: "a.ts" }),
    event: "tool.after",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.deepEqual(changed.deliveries.map((d) => [d.ruleId, d.text]), [["rule:domain:alpha", "Alpha rules v2"]])
  assert.equal(rt.rules.get("rule:domain:alpha")?.knownText, digestText("Alpha rules v2"))

  // 3. Same-event close and open (Rule A leaves while Rule B enters on the same step):
  activeScope = "beta"
  const switchOut = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "tool.after", { tool: "read", path: "b.ts" }),
    event: "tool.after",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.deepEqual(
    switchOut.deliveries.map((d) => [d.ruleId, d.form]),
    [
      ["rule:domain:alpha", "withdrawal"],
      ["rule:domain:beta", "full"],
    ],
  )
  assert.equal(switchOut.beforeActiveIds.has("rule:domain:alpha"), true)
  assert.equal(switchOut.afterActiveIds.has("rule:domain:alpha"), false)
  assert.equal(switchOut.afterActiveIds.has("rule:domain:beta"), true)

  // Scoped return: returning to alpha brings it back in full with reason "activation" while withdrawing beta.
  activeScope = "alpha"
  const returnOut = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "tool.after", { tool: "read", path: "c.ts" }),
    event: "tool.after",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.deepEqual(
    returnOut.deliveries.map((d) => [d.ruleId, d.form, d.reason]),
    [
      ["rule:domain:beta", "withdrawal", undefined],
      ["rule:domain:alpha", "full", "activation"],
    ],
  )

  // 4. Same-event rollover + once-per-developer-turn nudge ceiling:
  const git1 = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "tool.before", { tool: "bash", command: "git push origin main" }),
    event: "tool.before",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.deepEqual(git1.deliveries.map((d) => [d.ruleId, d.form]), [["general:git-guard", "full"]])

  // Second match in SAME developer turn (turn 1): rolls over silently, ceiling suppresses nudge.
  const git2SameTurn = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "tool.before", { tool: "bash", command: "git push origin feat" }),
    event: "tool.before",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.deepEqual(git2SameTurn.deliveries, [])
  assert.ok(git2SameTurn.traces.some((t) => t.ruleId === "general:git-guard" && t.action === "withdrawn" && t.reason === "until:rollover"))

  // Next developer turn (turn 2): first match delivers nudge once; second match in turn 2 stays silent.
  rt.turn = 2
  const git3NextTurn = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "tool.before", { tool: "bash", command: "git push origin feat" }),
    event: "tool.before",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.deepEqual(git3NextTurn.deliveries.map((d) => [d.ruleId, d.form]), [["general:git-guard", "nudge"]])
  const git4SameTurn2 = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "tool.before", { tool: "bash", command: "git push origin hotfix" }),
    event: "tool.before",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.deepEqual(git4SameTurn2.deliveries, [])

  // 5. Request-only match does NOT repeat-nudge even on a new developer turn (turn 2)!
  const reqTurn2 = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "prompt", { text: "still working on it" }),
    event: "prompt",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.equal(reqTurn2.deliveries.some((d) => d.ruleId === "general:deploy-req"), false, "request-only match never repeat-nudges")

  // 6. Deleted rules after cache refresh: removing ephemeralRule prunes its ledger entry without emitting stale deliveries.
  assert.equal(rt.rules.has("reminder:temp"), true)
  rules = rules.filter((r) => r.id !== "reminder:temp")
  const afterDelete = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "prompt", { text: "after refresh" }),
    event: "prompt",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.deepEqual(afterDelete.deliveries, [])
  assert.equal(rt.rules.has("reminder:temp"), false, "deleted rule removed from session ledger")
  assert.equal(afterDelete.afterActiveIds.has("reminder:temp"), false)
  assert.ok(afterDelete.traces.some((t) => t.ruleId === "reminder:temp" && t.action === "withdrawn" && t.reason === "deleted"))

  // If the same rule id is re-added later, it starts cleanly from fresh state and delivers full text again.
  rules = [...rules, ephemeralRule]
  const reAdded = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "prompt", { text: "re-added" }),
    event: "prompt",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink,
  })
  assert.deepEqual(reAdded.deliveries.map((d) => [d.ruleId, d.form, d.reason]), [["reminder:temp", "full", "activation"]])
})

test("t-87e753 (Check 3): failed render, failing sink, missing sink, or uncommitted plan never marks an item delivered or forgets withdrawal knowledge", async () => {
  const rt = makeRuntime(1)
  let renderShouldThrow = true
  let scopeActive = true

  const flakyRenderRule: ConditionalInstruction = {
    id: "rule:flaky-render",
    owner: "test",
    label: "flaky render",
    on: ["prompt"],
    when: () => scopeActive,
    render: () => {
      if (renderShouldThrow) throw new Error("disk unreadable")
      return { forms: { full: "FLAKY FULL", brief: "FLAKY BRIEF", nudge: "FLAKY NUDGE" } }
    },
  }
  const healthyRule: ConditionalInstruction = {
    id: "rule:healthy",
    owner: "test",
    label: "healthy",
    on: ["prompt"],
    when: () => scopeActive,
    forms: { full: "HEALTHY FULL", brief: "HEALTHY BRIEF", nudge: "HEALTHY NUDGE" },
  }
  const rules = [flakyRenderRule, healthyRule]

  // 1. Failed render: flakyRenderRule errors without marking delivered or active; healthyRule still succeeds.
  const { sink: okSink } = collectSink()
  const traces1: TraceEntry[] = []
  const r1 = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "prompt", {}),
    event: "prompt",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink: okSink,
    recordTrace: (entry) => traces1.push(entry),
  })
  assert.deepEqual(r1.deliveries.map((d) => d.ruleId), ["rule:healthy"])
  assert.equal(rt.rules.get("rule:flaky-render")?.fires, 0)
  assert.equal(rt.rules.get("rule:flaky-render")?.knownText, undefined)
  assert.equal(rt.rules.get("rule:flaky-render")?.active, false)
  assert.ok(traces1.some((t) => t.ruleId === "rule:flaky-render" && t.action === "error" && /disk unreadable/.test(t.reason ?? "")))

  // 2. Render recovers, but sink THROWS -> still NOT marked delivered or active!
  renderShouldThrow = false
  const throwingSink: DeliverySink = {
    pushTranscript: () => {
      throw new Error("transport disconnected")
    },
  }
  const r2 = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "prompt", {}),
    event: "prompt",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink: throwingSink,
  })
  assert.deepEqual(r2.deliveries, [])
  assert.equal(rt.rules.get("rule:flaky-render")?.fires, 0)
  assert.equal(rt.rules.get("rule:flaky-render")?.knownText, undefined)
  assert.equal(rt.rules.get("rule:flaky-render")?.lastTurnFired, -1)
  assert.equal(rt.rules.get("rule:flaky-render")?.active, false)
  assert.ok(r2.traces.some((t) => t.ruleId === "rule:flaky-render" && t.action === "error" && /transport disconnected/.test(t.reason ?? "")))

  // 3. Missing sink (`{}` without pushTranscript) -> NOT marked delivered!
  const r3 = await executeUnifiedStep({
    rt,
    ctx: makeCtx(rt, "prompt", {}),
    event: "prompt",
    rules,
    machineEnv: [],
    observeOnly: false,
    sink: {},
  })
  assert.deepEqual(r3.deliveries, [])
  assert.equal(rt.rules.get("rule:flaky-render")?.fires, 0)
  assert.equal(rt.rules.get("rule:flaky-render")?.knownText, undefined)
  assert.equal(rt.rules.get("rule:flaky-render")?.active, false)

  // 4. Two-phase planUnifiedStep without commit leaves delivery knowledge untouched; rollback restores relevance; commit records confirmed emission.
  const plan = await planUnifiedStep({
    rt,
    ctx: makeCtx(rt, "prompt", {}),
    event: "prompt",
    rules,
    machineEnv: [],
    observeOnly: false,
  })
  assert.deepEqual(plan.deliveries.map((d) => d.instruction.id), ["rule:flaky-render"])
  assert.equal(rt.rules.get("rule:flaky-render")?.fires, 0, "planning alone never increments fires")
  assert.equal(rt.rules.get("rule:flaky-render")?.knownText, undefined, "planning alone never writes knownText")

  // Explicit rollback leaves item ready to activate fresh later.
  rollbackPlannedDelivery(rt, plan.deliveries[0]!)
  assert.equal(rt.rules.get("rule:flaky-render")?.active, false)
  assert.equal(activeIdsOfRuntime(rt).has("rule:flaky-render"), false)

  // Re-plan and commit explicitly (simulating confirmed host handoff in brief form with source).
  const plan2 = await planUnifiedStep({
    rt,
    ctx: makeCtx(rt, "prompt", {}),
    event: "prompt",
    rules,
    machineEnv: [],
    observeOnly: false,
  })
  commitPlannedDelivery(rt, plan2.deliveries[0]!, { emittedForm: "brief", recordsKnowledge: true, emissionStatus: "confirmed" })
  assert.equal(rt.rules.get("rule:flaky-render")?.fires, 1)
  assert.equal(rt.rules.get("rule:flaky-render")?.knownText, digestText("FLAKY FULL"))
  assert.equal(rt.rules.get("rule:flaky-render")?.knownForm, "brief")
  assert.equal(rt.rules.get("rule:flaky-render")?.emissionStatus, "confirmed")

  // 5. Failed withdrawal sink does NOT clear knownText until withdrawal is committed!
  scopeActive = false
  const withdrawPlan = await planUnifiedStep({
    rt,
    ctx: makeCtx(rt, "prompt", {}),
    event: "prompt",
    rules,
    machineEnv: [],
    observeOnly: false,
    expiryPolicyMode: "explicit-ongoing",
  })
  assert.deepEqual(
    withdrawPlan.withdrawals.map((w) => w.instruction.id),
    ["rule:flaky-render", "rule:healthy"],
  )
  assert.equal(rt.rules.get("rule:flaky-render")?.knownText, digestText("FLAKY FULL"), "uncommitted withdrawal preserves knownText")
  commitPlannedWithdrawal(rt, withdrawPlan.withdrawals[0]!)
  assert.equal(rt.rules.get("rule:flaky-render")?.knownText, undefined, "committed withdrawal clears knownText")
  assert.equal(rt.rules.get("rule:healthy")?.knownText, digestText("HEALTHY FULL"), "uncommitted sibling withdrawal still preserves knownText")
})
