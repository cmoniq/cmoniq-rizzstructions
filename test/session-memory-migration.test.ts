import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { RizzstructionsEngine, type ConditionalInstruction } from "../src/index.js"
import { digestText } from "../src/core/known-text.js"
import { freshLedger, type SessionRuntime } from "../src/core/ledger.js"
import { executeUnifiedStep } from "../src/core/session-ledger.js"
import { SessionStore } from "../src/core/session-store.js"
import { SessionMemory } from "../src/service/session-memory.js"
import {
  isUnconfirmedLegacyLedger,
  LEGACY_SESSION_MEMORY_SCHEMA,
  SESSION_MEMORY_SCHEMA,
  type KeptSessionV2,
} from "../src/service/session-memory-migration.js"

const NOW = Date.UTC(2026, 11, 30, 12, 0, 0)

function withFolder(run: (folder: string) => Promise<void> | void): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), "rizz-mem-mig-"))
  return Promise.resolve(run(folder)).finally(() => rmSync(folder, { recursive: true, force: true }))
}

function snapshotFile(folder: string, key: string): string {
  return join(folder, `${key.replace(/[^a-zA-Z0-9._-]/g, "_")}.json`)
}

function sampleRules(): ConditionalInstruction[] {
  return [
    {
      id: "rule:domain:craft",
      owner: "project-handbooks",
      label: "craft",
      on: ["prompt", "tool.after", "compaction"],
      forms: { full: "CRAFT FULL", brief: "CRAFT BRIEF", nudge: "CRAFT NUDGE" },
    },
    {
      id: "skill:always-skill",
      owner: "skills",
      label: "always-skill",
      ability: "skill:always-skill",
      on: ["prompt", "tool.after", "compaction"],
      forms: { full: "ALWAYS SKILL FULL", brief: "ALWAYS BRIEF", nudge: "ALWAYS NUDGE" },
    },
    {
      id: "skill:waiting-skill",
      owner: "skills",
      label: "waiting-skill",
      ability: "skill:waiting-skill",
      on: ["prompt", "tool.after", "compaction"],
      trigger: { when: { commandMatches: "\\bdeploy\\b" }, followUpAction: "Follow waiting-skill." },
      forms: { full: "WAITING SKILL FULL", brief: "WAITING BRIEF", nudge: "WAITING NUDGE" },
    },
    {
      id: "skill:idle-skill",
      owner: "skills",
      label: "idle-skill",
      ability: "skill:idle-skill",
      on: ["prompt", "tool.after", "compaction"],
      trigger: { when: { commandMatches: "\\blint\\b" }, followUpAction: "Follow idle-skill." },
      forms: { full: "IDLE SKILL FULL", brief: "IDLE BRIEF", nudge: "IDLE NUDGE" },
    },
  ]
}

function runtimeFromEngine(engine: RizzstructionsEngine, key: string): SessionRuntime {
  const store = new SessionStore(() => NOW)
  store.importSessions(engine.exportSessions())
  return store.runtime(key)
}

