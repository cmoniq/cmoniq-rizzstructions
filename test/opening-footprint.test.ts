/**
 * Verification tests for the reproducible opening-footprint summary (`t-49f618`, Part 4 of `t-b75ef8`).
 */
import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import {
  formatOpeningFootprint,
  summarizeOpeningFootprint,
  type InjectionStepRecord,
} from "../src/index.js"
import {
  BASELINE_IDS,
  materializeBaselineWorkspace,
  SANITIZED_HOST,
} from "./fixtures/baseline-playbook-fixture.js"
import { runBaselineIdeHook, startBaselineServiceHarness } from "./fixtures/baseline-runtime-fixture.js"
import { runCliInProcess } from "./in-process-cli.js"

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..")

const CROWDED_FOCUS = [
  `target:${BASELINE_IDS.handbook}`,
  `domain:${BASELINE_IDS.domain}`,
  `domain:${BASELINE_IDS.overflowDomain}`,
] as const

test("t-49f618: sparse mixed history produces reproducible identical output with exact denominators and keeps legacy files untouched", () => {
  const root = mkdtempSync(join(tmpdir(), "rizz-t49f618-sparse-"))
  const historyDir = join(root, "history")
  mkdirSync(join(historyDir, "archive"), { recursive: true })

  try {
    // 1. Confirmed sparse session A (live)
    const recA: InjectionStepRecord = {
      seq: 1,
      at: 1000,
      emittedAt: 1010,
      eventId: "ev-a-1",
      momentIndex: 0,
      evidence: "confirmed",
      program: "claude-code",
      session: "s-a",
      step: 1,
      moment: "prompt",
      scopes: { projectHandbooks: [], usageManuals: [], craftDomains: [] },
      activePrompts: [],
      transitions: [],
      deliveries: [{ id: "reminder:a", form: "full", reason: "activation", tokens: 10, bytes: 400 }],
      selection: {
        selectedBytes: 400,
        emittedBytes: 400,
        emittedMessageBytes: 400,
        selectedCount: 1,
        emittedCount: 1,
        deferredCount: 0,
        refusedCount: 0,
        downgradedCount: 0,
      },
    }
    writeFileSync(join(historyDir, "claude-code__s-a.jsonl"), `${JSON.stringify(recA)}\n`, "utf8")

    // 2. Confirmed sparse session B (archived, 0 deliveries at opening, 1 refused)
    const recB: InjectionStepRecord = {
      seq: 1,
      at: 2000,
      eventId: "ev-b-1",
      momentIndex: 0,
      evidence: "confirmed",
      program: "opencode",
      session: "s-b",
      step: 1,
      moment: "prompt",
      scopes: { projectHandbooks: [], usageManuals: [], craftDomains: [] },
      activePrompts: [],
      transitions: [],
      deliveries: [],
      selection: {
        selectedBytes: 200,
        emittedBytes: 0,
        emittedMessageBytes: 0,
        selectedCount: 1,
        emittedCount: 0,
        deferredCount: 0,
        refusedCount: 1,
        downgradedCount: 0,
      },
    }
    writeFileSync(join(historyDir, "archive", "opencode__s-b.jsonl"), `${JSON.stringify(recB)}\n`, "utf8")

    // 3. Tool-only session with no `prompt` opening -> excluded from opening denominators
    const recToolOnly: InjectionStepRecord = {
      seq: 1,
      at: 3000,
      eventId: "ev-t-1",
      momentIndex: 0,
      evidence: "confirmed",
      program: "claude-code",
      session: "s-tool-only",
      step: 1,
      moment: "post-tool",
      scopes: { projectHandbooks: [], usageManuals: [], craftDomains: [] },
      activePrompts: [],
      transitions: [],
      deliveries: [{ id: "rule:x", form: "full", reason: "trigger", tokens: 5, bytes: 9999 }],
    }
    writeFileSync(join(historyDir, "claude-code__s-tool-only.jsonl"), `${JSON.stringify(recToolOnly)}\n`, "utf8")

    // 4. Legacy selection-only session (no `evidence` field on disk)
    const legacyFile = join(historyDir, "opencode__s-legacy.jsonl")
    const legacyRaw =
      JSON.stringify({
        seq: 1,
        at: 4000,
        program: "opencode",
        session: "s-legacy",
        step: 1,
        moment: "prompt",
        scopes: { projectHandbooks: [], usageManuals: [], craftDomains: [] },
        activePrompts: [],
        transitions: [],
        deliveries: [{ id: "reminder:old", form: "full", reason: "activation", tokens: 20, text: "x".repeat(500) }],
      }) + "\n"
    writeFileSync(legacyFile, legacyRaw, "utf8")
    const legacyBefore = readFileSync(legacyFile)

    // 5. Unknown handoff session (dropped before confirmation)
    const recUnknown: InjectionStepRecord = {
      seq: 1,
      at: 5000,
      eventId: "ev-u-1",
      momentIndex: 0,
      evidence: "unknown",
      program: "claude-code",
      session: "s-unknown",
      step: 1,
      moment: "prompt",
      scopes: { projectHandbooks: [], usageManuals: [], craftDomains: [] },
      activePrompts: [],
      transitions: [],
      deliveries: [],
    }
    writeFileSync(join(historyDir, "claude-code__s-unknown.jsonl"), `${JSON.stringify(recUnknown)}\n`, "utf8")

    const run1 = summarizeOpeningFootprint(historyDir)
    const run2 = summarizeOpeningFootprint(historyDir)
    assert.deepEqual(run1, run2, "running twice must return identical output")
    assert.equal(JSON.stringify(run1), JSON.stringify(run2))

    assert.deepEqual(run1.denominators, {
      sessionsInspected: 5,
      sessionsWithOpening: 4,
      excludedSessionsWithoutOpening: 1,
      confirmedOpeningSessions: 2,
      selectionOnlyOpeningSessions: 1,
      unconfirmedLegacyOpeningSessions: 0,
      unknownOpeningSessions: 1,
    })
    assert.equal(run1.confirmed.sessions, 2)
    assert.equal(run1.confirmed.totalSelectedBytes, 600)
    assert.equal(run1.confirmed.totalEmittedBytes, 400)
    assert.equal(run1.confirmed.meanSelectedBytes, 300)
    assert.equal(run1.confirmed.meanEmittedBytes, 200)
    assert.equal(run1.confirmed.totalDeferredCount, 0)
    assert.equal(run1.confirmed.totalRefusedCount, 1)
    assert.equal(run1.confirmed.openingsWithRefusal, 1)
    assert.equal(run1.confirmed.crowdedOpeningRate, 0)

    assert.deepEqual(run1.legacySelectionOnly, {
      sessions: 1,
      selectionOnlySessions: 1,
      unconfirmedLegacySessions: 0,
      totalEstimatedSelectedBytes: 500,
      meanEstimatedSelectedBytes: 500,
    })

    // Legacy file untouched byte-for-byte.
    assert.deepEqual(readFileSync(legacyFile), legacyBefore)

    const formatted = formatOpeningFootprint(run1).join("\n")
    assert.match(formatted, /5 session\(s\) inspected; 4 with opening prompt, 1 excluded without prompt/)
    assert.match(formatted, /legacy selection-only \(n=1\)/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("WF-RIZ-09: t-49f618: crowded real-hook opening history reproduces identical summary via library and `rizzstructions trace --opening --json`", async () => {
  const workspace = materializeBaselineWorkspace({ enableSquirrelevant: true })
  const service = await startBaselineServiceHarness(workspace)
  const session = "ses-crowded-footprint"

  try {
    await service.focusOn("claude-code", session, ...CROWDED_FOCUS)
    const step1 = await runBaselineIdeHook(service, "claude-code", {
      hook_event_name: "UserPromptSubmit",
      session_id: session,
      prompt_id: "p-open-1",
      prompt: "Inspect crowded catalog",
      cwd: SANITIZED_HOST.cwd,
    })
    const capturedBytes = Buffer.byteLength(step1.renderedText, "utf8")

    const summary1 = summarizeOpeningFootprint(workspace.historyDir)
    const summary2 = summarizeOpeningFootprint(workspace.historyDir)
    assert.deepEqual(summary1, summary2)
    assert.equal(summary1.denominators.confirmedOpeningSessions, 1)
    assert.equal(summary1.confirmed.sessions, 1)
    assert.ok(summary1.confirmed.totalSelectedBytes > summary1.confirmed.totalEmittedBytes)
    assert.equal(summary1.confirmed.totalEmittedMessageBytes, capturedBytes)
    assert.ok(summary1.confirmed.totalDeferredCount > 0)
    assert.equal(summary1.confirmed.openingsWithDeferral, 1)
    assert.equal(summary1.confirmed.crowdedOpeningRate, 1)
    assert.ok(summary1.confirmed.emittedShareOfSelected !== null && summary1.confirmed.emittedShareOfSelected < 1)

    const cli1 = await runCliInProcess(["trace", "--opening", "--history", workspace.historyDir, "--json"])
    const cli2 = await runCliInProcess(["trace", "--opening", "--history", workspace.historyDir, "--json"])
    assert.equal(cli1.status, 0, cli1.stderr)
    assert.equal(cli2.status, 0, cli2.stderr)
    assert.equal(cli1.stdout, cli2.stdout, "CLI opening-footprint JSON output is byte-identical across runs")
    const parsed = JSON.parse(cli1.stdout) as { command: string; openingFootprint: typeof summary1 }
    assert.equal(parsed.command, "trace")
    assert.deepEqual(parsed.openingFootprint, summary1)
  } finally {
    await service.close()
    workspace.cleanup()
  }
})

test("t-49f618: technical reference documents every opening-footprint field and evidence quality limit", () => {
  const reference = readFileSync(join(PACKAGE_ROOT, "docs", "reference.md"), "utf8")
  for (const required of [
    "Opening-Footprint Summary & Evidence Quality",
    "selection-only",
    "unconfirmed-legacy",
    "unknown",
    "denominators.sessionsInspected",
    "denominators.sessionsWithOpening",
    "denominators.excludedSessionsWithoutOpening",
    "denominators.confirmedOpeningSessions",
    "confirmed.totalSelectedBytes",
    "confirmed.totalEmittedBytes",
    "confirmed.totalEmittedMessageBytes",
    "confirmed.emittedShareOfSelected",
    "confirmed.totalDeferredCount",
    "confirmed.totalRefusedCount",
    "confirmed.totalDowngradedCount",
    "legacySelectionOnly.sessions",
  ]) {
    assert.ok(reference.includes(required), `docs/reference.md must document ${required}`)
  }
})
