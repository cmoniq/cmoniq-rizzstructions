import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { evaluateAdherence } from "../src/adherence/evaluate.js"
import { startRizzstructionsService } from "../src/service/server.js"
import {
  createContributionTestMachine,
  installFixtureContributionDeck,
  postJson,
} from "./contribution-companion-fixture.js"

test("t-cb3a7c: per-turn cadence, factJoin formatting, and persisted session storedContributions survive service restart and compaction (WF-RIZ-06)", async () => {
  const machine = createContributionTestMachine()
  const configDir = machine.configDir
  const memoryDir = join(machine.stateDir, "memory")

  const compiledMap = installFixtureContributionDeck(machine.env, {
    tool: "beacon",
    files: { "files/card.md": "Active items:\n{{rows}}" },
    contributions: [
      {
        id: "recurring-card",
        label: "Recurring card",
        on: ["prompt", "compaction.after"],
        priority: "high",
        cadence: "per-turn",
        factKeys: ["rows", "briefRows", "nudgeRows"],
        factJoin: { rows: "\n", briefRows: " | ", nudgeRows: " | " },
        forms: {
          fullFile: "files/card.md",
          brief: "Active items: {{briefRows}}.",
          nudge: "Items: {{nudgeRows}}.",
        },
      },
    ],
  })
  const entry = compiledMap.get("beacon/recurring-card")!

  const service1 = await startRizzstructionsService({
    configDir,
    memoryDir,
    port: 0,
    announce: false,
    env: machine.env,
  })
  try {
    const pub = await postJson(service1.url, "/state", {
      program: "claude-code",
      session: "ses-persist-card",
      contribute: {
        owner: "beacon",
        id: "recurring-card",
        revision: 1,
        contract: 1,
        content: { ref: entry.ref, digest: entry.digest },
        facts: {
          rows: ["- [working] Alpha", "- [working] Beta"],
          briefRows: ["- [working] Alpha", "- [working] Beta"],
          nudgeRows: ["Alpha", "Beta"],
        },
        observedAt: new Date().toISOString(),
      },
    })
    assert.equal(pub.status, 200)

    const ev1 = await postJson(service1.url, "/event", {
      program: "claude-code",
      session: "ses-persist-card",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "p-1",
      eventKind: "prompt",
      overrides: { prompt: "First turn." },
    })
    const h1 = ev1.json.handoff as { epoch: number; sayText: string }
    assert.match(h1.sayText, /Active items:\n- \[working\] Alpha\n- \[working\] Beta/)
    await postJson(service1.url, "/handoff", {
      program: "claude-code",
      session: "ses-persist-card",
      eventId: "p-1",
      epoch: h1.epoch,
      sayStatus: "emitted",
      sayBoundary: "stdout-write",
    })
  } finally {
    await service1.close()
  }

  const service2 = await startRizzstructionsService({
    configDir,
    memoryDir,
    port: 0,
    announce: false,
    env: machine.env,
  })
  try {
    const ev2 = await postJson(service2.url, "/event", {
      program: "claude-code",
      session: "ses-persist-card",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "p-2",
      eventKind: "prompt",
      overrides: { prompt: "Second turn after restart." },
    })
    const h2 = ev2.json.handoff as { epoch: number; sayText: string }
    assert.match(h2.sayText, /Items: Alpha \| Beta\./)
    assert.doesNotMatch(h2.sayText, /Active items:\n/)
    await postJson(service2.url, "/handoff", {
      program: "claude-code",
      session: "ses-persist-card",
      eventId: "p-2",
      epoch: h2.epoch,
      sayStatus: "emitted",
      sayBoundary: "stdout-write",
    })

    const comp = await postJson(service2.url, "/event", {
      program: "claude-code",
      session: "ses-persist-card",
      moments: ["compaction"],
      commitMode: "handoff",
      eventId: "p-3",
      eventKind: "compaction",
      overrides: {},
    })
    const h3 = comp.json.handoff as { epoch: number; sayText: string }
    assert.match(h3.sayText, /Active items:\n- \[working\] Alpha\n- \[working\] Beta/)
    await postJson(service2.url, "/handoff", {
      program: "claude-code",
      session: "ses-persist-card",
      eventId: "p-3",
      epoch: h3.epoch,
      sayStatus: "emitted",
      sayBoundary: "stdout-write",
    })

    await postJson(service2.url, "/state", {
      program: "claude-code",
      session: "ses-persist-card",
      contribute: { owner: "beacon", id: "recurring-card", revision: 2, contract: 1, withdraw: true },
    })
    const ev4 = await postJson(service2.url, "/event", {
      program: "claude-code",
      session: "ses-persist-card",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "p-4",
      eventKind: "prompt",
      overrides: { prompt: "After withdrawal." },
    })
    const h4 = ev4.json.handoff as { sayText: string; placedWithdrawals: unknown[] }
    assert.equal(h4.sayText, "")
    assert.deepEqual(h4.placedWithdrawals, [])
  } finally {
    await service2.close()
    rmSync(machine.dir, { recursive: true, force: true })
  }
})