test("t-7059b6 (Checks 1, 2, 4): migrating legacy schema v2 snapshot preserves held state without replay, preserves eligibility, and never treats migrated records as confirmed emission", () =>
  withFolder(async (folder) => {
    const key = "claude-code/ses-legacy-1"
    const v2: KeptSessionV2 = {
      schema: LEGACY_SESSION_MEMORY_SCHEMA,
      savedAt: NOW,
      runtime: {
        sessionID: key,
        createdAt: NOW - 60_000,
        turn: 3,
        toolCalls: 4,
        steps: 7,
        state: [["target", { handbooks: ["app"], derived: true, unmatched: false, skills: [], lastPrompt: "work" }]],
        notes: [["chain:surfaced-links", ["src/a.ts"]]],
        rules: [
          [
            "rule:domain:craft",
            {
              ...freshLedger(),
              fires: 1,
              matches: 2,
              lastFiredAt: NOW - 5000,
              lastTurnFired: 1,
              knownText: digestText("CRAFT FULL"),
              active: true,
              activatedTurn: 1,
            },
          ],
        ],
      },
      heldSkills: [
        ["always-skill", digestText("ALWAYS SKILL FULL")],
        ["waiting-skill", digestText("WAITING SKILL FULL")],
      ],
      joinedSkills: ["waiting-skill"],
      idleSkills: [],
      calledManuals: ["billing"],
      recentPaths: ["src/a.ts"],
      reported: ["model-unavailable"],
      advisedTarget: "claude/general",
      nudgedWakeUps: ["t-111"],
      awaitsCompaction: false,
    }
    writeFileSync(snapshotFile(folder, key), JSON.stringify(v2), "utf8")

    const engine = new RizzstructionsEngine({ now: () => NOW })
    const memory = new SessionMemory(folder, () => NOW)
    assert.equal(memory.holds(key), true)
    memory.recall(engine, key)

    const [snap] = engine.exportSessions()
    assert.ok(snap)
    const byId = new Map(snap.rules)

    // Check 4: Every migrated held record is explicitly "unconfirmed-legacy" — NEVER "confirmed"!
    assert.equal(byId.get("rule:domain:craft")?.emissionStatus, "unconfirmed-legacy")
    assert.equal(byId.get("skill:always-skill")?.emissionStatus, "unconfirmed-legacy")
    assert.equal(byId.get("skill:waiting-skill")?.emissionStatus, "unconfirmed-legacy")
    assert.equal(isUnconfirmedLegacyLedger(byId.get("rule:domain:craft")!), true)
    assert.equal(isUnconfirmedLegacyLedger(byId.get("skill:waiting-skill")!), true)
    assert.notEqual(byId.get("rule:domain:craft")?.emissionStatus, "confirmed")
    assert.notEqual(byId.get("skill:always-skill")?.emissionStatus, "confirmed")

    // Check 2: No unintended replay for held rule/skills, and idle-skill remains eligible to trigger.
    const rt = runtimeFromEngine(engine, key)
    const rules = sampleRules()
    const unrelated = await executeUnifiedStep({
      rt,
      ctx: { sessionID: key, event: "prompt", payload: { text: "continue" }, turn: rt.turn, toolCalls: rt.toolCalls, now: NOW, state: (ns) => rt.state.get(ns) as never, notes: rt.notes },
      event: "prompt",
      rules,
      machineEnv: [],
      observeOnly: false,
      sink: { pushTranscript: () => {} },
    })
    assert.deepEqual(unrelated.deliveries, [], "migrated held rules and skills must not replay unexpectedly")

    // Eligible un-triggered skill still triggers cleanly and gets confirmed emission status!
    const triggered = await executeUnifiedStep({
      rt,
      ctx: { sessionID: key, event: "tool.after", payload: { tool: "bash", command: "lint src" }, turn: rt.turn, toolCalls: rt.toolCalls, now: NOW, state: (ns) => rt.state.get(ns) as never, notes: rt.notes },
      event: "tool.after",
      rules,
      machineEnv: [],
      observeOnly: false,
      sink: { pushTranscript: () => {} },
    })
    assert.deepEqual(triggered.deliveries.map((d) => [d.ruleId, d.form]), [["skill:idle-skill", "full"]])
    assert.equal(rt.rules.get("skill:idle-skill")?.emissionStatus, "confirmed")
    // Previously migrated unconfirmed entries stay unconfirmed until freshly emitted!
    assert.equal(rt.rules.get("rule:domain:craft")?.emissionStatus, "unconfirmed-legacy")
  }))

