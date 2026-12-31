/**
 * Comprehensive verification of the developer's 1A expiry and withdrawal policy (`t-91ce46`, `SRQ-RIZ-049`):
 *
 * 1. One-off conditional instructions (from both playbook and governed rizzplays) expire silently
 *    without withdrawal notices while preserving once-per-turn nudge knowledge, same-event rollover,
 *    and observable deactivation transitions in session history.
 * 2. Emitted ongoing guidance (nested handbooks, sibling domains, waiting reminders, always-on and
 *    triggered ongoing skills, standing obligations) emits one origin-specific withdrawal notice when
 *    losing scope, focus, or reaching `until` ONLY while its text still stands in context.
 * 3. Zero withdrawal notices for unsent items or texts already lost to compaction; clean handling of
 *    deferred/cancelled notices, observe-only events, and reactivation before a notice is carried.
 * 4. End-to-end consistency across engine, service, real Claude Code hooks, and history transitions.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createClaudeCodeAdapter, runHook } from "@cmoniq/cmoniq-ide-adapter"
import { rizzplayPath, writeStoredRizzplay, type Rizzplay } from "@cmoniq/cmoniq-rizzler"
import {
  createRizzstructionsTool,
  NO_SKILLS,
  RizzstructionsEngine,
  startRizzstructionsService,
  stepSkills,
  type DeliverySink,
  type InjectionStepRecord,
  type RizzstructionsService,
  type ServiceDelivery,
  type ServiceEventAnswer,
  type ServiceEventRequest,
  type TargetRegistry,
} from "../src/index.js"
import { composeEventDeliveries } from "../src/core/compose-message.js"
import { contextSectionText } from "../src/core/context-sections.js"
import { terraformSection } from "../src/core/terraform.js"
import { machine, writeRegistry } from "./rizzplays-test-machine.js"

const FORMS = (tag: string) => ({
  full: `FULL ${tag}: follow the full procedure.`,
  brief: `BRIEF ${tag}: follow the short rule.`,
  nudge: `NUDGE ${tag}.`,
})

function collectingSink(): { sink: DeliverySink; texts: string[] } {
  const texts: string[] = []
  return { sink: { pushTranscript: (text) => void texts.push(text) }, texts }
}

async function postEvent(service: RizzstructionsService, request: ServiceEventRequest): Promise<ServiceEventAnswer> {
  const response = await fetch(`${service.url}/event`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  })
  assert.equal(response.status, 200)
  return (await response.json()) as ServiceEventAnswer
}

async function postState(
  service: RizzstructionsService,
  program: string,
  session: string,
  namespace: string,
  value: unknown,
): Promise<void> {
  const response = await fetch(`${service.url}/state`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ program, session, namespace, value }),
  })
  assert.equal(response.status, 200)
}

function readHistoryRecords(historyDir: string, program: string, session: string): InjectionStepRecord[] {
  const file = join(historyDir, `${program}__${session}.jsonl`)
  return readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as InjectionStepRecord)
}

function writeTargetSkillFile(configDir: string, target: string, id: string, title: string, body: string): void {
  const dir = join(configDir, "targets", target, "skills", id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, "SKILL.md"), `---\nname: ${id}\ndescription: ${title}\n---\n\n${body}\n`, "utf8")
}

function writeRulesFile(configDir: string, relPath: string, body: string): string {
  const fullPath = join(configDir, relPath)
  mkdirSync(join(fullPath, ".."), { recursive: true })
  writeFileSync(fullPath, `${body}\n`, "utf8")
  return relPath
}

function writeStoredToolRizzplay(
  env: NodeJS.ProcessEnv,
  tool: string,
  rizzplay: Pick<Rizzplay, "tool" | "skills" | "reminders" | "conditionalInstructions">,
): void {
  const path = rizzplayPath(env, tool, "any")
  writeStoredRizzplay(path, {
    tool,
    surface: "any",
    inputHash: "test-hash",
    compiledAt: "2026-12-30T00:00:00Z",
    rizzplay: {
      schemaVersion: 1,
      version: "1.0.0",
      sourceRizzdeck: "test",
      inputHash: "test-hash",
      readOnly: false,
      ...rizzplay,
    },
  } as never)
}

test("t-91ce46 (Check 1): same one-off command through playbook and governed rizzplay expires silently, nudges next turn, and rolls over without contradiction", async () => {
  const { env, dir } = machine()
  const historyDir = join(dir, "history")
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  writeRegistry(env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    quotapus: { enabled: false },
    worktool: { package: "@cmoniq/worktool", rizzdeck: join(dir, "worktool-deck"), governedBy: "rizzstructions" },
  })

  const oneOffTrigger = {
    when: { commandMatches: "git worktree (list|add)" },
    followUpAction: "Use rattorney worktree helper.",
  }

  const registry: TargetRegistry = {
    general: {
      conditionalInstructions: [
        {
          id: "worktree-oneoff",
          label: "Playbook worktree guard",
          on: ["tool.before"],
          priority: "high",
          trigger: oneOffTrigger,
          until: "step-end",
          forms: FORMS("PLAYBOOK-WORKTREE"),
        },
        {
          id: "stage-a",
          label: "Stage A guard",
          on: ["tool.after"],
          priority: "high",
          trigger: { when: { commandMatches: "stage-start" }, followUpAction: "Finish stage A." },
          until: { commandMatches: "stage-handoff" },
          forms: FORMS("STAGE-A"),
        },
        {
          id: "stage-b",
          label: "Stage B guard",
          on: ["tool.after"],
          priority: "high",
          trigger: { when: { commandMatches: "stage-handoff" }, followUpAction: "Verify stage B." },
          until: "turn-end",
          forms: FORMS("STAGE-B"),
        },
      ],
    },
    targets: {},
  }
  writeFileSync(join(configDir, "targets.json"), JSON.stringify(registry, null, 2))

  writeStoredToolRizzplay(env, "worktool", {
    tool: "worktool",
    skills: [],
    reminders: [],
    conditionalInstructions: [
      {
        id: "worktree-oneoff",
        title: "Rizzplay worktree guard",
        on: ["tool.before"],
        priority: "high",
        trigger: oneOffTrigger,
        until: "step-end",
        forms: FORMS("RIZZPLAY-WORKTREE"),
      },
    ],
  })

  const service = await startRizzstructionsService({ configDir, port: 0, announce: false, historyDir, env })
  try {
    const pbId = "general:worktree-oneoff"
    const rpId = "rizzplay:worktool:instruction:worktree-oneoff"
    const session = "s-oneoff-parity"

    // Turn 1 prompt (silent)
    const t1Prompt = await postEvent(service, { program: "claude-code", session, moments: ["prompt"], overrides: { prompt: "Inspect worktrees" } })
    assert.deepEqual(t1Prompt.deliveries, [])
    assert.deepEqual(t1Prompt.withdrawals, [])

    // Matching command fires BOTH sources in full with zero withdrawals.
    const t1Match = await postEvent(service, {
      program: "claude-code",
      session,
      moments: ["pre-tool"],
      overrides: { tool: "bash", command: "git worktree list" },
    })
    assert.deepEqual(t1Match.withdrawals, [])
    assert.deepEqual(
      t1Match.deliveries.map(({ id, form }) => ({ id, form })).sort((a, b) => a.id.localeCompare(b.id)),
      [
        { id: pbId, form: "full" },
        { id: rpId, form: "full" },
      ],
    )

    // Unrelated step expires BOTH silently (zero deliveries, zero withdrawals), while history records deactivation.
    const t1Unrelated = await postEvent(service, {
      program: "claude-code",
      session,
      moments: ["pre-tool"],
      overrides: { tool: "bash", command: "ls -la" },
    })
    assert.deepEqual(t1Unrelated.deliveries, [])
    assert.deepEqual(t1Unrelated.withdrawals, [])

    // Same-turn re-match stays silent (once-per-turn ceiling) and re-opens window.
    const t1Repeat = await postEvent(service, {
      program: "claude-code",
      session,
      moments: ["pre-tool"],
      overrides: { tool: "bash", command: "git worktree add ../wt-a feat" },
    })
    assert.deepEqual(t1Repeat.deliveries, [])
    assert.deepEqual(t1Repeat.withdrawals, [])

    // Turn 2 prompt + immediate matching command (same-event step-end rollover): nudges BOTH, zero withdrawals!
    await postEvent(service, { program: "claude-code", session, moments: ["prompt"], overrides: { prompt: "Add another worktree" } })
    const t2Rollover = await postEvent(service, {
      program: "claude-code",
      session,
      moments: ["pre-tool"],
      overrides: { tool: "bash", command: "git worktree add ../wt-b feat" },
    })
    assert.deepEqual(t2Rollover.withdrawals, [], "same-event rollover must never emit a withdrawal notice")
    assert.deepEqual(
      t2Rollover.deliveries.map(({ id, form }) => ({ id, form })).sort((a, b) => a.id.localeCompare(b.id)),
      [
        { id: pbId, form: "nudge" },
        { id: rpId, form: "nudge" },
      ],
    )

    // Same-event handoff between two one-off rules: Stage A ends silently, Stage B activates cleanly.
    const stageA = await postEvent(service, {
      program: "claude-code",
      session,
      moments: ["post-tool"],
      overrides: { tool: "bash", command: "stage-start" },
    })
    assert.deepEqual(stageA.deliveries.map((d) => d.id), ["general:stage-a"])
    const handoff = await postEvent(service, {
      program: "claude-code",
      session,
      moments: ["post-tool"],
      overrides: { tool: "bash", command: "stage-handoff" },
    })
    assert.deepEqual(handoff.withdrawals, [], "one-off handoff expiry must be silent")
    assert.deepEqual(handoff.deliveries.map(({ id, form }) => [id, form]), [["general:stage-b", "full"]])

    // History records silent deactivation transitions for both sources and for the handoff.
    const records = readHistoryRecords(historyDir, "claude-code", session)
    const unrelatedRecord = records[2]!
    assert.deepEqual(unrelatedRecord.deliveries, [])
    assert.deepEqual(
      [...unrelatedRecord.transitions].sort((a, b) => a.id.localeCompare(b.id)),
      [
        { id: pbId, kind: "deactivated", reason: "step-end" },
        { id: rpId, kind: "deactivated", reason: "step-end" },
      ],
    )
    const handoffRecord = records[records.length - 1]!
    assert.ok(
      handoffRecord.transitions.some((t) => t.id === "general:stage-a" && t.kind === "deactivated" && t.reason === "until"),
      "history must record silent work-condition expiry of general:stage-a",
    )
    assert.ok(
      handoffRecord.transitions.some((t) => t.id === "general:stage-b" && t.kind === "activated"),
      "history must record activation of general:stage-b on same event",
    )
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("WF-RIZ-05: t-91ce46 (Check 2): emitted ongoing rules losing scope, focus, or reaching until emit one origin-specific withdrawal across nested handbooks, triggered ongoing skills, retained siblings, and scope re-entry", async () => {
  const { env, dir } = machine()
  const historyDir = join(dir, "history")
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  writeRegistry(env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    quotapus: { enabled: false },
  })
  writeTargetSkillFile(configDir, "child-app", "deploy-guide", "Deploy guide", "FULL DEPLOY SKILL: check rollout health before shipping.")

  const siblingRules = writeRulesFile(configDir, "domains/sibling-craft.md", FORMS("SIBLING-DOMAIN").full)
  const parentRules = writeRulesFile(configDir, "targets/parent-repo.md", FORMS("PARENT-HANDBOOK").full)
  const childRules = writeRulesFile(configDir, "targets/child-app.md", FORMS("CHILD-HANDBOOK").full)

  const registry: TargetRegistry = {
    general: {
      reminders: [
        {
          id: "focus-watch",
          title: "Focus watch",
          situation: "explicitly auditing focus",
          triggers: [{ commandMatches: "audit-focus" }],
          forms: FORMS("FOCUS-WATCH"),
        },
      ],
    },
    domains: {
      "sibling-craft": {
        description: "Sibling craft",
        rules: siblingRules,
        rulesBrief: FORMS("SIBLING-DOMAIN").brief,
        rulesNudge: FORMS("SIBLING-DOMAIN").nudge,
      },
    },
    skills: {
      "deploy-guide": {
        situation: "deploying child-app",
        triggers: [{ commandMatches: "deployctl" }],
        brief: "Run deployctl health checks.",
        nudge: "Check deployctl health.",
      },
    },
    targets: {
      "parent-repo": {
        description: "Parent repo",
        rules: parentRules,
        rulesBrief: FORMS("PARENT-HANDBOOK").brief,
        rulesNudge: FORMS("PARENT-HANDBOOK").nudge,
      },
      "child-app": {
        description: "Child app",
        rules: childRules,
        rulesBrief: FORMS("CHILD-HANDBOOK").brief,
        rulesNudge: FORMS("CHILD-HANDBOOK").nudge,
        skills: ["deploy-guide"],
      },
    },
  }
  writeFileSync(join(configDir, "targets.json"), JSON.stringify(registry, null, 2))

  const service = await startRizzstructionsService({ configDir, port: 0, announce: false, historyDir, env })
  try {
    const session = "s-ongoing-nested"

    // 1. Nested handbooks (parent + child) + sibling domain + focus-named reminder enter together.
    await postState(service, "opencode", session, "contract", {
      focus: { abilities: ["target:parent-repo", "target:child-app", "domain:sibling-craft", "reminder:focus-watch"] },
    })
    const enter = await postEvent(service, { program: "opencode", session, moments: ["prompt"], overrides: { prompt: "Work in child app" } })
    assert.deepEqual(enter.withdrawals, [])
    assert.deepEqual(
      enter.deliveries.map((d) => d.id).sort(),
      ["reminder:focus-watch", "rule:domain:sibling-craft", "rule:target:child-app", "rule:target:parent-repo"],
    )

    // 2. Triggered ongoing skill activates on command and stays active on unrelated steps (not momentary!).
    const triggerSkill = await postEvent(service, {
      program: "opencode",
      session,
      moments: ["post-tool"],
      overrides: { tool: "bash", command: "deployctl status" },
    })
    assert.deepEqual(triggerSkill.deliveries.map((d) => d.id), ["skill:deploy-guide:full"])
    assert.deepEqual(triggerSkill.withdrawals, [])

    const unrelated = await postEvent(service, {
      program: "opencode",
      session,
      moments: ["post-tool"],
      overrides: { tool: "bash", command: "ls" },
    })
    assert.deepEqual(unrelated.deliveries, [], "triggered ongoing skill must stay silent and active on unrelated step")
    assert.deepEqual(unrelated.withdrawals, [], "triggered ongoing skill must NOT expire like a one-off rule")

    // 3. Drop child-app and reminder:focus-watch from focus, retaining parent-repo and sibling-craft.
    await postState(service, "opencode", session, "contract", {
      focus: { abilities: ["target:parent-repo", "domain:sibling-craft"] },
    })
    const leaveChild = await postEvent(service, {
      program: "opencode",
      session,
      moments: ["prompt"],
      overrides: { prompt: "Back to parent repo only" },
    })
    const withdrawnOrigins = leaveChild.withdrawals.map((w) => (w.owner === "skills" ? `skill:${w.id}` : w.id)).sort()
    assert.deepEqual(
      withdrawnOrigins,
      ["reminder:focus-watch", "rule:target:child-app", "skill:deploy-guide"],
      "only leaving child handbook, its triggered ongoing skill, and dropped focus reminder withdraw",
    )
    const withdrawalDeliveries = leaveChild.deliveries.filter((d) => d.form === "withdrawal")
    assert.equal(withdrawalDeliveries.length, 3, "each leaving ongoing item emits exactly one origin-specific withdrawal")
    assert.ok(
      withdrawalDeliveries.every(
        (d) => !d.id.includes("parent-repo") && !d.id.includes("sibling-craft"),
      ),
      "retained parent handbook and sibling domain must never be withdrawn",
    )
    assert.equal(
      leaveChild.deliveries.filter((d) => d.form !== "withdrawal").length,
      0,
      "retained parent handbook and sibling domain must stay silent",
    )

    // 4. Scope re-entry: child-app returns in full, and triggered ongoing skill returns in full once re-triggered.
    await postState(service, "opencode", session, "contract", {
      focus: { abilities: ["target:parent-repo", "target:child-app", "domain:sibling-craft"] },
    })
    const reenter = await postEvent(service, { program: "opencode", session, moments: ["prompt"], overrides: { prompt: "Back in child app" } })
    assert.deepEqual(reenter.deliveries.map(({ id, form }) => [id, form]), [["rule:target:child-app", "full"]])
    assert.deepEqual(reenter.withdrawals, [])

    const retriggerSkill = await postEvent(service, {
      program: "opencode",
      session,
      moments: ["post-tool"],
      overrides: { tool: "bash", command: "deployctl rollout" },
    })
    assert.deepEqual(retriggerSkill.deliveries.map(({ id, form }) => [id, form]), [["skill:deploy-guide:full", "full"]])

    // History records focus and when-false deactivations alongside explicit withdrawal notices.
    const records = readHistoryRecords(historyDir, "opencode", session)
    const leaveRecord = records[3]!
    assert.deepEqual(
      leaveRecord.transitions.map(({ id, kind, reason }) => ({ id, kind, reason })).sort((a, b) => a.id.localeCompare(b.id)),
      [
        { id: "reminder:focus-watch", kind: "deactivated", reason: "focus" },
        { id: "rule:target:child-app", kind: "deactivated", reason: "when-false" },
        { id: "skill:deploy-guide", kind: "deactivated", reason: "when-false" },
      ],
    )
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }

  // 5. Direct engine verification of ongoing standing rule AND triggered ongoing skill reaching explicit `until`.
  const engine = new RizzstructionsEngine()
  const { sink } = collectingSink()
  engine.register({
    id: "rule:standing-freeze",
    owner: "test",
    label: "Standing freeze",
    on: ["prompt", "tool.after"],
    until: { commandMatches: "freeze-done" },
    forms: FORMS("FREEZE"),
  })
  engine.register({
    id: "skill:release-watch",
    owner: "test",
    label: "Release watch",
    ability: "skill:release-watch",
    on: ["prompt", "tool.after"],
    trigger: { when: { commandMatches: "release-start" }, followUpAction: "Watch release health." },
    until: { commandMatches: "release-done" },
    forms: FORMS("RELEASE-WATCH"),
  })

  const d1 = await engine.evaluate("s-until", "prompt", {}, sink)
  assert.deepEqual(d1.map(({ ruleId, form }) => [ruleId, form]), [["rule:standing-freeze", "full"]])

  const d2 = await engine.evaluate("s-until", "tool.after", { tool: "bash", command: "release-start" }, sink)
  assert.deepEqual(d2.map(({ ruleId, form }) => [ruleId, form]), [["skill:release-watch", "full"]])

  const d3 = await engine.evaluate("s-until", "tool.after", { tool: "bash", command: "ls" }, sink)
  assert.deepEqual(d3, [], "both ongoing entries stay silent and active on unrelated step")

  const d4 = await engine.evaluate("s-until", "tool.after", { tool: "bash", command: "freeze-done && release-done" }, sink)
  assert.deepEqual(
    d4.map(({ ruleId, form }) => [ruleId, form]).sort((a, b) => a[0]!.localeCompare(b[0]!)),
    [
      ["rule:standing-freeze", "withdrawal"],
      ["skill:release-watch", "withdrawal"],
    ],
    "both emitted ongoing entries emit one explicit withdrawal when their until condition holds",
  )

  const d5 = await engine.evaluate("s-until", "tool.after", { tool: "bash", command: "freeze-done && release-done" }, sink)
  assert.deepEqual(d5, [], "withdrawn ongoing entries never emit duplicate withdrawals")
})

test("t-91ce46 (Check 3): zero withdrawal for unsent items or texts lost to compaction; deferred, cancelled, observe-only, and reactivated notices", async () => {
  // 1. Unsent item (failing sink / uncommitted plan) never emits a withdrawal when leaving.
  const engine = new RizzstructionsEngine()
  let inScope = true
  engine.register({
    id: "rule:unsent-scope",
    owner: "test",
    label: "Unsent scope",
    on: ["prompt", "compaction"],
    when: () => inScope,
    forms: FORMS("UNSENT"),
  })
  const failingSink: DeliverySink = {
    pushTranscript: () => {
      throw new Error("transport down")
    },
  }
  const { sink: okSink } = collectingSink()
  const failed = await engine.evaluate("s-unsent", "prompt", {}, failingSink)
  assert.deepEqual(failed, [])

  // Also check uncommitted two-phase plan (active but never emitted -> knownText is undefined).
  const { plan, rt } = await engine.planEvent("s-uncommitted", "prompt", {})
  assert.equal(plan.deliveries.length, 1)
  assert.equal(rt.rules.get("rule:unsent-scope")?.knownText, undefined)

  inScope = false
  const leaveAfterFailed = await engine.evaluate("s-unsent", "prompt", {}, okSink)
  assert.deepEqual(leaveAfterFailed, [], "failed/unsent item must never emit a withdrawal")
  const leaveUncommitted = await engine.planEvent("s-uncommitted", "prompt", {})
  assert.deepEqual(leaveUncommitted.plan.withdrawals, [], "uncommitted/unsent item must never plan a withdrawal")
  assert.ok(
    leaveUncommitted.plan.traces.some((t) => t.ruleId === "rule:unsent-scope" && t.action === "withdrawn" && t.reason === "when=false"),
    "silent withdrawal of unsent item still records trace transition",
  )

  // 2. Text already lost to compaction (both speakable compaction and observeOnly compaction) emits zero withdrawal.
  inScope = true
  const emitted = await engine.evaluate("s-compact-loss", "prompt", {}, okSink)
  assert.deepEqual(emitted.map(({ ruleId, form }) => [ruleId, form]), [["rule:unsent-scope", "full"]])
  inScope = false
  const leaveAtCompaction = await engine.evaluate("s-compact-loss", "compaction", {}, okSink)
  assert.deepEqual(leaveAtCompaction, [], "text lost to compaction must never emit a withdrawal notice")

  // Observe-only compaction followed by scope leave on next speakable prompt.
  inScope = true
  await engine.evaluate("s-observe-compact", "prompt", {}, okSink)
  const silentCompact = await engine.evaluate("s-observe-compact", "compaction", {}, okSink, { observeOnly: true })
  assert.deepEqual(silentCompact, [])
  inScope = false
  const afterSilentCompact = await engine.evaluate("s-observe-compact", "prompt", {}, okSink)
  assert.deepEqual(afterSilentCompact, [], "text lost during observe-only compaction must never emit a withdrawal on the next prompt")

  // Public stepSkills helper obeys the exact same rule on compaction.
  const skill = { id: "web-craft", priority: "normal" as const, triggers: [], forms: FORMS("WEB-CRAFT") }
  const held = stepSkills(NO_SKILLS, { skills: [skill] }).held
  assert.deepEqual(stepSkills(held, { skills: [], compacted: true }).withdrawn, [])
  assert.deepEqual(stepSkills(held, { skills: [] }).withdrawn, ["web-craft"])

  // 3. Observe-only non-compaction event emits nothing (no premature withdrawal text).
  inScope = true
  await engine.evaluate("s-observe-tool", "prompt", {}, okSink)
  inScope = false
  const observeLeave = await engine.evaluate("s-observe-tool", "prompt", {}, okSink, { observeOnly: true })
  assert.deepEqual(observeLeave, [], "observeOnly event must never emit a withdrawal")
  const speakableLeave = await engine.evaluate("s-observe-tool", "prompt", {}, okSink)
  assert.deepEqual(
    speakableLeave.map(({ ruleId, form }) => [ruleId, form]),
    [["rule:unsent-scope", "withdrawal"]],
    "emitted text still in context withdraws on the subsequent speakable event",
  )

  // 4. Composer: unsent queued item cancelled cleanly without withdrawal; deferred withdrawal cancelled on reactivation.
  const fillerPrompt: ServiceDelivery = {
    id: "rule:domain:big",
    owner: "rizzstructions",
    label: "Big domain",
    form: "full",
    priority: "critical",
    text: contextSectionText("rule:domain:big", "BIG DOMAIN", "x".repeat(7220)),
  }
  const queuedUnsent: ServiceDelivery = {
    id: "rule:domain:queued",
    owner: "rizzstructions",
    label: "Queued domain",
    form: "full",
    priority: "normal",
    text: contextSectionText("rule:domain:queued", "QUEUED DOMAIN", "y".repeat(200)),
  }
  const cancelledUnsent = composeEventDeliveries({
    event: "prompt",
    queuedPrompts: [queuedUnsent],
    incomingDeliveries: [],
    includeContextMarks: true,
    cancelledOrigins: new Set(["rule:domain:queued"]),
  })
  assert.equal(cancelledUnsent.text, "")
  assert.deepEqual(cancelledUnsent.placedPrompts, [])
  assert.deepEqual(cancelledUnsent.placedWithdrawals, [])
  assert.equal(cancelledUnsent.dispositions[0]!.disposition, "withdrawn")
  assert.equal(cancelledUnsent.dispositions[0]!.reason, "cancelled-unsent")

  // Two withdrawals where byte limit fits w1 + fillerPrompt (~7,420 B <= 7,500 B) -> w2 defers into remainingQueue.
  const w1Text = terraformSection("rule:domain:one", "ONE", "one")
  const w2Text = terraformSection("rule:domain:two", "TWO", "two")
  const exactFillerBytes = 7500 - Buffer.byteLength(w1Text, "utf8") - 150
  const exactFiller: ServiceDelivery = {
    ...fillerPrompt,
    text: contextSectionText("rule:domain:big", "BIG DOMAIN", "x".repeat(exactFillerBytes - 160)),
  }
  const deferredStep = composeEventDeliveries({
    event: "prompt",
    incomingDeliveries: [
      exactFiller,
      { id: "rule:domain:one", owner: "rizzstructions", label: "One", form: "withdrawal", text: w1Text },
      { id: "rule:domain:two", owner: "rizzstructions", label: "Two", form: "withdrawal", text: w2Text },
    ],
    includeContextMarks: true,
  })
  assert.deepEqual(deferredStep.placedWithdrawals.map((w) => w.id), ["rule:domain:one"])
  assert.deepEqual(
    deferredStep.remainingQueue.filter((item) => item.kind === "withdrawal").map((item) => item.id),
    ["rule:domain:two"],
  )

  // Reactivation case A: incoming prompt for rule:domain:two cancels its deferred withdrawal.
  const reactivatedWithPrompt = composeEventDeliveries({
    event: "prompt",
    queuedWithdrawals: [{ id: "rule:domain:two", owner: "rizzstructions", label: "Two", text: w2Text }],
    incomingDeliveries: [
      {
        id: "rule:domain:two",
        owner: "rizzstructions",
        label: "Two",
        form: "full",
        text: contextSectionText("rule:domain:two", "TWO", "Fresh body for two."),
      },
    ],
    includeContextMarks: true,
  })
  assert.deepEqual(reactivatedWithPrompt.placedWithdrawals, [])
  assert.deepEqual(reactivatedWithPrompt.placedPrompts.map((p) => p.id), ["rule:domain:two"])
  assert.equal(reactivatedWithPrompt.dispositions[0]!.disposition, "replaced")
  assert.equal(reactivatedWithPrompt.dispositions[0]!.reason, "cancelled-by-reactivation")

  // Reactivation case B: rule:domain:two reactivates while its text is still held (no incoming prompt, listed in activeOrigins).
  const reactivatedWhileHeld = composeEventDeliveries({
    event: "prompt",
    queuedWithdrawals: [{ id: "rule:domain:two", owner: "rizzstructions", label: "Two", text: w2Text }],
    incomingDeliveries: [],
    includeContextMarks: true,
    activeOrigins: new Set(["rule:domain:two"]),
  })
  assert.deepEqual(reactivatedWhileHeld.placedWithdrawals, [])
  assert.deepEqual(reactivatedWhileHeld.remainingQueue, [])
  assert.equal(reactivatedWhileHeld.dispositions[0]!.disposition, "replaced")
  assert.equal(reactivatedWhileHeld.dispositions[0]!.reason, "cancelled-by-reactivation")
})

test("t-91ce46 (Check 4): end-to-end Claude Code hooks agree with service history on silent one-off expiry, explicit ongoing withdrawal, and compaction loss", async () => {
  const { env, dir } = machine()
  const historyDir = join(dir, "history")
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  const workDir = mkdtempSync(join(tmpdir(), "rizz-1a-hook-"))
  writeRegistry(env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    quotapus: { enabled: false },
    squirrelevant: { package: "@cmoniq/cmoniq-squirrelevant" },
  })

  const alphaRules = writeRulesFile(configDir, "domains/alpha-craft.md", FORMS("ALPHA-CRAFT").full)
  const betaRules = writeRulesFile(configDir, "domains/beta-craft.md", FORMS("BETA-CRAFT").full)

  const registry: TargetRegistry = {
    general: {
      conditionalInstructions: [
        {
          id: "cmd-guard",
          label: "Command guard",
          on: ["tool.after"],
          priority: "high",
          trigger: { when: { commandMatches: "migrate up" }, followUpAction: "Verify migration." },
          until: "step-end",
          forms: FORMS("MIGRATE-GUARD"),
        },
      ],
    },
    domains: {
      "alpha-craft": {
        description: "Alpha craft",
        rules: alphaRules,
        rulesBrief: FORMS("ALPHA-CRAFT").brief,
        rulesNudge: FORMS("ALPHA-CRAFT").nudge,
      },
      "beta-craft": {
        description: "Beta craft",
        rules: betaRules,
        rulesBrief: FORMS("BETA-CRAFT").brief,
        rulesNudge: FORMS("BETA-CRAFT").nudge,
      },
    },
    targets: {},
  }
  writeFileSync(join(configDir, "targets.json"), JSON.stringify(registry, null, 2))

  const service = await startRizzstructionsService({ configDir, port: 0, announce: false, historyDir, env })
  const hookEnv: NodeJS.ProcessEnv = { ...env, RIZZSTRUCTIONS_SERVICE_URL: service.url }
  const adapter = createClaudeCodeAdapter()
  const tool = createRizzstructionsTool({ configDir, env: hookEnv, logDir: null })
  const session = "ses-hook-1a"

  const runClaude = async (payload: Record<string, unknown>): Promise<string> => {
    const res = await runHook({ adapter, tools: [tool], payload })
    const trimmed = res.stdout.trim()
    if (!trimmed) return ""
    if (!trimmed.startsWith("{")) return trimmed
    const parsed = JSON.parse(trimmed) as { hookSpecificOutput?: { additionalContext?: string } }
    return parsed.hookSpecificOutput?.additionalContext ?? ""
  }

  try {
    await postState(service, "claude-code", session, "contract", {
      focus: { abilities: ["domain:alpha-craft", "domain:beta-craft"] },
    })

    // 1. Prompt brings alpha-craft and beta-craft.
    const text1 = await runClaude({
      hook_event_name: "UserPromptSubmit",
      session_id: session,
      prompt_id: "p1",
      prompt: "Start work",
      cwd: workDir,
    })
    assert.match(text1, /FULL ALPHA-CRAFT/)
    assert.match(text1, /FULL BETA-CRAFT/)

    // 2. PostToolUse triggers one-off cmd-guard.
    const text2 = await runClaude({
      hook_event_name: "PostToolUse",
      session_id: session,
      prompt_id: "p1",
      tool_name: "Bash",
      tool_input: { command: "migrate up" },
      tool_response: "ok",
      cwd: workDir,
    })
    assert.match(text2, /FULL MIGRATE-GUARD/)

    // 3. Unrelated PostToolUse expires one-off cmd-guard silently (empty hook output!).
    const text3 = await runClaude({
      hook_event_name: "PostToolUse",
      session_id: session,
      prompt_id: "p1",
      tool_name: "Bash",
      tool_input: { command: "ls" },
      tool_response: "ok",
      cwd: workDir,
    })
    assert.equal(text3, "", "silent one-off expiry emits no hook text")

    // 4. Drop alpha-craft (keep beta-craft) on normal prompt -> hook carries explicit terraform notice via report().
    await postState(service, "claude-code", session, "contract", {
      focus: { abilities: ["domain:beta-craft"] },
    })
    const text4 = await runClaude({
      hook_event_name: "UserPromptSubmit",
      session_id: session,
      prompt_id: "p2",
      prompt: "Switch to beta only",
      cwd: workDir,
    })
    assert.match(text4, /rizzstructions\.terraform/, "withdrawn ongoing domain emits terraform through Claude Code hook")
    assert.match(text4, /rule:domain:alpha-craft/)
    assert.doesNotMatch(text4, /beta-craft/)

    // 5. Drop beta-craft across compaction -> compaction already removed beta-craft, so zero terraform!
    await postState(service, "claude-code", session, "contract", {
      focus: { abilities: [] },
    })
    const text5 = await runClaude({
      hook_event_name: "SessionStart",
      source: "compact",
      session_id: session,
      cwd: workDir,
    })
    assert.equal(text5, "", "compaction loss emits no terraform notice")

    // Verify history transitions agree with all 5 hook steps.
    const records = readHistoryRecords(historyDir, "claude-code", session)
    assert.equal(records.length, 5)
    assert.deepEqual(records[2]!.deliveries, [])
    assert.deepEqual(records[2]!.transitions, [{ id: "general:cmd-guard", kind: "deactivated", reason: "step-end" }])
    assert.deepEqual(records[3]!.deliveries.map(({ id, form, reason }) => ({ id, form, reason })), [
      { id: "rule:domain:alpha-craft", form: "notice", reason: "withdrawal" },
    ])
    assert.deepEqual(records[3]!.transitions, [{ id: "rule:domain:alpha-craft", kind: "deactivated", reason: "when-false" }])
    assert.deepEqual(records[4]!.deliveries, [])
    assert.deepEqual(records[4]!.transitions, [{ id: "rule:domain:beta-craft", kind: "deactivated", reason: "when-false" }])
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
    rmSync(workDir, { recursive: true, force: true })
  }
})
