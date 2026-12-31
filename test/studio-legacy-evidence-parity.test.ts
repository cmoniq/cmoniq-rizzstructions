/**
 * Verification tests for Studio timeline, live view, offline replay, rizzplay counts,
 * used-text index agreement, and legacy JSONL selection-only evidence quality (`t-58386b`, Part 3 of `t-b75ef8`).
 */
import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { contextSectionText } from "../src/core/context-sections.js"
import {
  startRizzstructionsUiServer,
  type InjectionStepRecord,
  type SessionSummary,
} from "../src/index.js"
import { rizzplayPath, writeStoredRizzplay } from "../src/rizzplays/store.js"
import { countDeliveries, countDeliveriesDetailed, resetDeliveryCountsCache } from "../src/service/delivery-counts.js"
import { readHistoryTrace } from "../src/service/history-trace.js"
import { UsedTexts } from "../src/service/used-texts.js"
import { machine, writeRegistry } from "./rizzplays-test-machine.js"
import { panelSandbox } from "./studio-harness.js"

const RIZZ_ID = "rizzplay:beacon:skill:deploy-guide"

test("t-58386b: mixed legacy and confirmed JSONL histories agree across Studio views, offline replay, rizzplay counts, and used-texts without mutating old files", async () => {
  const { env, dir } = machine()
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  const stateDir = join(dir, "state")
  const historyDir = join(stateDir, "history")
  const usedDir = join(dir, "used-texts")
  mkdirSync(join(historyDir, "archive"), { recursive: true })
  mkdirSync(configDir, { recursive: true })
  writeFileSync(join(configDir, "targets.json"), JSON.stringify({ general: { reminders: [] }, targets: {} }), "utf8")
  writeRegistry(env, { beacon: {} })

  const rizzFile = rizzplayPath(env, "beacon", "any")
  mkdirSync(join(rizzFile, ".."), { recursive: true })
  writeStoredRizzplay(rizzFile, {
    tool: "beacon",
    surface: "any",
    inputHash: "h1",
    compiledAt: "2026-12-30T00:00:00Z",
    rizzplay: {
      schemaVersion: 1,
      tool: "beacon",
      version: "1.0.0",
      sourceRizzdeck: "",
      inputHash: "h1",
      readOnly: true,
      skills: [
        {
          id: "deploy-guide",
          title: "Deploy Guide",
          priority: "normal",
          forms: { full: "Full deploy guide.", brief: "Brief deploy guide.", nudge: "Check deploy." },
        },
      ],
      reminders: [],
      conditionalInstructions: [],
    },
  } as never)

  const now = Date.now()
  const legacyText = contextSectionText(RIZZ_ID, "DEPLOY GUIDE", "Legacy full deploy guide.")
  const confirmedText = contextSectionText(RIZZ_ID, "DEPLOY GUIDE", "Confirmed full deploy guide.")

  // 1. Pre-handoff legacy JSONL file (NO `evidence`, NO `bytes`, NO `selection`, NO `eventId`).
  const legacyFile = join(historyDir, "opencode__legacy-ses.jsonl")
  const legacyContent =
    JSON.stringify({
      seq: 1,
      at: now - 60_000,
      program: "opencode",
      session: "legacy-ses",
      step: 1,
      moment: "prompt",
      scopes: { projectHandbooks: ["acme"], usageManuals: [], craftDomains: [] },
      activePrompts: [{ id: RIZZ_ID, scope: "acme", priority: "normal", windowState: "triggered" }],
      transitions: [{ id: RIZZ_ID, kind: "activated", reason: "trigger" }],
      deliveries: [{ id: RIZZ_ID, scope: "acme", form: "full", reason: "trigger", tokens: 12, text: legacyText }],
    }) + "\n"
  writeFileSync(legacyFile, legacyContent, "utf8")
  const legacyBytesBefore = readFileSync(legacyFile)

  // 2. Mixed session file (old legacy record + queued activation-only + new confirmed delivery + unknown dropped handoff + duplicate confirmed record).
  const mixedFile = join(historyDir, "claude-code__mixed-ses.jsonl")
  const mixedRecords = [
    // Legacy selection-only record (omits `evidence` on disk).
    {
      seq: 1,
      at: now - 30_000,
      program: "claude-code",
      session: "mixed-ses",
      step: 1,
      moment: "prompt",
      scopes: { projectHandbooks: ["acme"], usageManuals: [], craftDomains: [] },
      activePrompts: [{ id: "reminder:old", scope: "", priority: "normal", windowState: "scope" }],
      transitions: [],
      deliveries: [{ id: "reminder:old", scope: "", form: "full", reason: "activation", tokens: 10, text: "Old reminder." }],
    },
    // New confirmed step: activated RIZZ_ID but queued (0 deliveries).
    {
      seq: 2,
      at: now - 20_000,
      eventId: "ev-m-2",
      momentIndex: 0,
      evidence: "confirmed",
      program: "claude-code",
      session: "mixed-ses",
      step: 2,
      moment: "prompt",
      scopes: { projectHandbooks: ["acme"], usageManuals: [], craftDomains: [] },
      activePrompts: [{ id: RIZZ_ID, scope: "acme", priority: "normal", windowState: "triggered" }],
      transitions: [{ id: RIZZ_ID, kind: "activated", reason: "trigger" }],
      deliveries: [],
    },
    // New confirmed step: actually emitted RIZZ_ID.
    {
      seq: 3,
      at: now - 10_000,
      emittedAt: now - 9_950,
      eventId: "ev-m-3",
      momentIndex: 0,
      evidence: "confirmed",
      program: "claude-code",
      session: "mixed-ses",
      step: 3,
      moment: "post-tool",
      scopes: { projectHandbooks: ["acme"], usageManuals: [], craftDomains: [] },
      activePrompts: [{ id: RIZZ_ID, scope: "acme", priority: "normal", windowState: "triggered" }],
      transitions: [],
      deliveries: [
        {
          id: RIZZ_ID,
          scope: "acme",
          form: "full",
          reason: "trigger",
          tokens: 14,
          bytes: Buffer.byteLength(confirmedText, "utf8"),
          emittedAt: now - 9_950,
          boundary: "stdout-write",
          text: confirmedText,
        },
      ],
    },
    // Unknown dropped handoff (must contribute 0 deliveries everywhere).
    {
      seq: 4,
      at: now - 5_000,
      eventId: "ev-m-4",
      momentIndex: 0,
      evidence: "unknown",
      program: "claude-code",
      session: "mixed-ses",
      step: 4,
      moment: "post-tool",
      scopes: { projectHandbooks: ["acme"], usageManuals: [], craftDomains: [] },
      activePrompts: [],
      transitions: [],
      deliveries: [],
    },
  ]
  writeFileSync(mixedFile, mixedRecords.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8")
  const mixedBytesBefore = readFileSync(mixedFile)

  const uiEnv: NodeJS.ProcessEnv = { ...env, RIZZSTRUCTIONS_STATE_DIR: stateDir }
  const ui = await startRizzstructionsUiServer({ configDir, port: 0, env: uiEnv, historyDir })
  try {
    // 1. Offline /api/sessions exposes explicit evidence quality and counts.
    const summaries = (await (await fetch(`${ui.url}/api/sessions`)).json()) as SessionSummary[]
    assert.equal(summaries.length, 2)
    const legacySummary = summaries.find((s) => s.session === "legacy-ses")!
    const mixedSummary = summaries.find((s) => s.session === "mixed-ses")!
    assert.equal(legacySummary.evidence, "selection-only")
    assert.deepEqual(legacySummary.evidenceCounts, { confirmed: 0, unconfirmedLegacy: 0, selectionOnly: 1, unknown: 0 })
    assert.equal(mixedSummary.evidence, "mixed")
    assert.deepEqual(mixedSummary.evidenceCounts, { confirmed: 2, unconfirmedLegacy: 0, selectionOnly: 1, unknown: 1 })
    assert.equal(mixedSummary.totalDeliveries, 2)
    assert.equal(mixedSummary.totalTokens, 24)

    // 2. Offline /api/steps marks legacy records as `selection-only` while keeping text stripped by default.
    const legacySteps = (await (await fetch(`${ui.url}/api/steps?program=opencode&session=legacy-ses`)).json()) as InjectionStepRecord[]
    assert.equal(legacySteps.length, 1)
    assert.equal(legacySteps[0]!.evidence, "selection-only")
    assert.equal(legacySteps[0]!.deliveries[0]!.text, undefined, "text remains redacted by default")

    const mixedSteps = (await (await fetch(`${ui.url}/api/steps?program=claude-code&session=mixed-ses`)).json()) as InjectionStepRecord[]
    assert.deepEqual(
      mixedSteps.map((s) => s.evidence),
      ["selection-only", "confirmed", "confirmed", "unknown"],
    )

    // 3. Studio live view (MIX) + timeline (SWIMLANE) + detail panel agree with offline replay & surface evidence labels!
    const panel = panelSandbox(() => mixedSteps as unknown as Record<string, unknown>[])
    const serialized = JSON.stringify(mixedSteps)
    panel.run(`mixSetSession("claude-code", "mixed-ses", ${serialized})`)
    panel.run(`swimlaneSetSession("claude-code", "mixed-ses", ${serialized})`)
    // Appending a duplicate of step 3 (simulating reconnect overlap) must NOT double count!
    panel.run(`mixAppendRecords(${JSON.stringify([mixedSteps[2]])})`)
    panel.run(`swimlaneAppendRecords(${JSON.stringify([mixedSteps[2]])})`)
    panel.run("mixBindViews()")

    const mixEvidence = JSON.parse(String(panel.run("JSON.stringify(MIX.evidence)"))) as {
      kind: string
      confirmed: number
      selectionOnly: number
      unknown: number
    }
    const swimEvidence = JSON.parse(String(panel.run("JSON.stringify(window.STUDIO_SWIMLANE.evidence())"))) as {
      kind: string
      confirmed: number
      selectionOnly: number
      unknown: number
    }
    assert.equal(mixEvidence.kind, "mixed")
    assert.equal(mixEvidence.selectionOnly, 1)
    assert.equal(mixEvidence.confirmed, 2)
    assert.equal(mixEvidence.unknown, 1)
    assert.deepEqual(swimEvidence, mixEvidence)

    const markers = JSON.parse(
      String(panel.run("JSON.stringify(window.STUDIO_SWIMLANE.markers().map((m) => ({ id: m.id, evidence: m.evidence, tooltip: window.STUDIO_SWIMLANE.describe(m) })))")),
    ) as { id: string; evidence: string; tooltip: string }[]
    assert.equal(markers.length, 2, "only the 2 actual delivery steps have markers (queued and unknown steps have none)")
    assert.equal(markers[0]!.evidence, "selection-only")
    assert.match(markers[0]!.tooltip, /selection only \(legacy\)/)
    assert.equal(markers[1]!.evidence, "confirmed")
    assert.match(markers[1]!.tooltip, /confirmed delivery/)

    panel.run("mixSelect('reminder:old')")
    const detailHtml = panel.element("mixDetail").children.map((c) => c.textContent).join(" ")
    assert.match(detailHtml, /selection only \(legacy\)/, "detail panel visibly marks legacy selection-only records")

    // 4. Rizzdecks API / delivery counts / UsedTexts / CLI trace all agree on mixed fixture!
    const rizzdecks = (await (await fetch(`${ui.url}/api/rizzdecks`)).json()) as {
      tools: { tool: string; rizzes: { id: string; deliveries: number }[] }[]
    }
    const beaconRizz = rizzdecks.tools.find((t) => t.tool === "beacon")?.rizzes.find((r) => r.id === RIZZ_ID)
    assert.equal(beaconRizz?.deliveries, 2, "rizzplay count includes 1 legacy + 1 confirmed delivery")

    const detailed = await countDeliveriesDetailed(historyDir)
    assert.equal(detailed.get(RIZZ_ID)?.count, 2)
    assert.equal(detailed.get(RIZZ_ID)?.confirmedCount, 1)
    assert.equal(detailed.get(RIZZ_ID)?.selectionOnlyCount, 1)
    const simple = await countDeliveries(historyDir)
    assert.equal(simple.get(RIZZ_ID)?.count, 2)

    const used = new UsedTexts(usedDir)
    used.syncFromHistoryDir(historyDir)
    const uses = readFileSync(join(usedDir, "uses.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { session: string; id: string })
    assert.deepEqual(
      uses.map((u) => `${u.session}:${u.id}`).sort(),
      [`legacy-ses:${RIZZ_ID}`, `mixed-ses:${RIZZ_ID}`],
    )

    const trace = readHistoryTrace(historyDir, { tail: 20 }) ?? []
    assert.ok(trace.some((e) => e.sessionID === "legacy-ses" && e.evidence === "selection-only"))
    assert.ok(trace.some((e) => e.sessionID === "mixed-ses" && e.action === "delivered" && e.evidence === "confirmed"))

    // 5. Old files on disk must be byte-for-byte identical after every read surface ran!
    assert.deepEqual(readFileSync(legacyFile), legacyBytesBefore, "legacy JSONL file must remain byte-identical after reading")
    assert.deepEqual(readFileSync(mixedFile), mixedBytesBefore, "mixed JSONL file must remain byte-identical after reading")
  } finally {
    resetDeliveryCountsCache(historyDir)
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