test("t-7059b6 (Check 1): restoring legacy v2 and new v3 snapshots across restart preserves pending compaction and idle pruning", () =>
  withFolder(async (folder) => {
    // Part A: Legacy schema v2 with awaitsCompaction: true AND an idle waiting skill.
    const legacyKey = "codex/ses-compact-v2"
    const v2Compact: KeptSessionV2 = {
      schema: LEGACY_SESSION_MEMORY_SCHEMA,
      savedAt: NOW,
      runtime: {
        sessionID: legacyKey,
        createdAt: NOW - 60_000,
        turn: 2,
        toolCalls: 2,
        steps: 4,
        state: [],
        notes: [],
        rules: [
          [
            "rule:domain:craft",
            {
              ...freshLedger(),
              fires: 1,
              matches: 2,
              lastFiredAt: NOW - 5000,
              lastTurnFired: 1,
              knownText: undefined,
              isLostByCompaction: true,
              active: true,
              activatedTurn: 1,
            },
          ],
        ],
      },
      heldSkills: [
        ["always-skill", digestText("ALWAYS SKILL FULL")],
        ["idle-skill", digestText("IDLE SKILL FULL")],
      ],
      joinedSkills: ["idle-skill"],
      idleSkills: ["idle-skill"],
      calledManuals: [],
      recentPaths: [],
      reported: [],
      awaitsCompaction: true,
    }
    writeFileSync(snapshotFile(folder, legacyKey), JSON.stringify(v2Compact), "utf8")

    const engV2 = new RizzstructionsEngine({ now: () => NOW })
    const memV2 = new SessionMemory(folder, () => NOW)
    memV2.recall(engV2, legacyKey)
    assert.equal(engV2.hasPendingCompaction(legacyKey), true)

    const rtV2 = runtimeFromEngine(engV2, legacyKey)
    assert.equal(rtV2.pendingCompaction, true)
    assert.equal(rtV2.rules.get("skill:always-skill")?.isLostByCompaction, true)
    assert.equal(rtV2.rules.get("skill:always-skill")?.knownText, undefined)
    assert.equal(rtV2.rules.get("skill:idle-skill")?.isIdle, true)

    // Next speakable prompt flushes pending compaction:
    // - rule:domain:craft & skill:always-skill recover with reason "compaction"
    // - skill:idle-skill was already idle before compaction -> pruned silently!
    const flushedV2 = await executeUnifiedStep({
      rt: rtV2,
      ctx: { sessionID: legacyKey, event: "prompt", payload: { text: "unrelated" }, turn: rtV2.turn, toolCalls: rtV2.toolCalls, now: NOW, state: (ns) => rtV2.state.get(ns) as never, notes: rtV2.notes },
      event: "prompt",
      rules: sampleRules(),
      machineEnv: [],
      observeOnly: false,
      sink: { pushTranscript: () => {} },
    })
    assert.deepEqual(
      flushedV2.deliveries.map((d) => [d.ruleId, d.reason]),
      [
        ["rule:domain:craft", "compaction"],
        ["skill:always-skill", "compaction"],
      ],
    )
    assert.equal(rtV2.rules.get("skill:idle-skill")?.active, false)
    assert.equal(rtV2.pendingCompaction, undefined)

    // Part B: New schema v3 snapshot with pendingCompaction survives restart cleanly!
    const v3Key = "antigravity/ses-compact-v3"
    const engV3Before = new RizzstructionsEngine({ now: () => NOW })
    const storeV3 = new SessionStore(() => NOW)
    const rtBefore = storeV3.runtime(v3Key)
    rtBefore.turn = 2
    rtBefore.pendingCompaction = true
    rtBefore.rules.set("rule:domain:craft", {
      ...freshLedger(),
      fires: 1,
      matches: 1,
      lastFiredAt: NOW - 1000,
      lastTurnFired: 1,
      isLostByCompaction: true,
      active: true,
      activatedTurn: 1,
      emissionStatus: "confirmed",
    })
    engV3Before.importSessions(storeV3.exportSessions())
    const memV3Save = new SessionMemory(folder, () => NOW)
    memV3Save.keep(engV3Before, v3Key)

    const rawSaved = JSON.parse(readFileSync(snapshotFile(folder, v3Key), "utf8")) as { schema: number; awaitsCompaction: boolean }
    assert.equal(rawSaved.schema, SESSION_MEMORY_SCHEMA)
    assert.equal(rawSaved.awaitsCompaction, true)

    const engV3After = new RizzstructionsEngine({ now: () => NOW })
    const memV3Load = new SessionMemory(folder, () => NOW)
    memV3Load.recall(engV3After, v3Key)
    const rtAfter = runtimeFromEngine(engV3After, v3Key)
    assert.equal(rtAfter.pendingCompaction, true)
    assert.equal(rtAfter.rules.get("rule:domain:craft")?.isLostByCompaction, true)
    assert.equal(rtAfter.rules.get("rule:domain:craft")?.emissionStatus, "confirmed")
  }))

test("t-7059b6 (Checks 2, 3): cross-program isolation and targeted deletion free only the intended session", () =>
  withFolder(async (folder) => {
    const claudeKey = "claude-code/shared-sid"
    const opencodeKey = "opencode/shared-sid"
    const siblingKey = "claude-code/other-sid"

    const memory = new SessionMemory(folder, () => NOW)
    for (const [key, turn, manual] of [
      [claudeKey, 2, "billing"],
      [opencodeKey, 5, "ledger"],
      [siblingKey, 7, "auth"],
    ] as const) {
      const eng = new RizzstructionsEngine({ now: () => NOW })
      for (let i = 0; i < turn; i++) eng.noteUserPrompt(key)
      await eng.evaluate(key, "compaction", {}, { pushTranscript: () => {} }, { observeOnly: true })
      memory.calledManuals.set(key, new Set([manual]))
      memory.recentPaths.set(key, [`src/${manual}.ts`])
      memory.advisedTargets.set(key, `target/${manual}`)
      memory.keep(eng, key)
    }

    assert.equal(readdirSync(folder).length, 3)

    // Delete ONLY claude-code/shared-sid.
    memory.forget(claudeKey)

    assert.equal(memory.holds(claudeKey), false)
    assert.equal(memory.calledManuals.has(claudeKey), false)
    assert.equal(readdirSync(folder).length, 2)

    // Same session id on another program ("opencode/shared-sid") AND sibling session on same program stay completely intact!
    const reloaded = new SessionMemory(folder, () => NOW)
    assert.equal(reloaded.holds(claudeKey), false)
    assert.equal(reloaded.holds(opencodeKey), true)
    assert.equal(reloaded.holds(siblingKey), true)

    const engOpenCode = new RizzstructionsEngine({ now: () => NOW })
    reloaded.recall(engOpenCode, opencodeKey)
    assert.equal(engOpenCode.turnOf(opencodeKey), 5)
    assert.deepEqual([...reloaded.calledManuals.get(opencodeKey)!], ["ledger"])
    assert.equal(reloaded.advisedTargets.get(opencodeKey), "target/ledger")
    assert.equal(engOpenCode.hasPendingCompaction(opencodeKey), true)

    const engSibling = new RizzstructionsEngine({ now: () => NOW })
    reloaded.recall(engSibling, siblingKey)
    assert.equal(engSibling.turnOf(siblingKey), 7)
    assert.deepEqual([...reloaded.calledManuals.get(siblingKey)!], ["auth"])
  }))
