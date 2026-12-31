/**
 * Idempotency verification for `delivery-counts.ts` and `used-texts.ts` (`t-5f1bec`, Part 2 of `t-b75ef8`).
 *
 * Covers duplicate, delayed, missing, and out-of-order results, multi-moment requests,
 * archive rollover, reconnect, and restart without double counting, verifying agreement
 * between history records, rizzplay counts, and the used-text index.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { contextSectionText } from "../src/core/context-sections.js"
import {
  HistoryStore,
  startRizzstructionsService,
  type InjectionStepRecord,
  type ServiceEventAnswer,
  type ServiceHandoffReport,
  type TargetRegistry,
} from "../src/index.js"
import {
  countDeliveries,
  countDeliveriesDetailed,
  resetDeliveryCountsCache,
} from "../src/service/delivery-counts.js"
import { UsedTexts, type UsedTextLine } from "../src/service/used-texts.js"
import { machine, writeRegistry } from "./rizzplays-test-machine.js"

const RIZZ_SKILL = "rizzplay:beacon:skill:deploy-check"
const RIZZ_INSTR = "rizzplay:beacon:instruction:verify-push"

function makeStep(overrides: Partial<InjectionStepRecord> & { seq: number; at: number }): InjectionStepRecord {
  return {
    program: "claude-code",
    session: "s1",
    step: overrides.seq,
    moment: "prompt",
    scopes: { projectHandbooks: ["acme"], usageManuals: [], craftDomains: [] },
    activePrompts: [],
    transitions: [],
    deliveries: [],
    ...overrides,
  }
}

function readUses(dir: string): UsedTextLine[] {
  const path = join(dir, "uses.jsonl")
  if (!existsSync(path)) return []
  return readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as UsedTextLine)
}

test("t-5f1bec: duplicate, delayed, missing, out-of-order, withdrawal, and activation-only records never double count or miscount", async () => {
  const root = mkdtempSync(join(tmpdir(), "rizz-t5f1bec-edge-"))
  const historyDir = join(root, "history")
  const usedDir = join(root, "used-texts")
  mkdirSync(join(historyDir, "archive"), { recursive: true })

  try {
    const file = join(historyDir, "claude-code__s1.jsonl")
    const skillText = contextSectionText(RIZZ_SKILL, "DEPLOY CHECK", "Always check deploy state.")
    const instrText = contextSectionText(RIZZ_INSTR, "VERIFY PUSH", "Check branch before push.")

    const records: InjectionStepRecord[] = [
      // 1. Activation only (queued, nothing emitted yet) -> 0 counts, 0 used texts.
      makeStep({
        seq: 1,
        at: 1000,
        eventId: "ev-1",
        momentIndex: 0,
        evidence: "confirmed",
        activePrompts: [{ id: RIZZ_SKILL, priority: "normal", windowState: "triggered" }],
        transitions: [{ id: RIZZ_SKILL, kind: "activated", reason: "trigger" }],
        deliveries: [],
      }),
      // 2. Confirmed emission of RIZZ_SKILL (delayed emittedAt = 2500 > at = 2000).
      makeStep({
        seq: 2,
        at: 2000,
        emittedAt: 2500,
        eventId: "ev-2",
        momentIndex: 0,
        evidence: "confirmed",
        deliveries: [{ id: RIZZ_SKILL, form: "full", reason: "trigger", tokens: 8, bytes: Buffer.byteLength(skillText, "utf8"), emittedAt: 2500, text: skillText }],
      }),
      // 3. Duplicate record with same eventId + momentIndex (e.g. crash/replay duplicate) -> must NOT double count!
      makeStep({
        seq: 3,
        at: 2000,
        emittedAt: 2500,
        eventId: "ev-2",
        momentIndex: 0,
        evidence: "confirmed",
        deliveries: [{ id: RIZZ_SKILL, form: "full", reason: "trigger", tokens: 8, bytes: Buffer.byteLength(skillText, "utf8"), emittedAt: 2500, text: skillText }],
      }),
      // 4. Out-of-order earlier multi-moment step (momentIndex 0 & 1 of ev-multi).
      makeStep({
        seq: 4,
        at: 3000,
        emittedAt: 3100,
        eventId: "ev-multi",
        moment: "prompt",
        momentIndex: 0,
        evidence: "confirmed",
        deliveries: [{ id: RIZZ_INSTR, form: "full", reason: "trigger", tokens: 6, bytes: Buffer.byteLength(instrText, "utf8"), emittedAt: 3100, text: instrText }],
      }),
      makeStep({
        seq: 5,
        at: 3000,
        emittedAt: 3200,
        eventId: "ev-multi",
        moment: "post-tool",
        momentIndex: 1,
        evidence: "confirmed",
        deliveries: [{ id: RIZZ_INSTR, form: "nudge", reason: "trigger", tokens: 2, bytes: 12, emittedAt: 3200, text: "Check push." }],
      }),
      // 5. Unknown/missing handoff record -> must NOT count or populate used texts.
      makeStep({
        seq: 6,
        at: 4000,
        eventId: "ev-unknown",
        momentIndex: 0,
        evidence: "unknown",
        deliveries: [{ id: RIZZ_SKILL, form: "full", reason: "trigger", tokens: 8, text: skillText }],
      }),
      // 6. Withdrawal notice -> must NOT count as a delivery of the rizz.
      makeStep({
        seq: 7,
        at: 5000,
        emittedAt: 5050,
        eventId: "ev-withdraw",
        momentIndex: 0,
        evidence: "confirmed",
        deliveries: [{ id: RIZZ_SKILL, form: "notice", reason: "withdrawal", tokens: 3, text: "Withdrawn." }],
      }),
      // 7. Out-of-order earlier confirmed record written later in the stream.
      makeStep({
        seq: 8,
        at: 1500,
        emittedAt: 1550,
        eventId: "ev-early-ooo",
        momentIndex: 0,
        evidence: "confirmed",
        deliveries: [{ id: RIZZ_SKILL, form: "brief", reason: "trigger", tokens: 4, text: "Brief deploy check." }],
      }),
    ]
    writeFileSync(file, records.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8")

    const counts1 = await countDeliveries(historyDir)
    assert.deepEqual(counts1.get(RIZZ_SKILL), { count: 2, lastAt: 2500 }, "RIZZ_SKILL counted once for full + once for brief, ignoring duplicate, unknown, activation-only, and withdrawal")
    assert.deepEqual(counts1.get(RIZZ_INSTR), { count: 2, lastAt: 3200 }, "multi-moment request counts momentIndex 0 and 1 separately with emittedAt")

    const detailed = await countDeliveriesDetailed(historyDir)
    assert.equal(detailed.get(RIZZ_SKILL)?.confirmedCount, 2)
    assert.equal(detailed.get(RIZZ_SKILL)?.selectionOnlyCount, 0)

    // Sync UsedTexts twice (simulating reconnect/replay/restart) -> only the ONE full skill is indexed!
    const used = new UsedTexts(usedDir)
    used.syncFromHistoryDir(historyDir)
    used.syncFromHistoryDir(historyDir)
    new UsedTexts(usedDir).syncFromHistoryDir(historyDir)
    const uses = readUses(usedDir)
    assert.equal(uses.length, 1, "only full form of skill populates used-texts, once per session")
    assert.equal(uses[0]!.id, RIZZ_SKILL)
    assert.equal(uses[0]!.at, new Date(2500).toISOString(), "used-text timestamp reflects actual emittedAt")
    assert.equal(readdirSync(join(usedDir, "texts")).length, 1)
  } finally {
    resetDeliveryCountsCache(historyDir)
    rmSync(root, { recursive: true, force: true })
  }
})

test("t-5f1bec: archive rollover, temporary live+archive overlap, reconnect and restart keep counts and used-texts invariant", async () => {
  const root = mkdtempSync(join(tmpdir(), "rizz-t5f1bec-rollover-"))
  const historyDir = join(root, "history")
  const usedDir = join(root, "used-texts")
  mkdirSync(join(historyDir, "archive"), { recursive: true })

  try {
    const liveFile = join(historyDir, "opencode__s-roll.jsonl")
    const archiveFile = join(historyDir, "archive", "opencode__s-roll.jsonl")
    const fullText = contextSectionText(RIZZ_SKILL, "DEPLOY CHECK", "Verify target before deploying.")

    const line1 = JSON.stringify(
      makeStep({
        program: "opencode",
        session: "s-roll",
        seq: 1,
        at: 10_000,
        emittedAt: 10_050,
        eventId: "ev-roll-1",
        momentIndex: 0,
        evidence: "confirmed",
        deliveries: [{ id: RIZZ_SKILL, form: "full", reason: "activation", tokens: 7, bytes: Buffer.byteLength(fullText, "utf8"), emittedAt: 10_050, text: fullText }],
      }),
    )
    const line2 = JSON.stringify(
      makeStep({
        program: "opencode",
        session: "s-roll",
        seq: 2,
        at: 20_000,
        emittedAt: 20_080,
        eventId: "ev-roll-2",
        momentIndex: 0,
        evidence: "confirmed",
        deliveries: [{ id: RIZZ_INSTR, form: "full", reason: "trigger", tokens: 5, text: "Verify push." }],
      }),
    )
    writeFileSync(liveFile, `${line1}\n${line2}\n`, "utf8")

    const beforeRollover = await countDeliveries(historyDir)
    assert.deepEqual(beforeRollover.get(RIZZ_SKILL), { count: 1, lastAt: 10_050 })
    assert.deepEqual(beforeRollover.get(RIZZ_INSTR), { count: 1, lastAt: 20_080 })

    // Simulate rollover overlap where archive copy exists alongside live file simultaneously.
    copyFileSync(liveFile, archiveFile)
    const duringOverlap = await countDeliveries(historyDir)
    assert.deepEqual(duringOverlap.get(RIZZ_SKILL), beforeRollover.get(RIZZ_SKILL), "live+archive overlap must not double count")
    assert.deepEqual(duringOverlap.get(RIZZ_INSTR), beforeRollover.get(RIZZ_INSTR), "live+archive overlap must not double count")

    // Complete rollover: move live file into archive.
    renameSync(liveFile, archiveFile)
    const afterRollover = await countDeliveries(historyDir)
    assert.deepEqual(afterRollover.get(RIZZ_SKILL), beforeRollover.get(RIZZ_SKILL))
    assert.deepEqual(afterRollover.get(RIZZ_INSTR), beforeRollover.get(RIZZ_INSTR))

    // Simulate process restart (cache cleared) -> identical counts.
    resetDeliveryCountsCache(historyDir)
    const afterRestart = await countDeliveries(historyDir)
    assert.deepEqual(afterRestart.get(RIZZ_SKILL), beforeRollover.get(RIZZ_SKILL))
    assert.deepEqual(afterRestart.get(RIZZ_INSTR), beforeRollover.get(RIZZ_INSTR))

    // UsedTexts agrees across rollover and restart.
    const used = new UsedTexts(usedDir)
    used.syncFromHistoryDir(historyDir)
    const uses = readUses(usedDir)
    assert.equal(uses.length, 1)
    assert.equal(uses[0]!.id, RIZZ_SKILL)
  } finally {
    resetDeliveryCountsCache(historyDir)
    rmSync(root, { recursive: true, force: true })
  }
})

test("t-5f1bec: live service duplicate POST /handoff, multi-moment request, and restart agree across history, delivery counts, and used-texts", async () => {
  const { env, dir } = machine()
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  const stateDir = join(dir, "state")
  const dataDir = join(dir, "data")
  const serviceEnv: NodeJS.ProcessEnv = {
    ...env,
    HOME: dir,
    XDG_STATE_HOME: stateDir,
    XDG_DATA_HOME: dataDir,
    RIZZSTRUCTIONS_STATE_DIR: join(stateDir, "rizzstructions"),
  }
  const historyDir = join(stateDir, "rizzstructions", "history")
  const usedDir = join(dataDir, "rizzstructions", "used-texts")
  writeRegistry(serviceEnv, { rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" }, quotapus: { enabled: false }, squirrelevant: { enabled: false } })
  mkdirSync(configDir, { recursive: true })
  writeFileSync(join(configDir, "acme.md"), "Acme handbook full rules.", "utf8")
  const registry: TargetRegistry = {
    general: { reminders: [] },
    targets: {
      acme: {
        description: "Acme",
        rules: "acme.md",
        rulesBrief: "Acme brief.",
        rulesNudge: "Acme.",
        match: { keywords: ["acme"] },
      },
    },
  }
  writeFileSync(join(configDir, "targets.json"), JSON.stringify(registry, null, 2), "utf8")

  const post = async <T>(url: string, route: string, body: unknown): Promise<T> => {
    const res = await fetch(`${url}${route}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
    const text = await res.text()
    assert.equal(res.status, 200, text)
    return JSON.parse(text) as T
  }

  const service1 = await startRizzstructionsService({ configDir, port: 0, announce: true, env: serviceEnv })
  try {
    await post(service1.url, "/state", {
      program: "claude-code",
      session: "s-svc",
      namespace: "target",
      value: { handbooks: ["acme"], derived: true, unmatched: false, skills: [], lastPrompt: "", useTargets: [], activeDomains: [] },
    })
    // Multi-moment request (prompt + post-tool) with duplicate POST /handoff confirmation.
    const ev = await post<ServiceEventAnswer>(service1.url, "/event", {
      program: "claude-code",
      session: "s-svc",
      moments: ["prompt", "post-tool"],
      commitMode: "handoff",
      eventId: "ev-svc-1",
      eventKind: "tool.after",
      overrides: { prompt: "work on acme", tool: "bash", command: "ls" },
    })
    assert.ok(ev.handoff?.awaitsConfirmation)
    const report: ServiceHandoffReport = {
      program: "claude-code",
      session: "s-svc",
      eventId: "ev-svc-1",
      epoch: ev.handoff.epoch,
      sayStatus: "emitted",
      sayBoundary: "stdout-write",
    }
    const first = await post<{ ok: true; applied: boolean; reason: string }>(service1.url, "/handoff", report)
    const dup = await post<{ ok: true; applied: boolean; reason: string }>(service1.url, "/handoff", report)
    assert.equal(first.applied, true)
    assert.equal(dup.applied, false)
    assert.equal(dup.reason, "duplicate")
  } finally {
    await service1.close()
  }

  // Restart service and send a follow-up prompt (handbook already held -> no duplicate delivery or used-text).
  const service2 = await startRizzstructionsService({ configDir, port: 0, announce: true, env: serviceEnv })
  try {
    const ev2 = await post<ServiceEventAnswer>(service2.url, "/event", {
      program: "claude-code",
      session: "s-svc",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-svc-2",
      eventKind: "prompt",
      overrides: { prompt: "continue acme" },
    })
    assert.equal(ev2.handoff?.awaitsConfirmation, false)
  } finally {
    await service2.close()
  }

  try {
    const reader = new HistoryStore({ dir: historyDir, readOnly: true })
    const records = reader.read({ program: "claude-code", session: "s-svc", includeText: true })
    assert.equal(records.length, 3, "2 moments from ev-svc-1 + 1 moment from ev-svc-2")
    const fullAcmeDeliveries = records.flatMap((r) => r.deliveries).filter((d) => d.id === "rule:target:acme" && d.form === "full")
    assert.equal(fullAcmeDeliveries.length, 1, "handbook delivered exactly once across duplicate handoff and restart")

    const uses = readUses(usedDir)
    assert.deepEqual(uses.map((u) => u.id), ["rule:target:acme"], "used-texts agrees with history without double counting")
  } finally {
    resetDeliveryCountsCache(historyDir)
    rmSync(dir, { recursive: true, force: true })
  }
})