test("t-18fbe3: step cadence with perRevision pacing queues across observeOnly, speaks once, emits zero withdrawal notices, and resolves adherence aliases generically", async () => {
  const machine = createContributionTestMachine()
  const compiledMap = installFixtureContributionDeck(machine.env, {
    tool: "beacon",
    files: { "files/step-check.md": "Check files: {{items}}." },
    contributions: [
      {
        id: "step-check",
        label: "One-shot step check",
        wireId: "legacy-step-check",
        on: ["tool.after", "prompt"],
        priority: "high",
        cadence: "step",
        pace: { perRevision: true },
        factKeys: ["items"],
        followUpChecks: [
          { tools: ["record_step", "mcp__beacon__record_step"] },
          { commandMatches: "\\bbeacon\\s+record\\b" },
        ],
        forms: {
          fullFile: "files/step-check.md",
          brief: "Check: {{items}}.",
          nudge: "Check: {{items}}.",
        },
      },
    ],
  })
  const entry = compiledMap.get("beacon/step-check")!
  const service = await startRizzstructionsService({
    configDir: machine.configDir,
    port: 0,
    announce: false,
    env: machine.env,
  })
  try {
    const pub1 = await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-step",
      contribute: {
        owner: "beacon",
        id: "step-check",
        revision: 1,
        contract: 1,
        content: { ref: entry.ref, digest: entry.digest },
        facts: { items: ["src/a.ts"] },
        observedAt: new Date().toISOString(),
      },
    })
    assert.equal(pub1.status, 200)

    // Observe-only tool.after queues silently without spending perRevision allowance.
    const evObs = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-step",
      moments: ["post-tool"],
      observeOnly: true,
      overrides: { tool: "edit", path: "src/a.ts" },
    })
    assert.equal(evObs.status, 200)

    // Next speakable prompt delivers rev 1 once.
    const evPrompt1 = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-step",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "step-p1",
      eventKind: "prompt",
      overrides: { prompt: "Continue." },
    })
    const h1 = evPrompt1.json.handoff as { epoch: number; sayText: string; placedPrompts: { id: string }[] }
    assert.match(h1.sayText, /Check files: src\/a\.ts\./)
    assert.ok(h1.placedPrompts.some((p) => p.id === "legacy-step-check"))
    await postJson(service.url, "/handoff", {
      program: "claude-code",
      session: "ses-step",
      eventId: "step-p1",
      epoch: h1.epoch,
      sayStatus: "emitted",
    })

    // Next prompt with same revision stays completely silent (perRevision spent) with zero withdrawal notice.
    const evPrompt2 = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-step",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "step-p2",
      eventKind: "prompt",
      overrides: { prompt: "Still here." },
    })
    const h2 = evPrompt2.json.handoff as { sayText: string; placedWithdrawals: unknown[] }
    assert.equal(h2.sayText, "")
    assert.deepEqual(h2.placedWithdrawals, [])

    // Generic adherence evaluation resolves BOTH historical wireId and canonical <owner>/<id> via compiled followUpChecks.
    const historyDir = join(machine.dir, "history")
    mkdirSync(historyDir, { recursive: true })
    writeFileSync(
      join(historyDir, "claude-code__alias.jsonl"),
      [
        JSON.stringify({ schemaVersion: 1, seq: 1, at: 1000, emittedAt: 1000, evidence: "confirmed", program: "claude-code", session: "s-alias", event: "prompt", step: 1, deliveries: [{ id: "legacy-step-check", form: "full", reason: "activation", tokens: 5, emittedAt: 1000 }], transitions: [] }),
        JSON.stringify({ schemaVersion: 1, seq: 2, at: 1100, evidence: "confirmed", program: "claude-code", session: "s-alias", event: "tool.after", step: 2, deliveries: [], transitions: [], work: { tool: "mcp__beacon__record_step" } }),
        JSON.stringify({ schemaVersion: 1, seq: 3, at: 2000, emittedAt: 2000, evidence: "confirmed", program: "claude-code", session: "s-alias", event: "prompt", step: 3, deliveries: [{ id: "beacon/step-check", form: "full", reason: "activation", tokens: 5, emittedAt: 2000 }], transitions: [] }),
        JSON.stringify({ schemaVersion: 1, seq: 4, at: 2100, evidence: "confirmed", program: "claude-code", session: "s-alias", event: "tool.after", step: 4, deliveries: [], transitions: [], work: { tool: "Bash", command: "beacon record --ok" } }),
      ].join("\n") + "\n",
      "utf8",
    )
    const report = await evaluateAdherence({ historyDir, configDir: machine.configDir, env: machine.env })
    const row = report.rizzes.find((r) => r.id === "legacy-step-check")
    assert.ok(row, "legacy-step-check should appear in adherence report")
    assert.equal(row.source, "rizzplay")
    assert.equal(row.measurable, true)
    assert.equal(row.deliveries, 2)
    assert.equal(row.followed, 2)
    assert.equal(row.notFollowed, 0)
  } finally {
    await service.close()
    rmSync(machine.dir, { recursive: true, force: true })
  }
})
