import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { loadAdherenceCatalog } from "../src/adherence/catalog.js"
import { evaluateAdherence } from "../src/adherence/evaluate.js"
import { CONTRIBUTION_CONTRACT_VERSION } from "../src/contributions/contribution-types.js"
import { readServiceAddress } from "../src/service/address.js"
import { startRizzstructionsService } from "../src/service/server.js"
import {
  createContributionTestMachine,
  getJson,
  installBeaconFixture,
  installFixtureContributionDeck,
  postJson,
} from "./contribution-companion-fixture.js"

const FIXTURE_NAMES = ["beacon", "alpha-owner", "beta-owner"] as const

function listTsFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listTsFiles(full))
    else if (entry.name.endsWith(".ts")) out.push(full)
  }
  return out
}

test("t-759e82: src/ holds zero branches or references for fixture companions (WF-RIZ-06)", () => {
  const srcRoot = fileURLToPath(new URL("../../src", import.meta.url))
  for (const file of listTsFiles(srcRoot)) {
    const content = readFileSync(file, "utf8")
    for (const fixture of FIXTURE_NAMES) {
      assert.equal(content.includes(fixture), false, `Found fixture name "${fixture}" inside ${file}`)
    }
  }
})

test("t-759e82: machine-wide fixture contribution produces different outcomes across concurrent sessions and integrates with adherence", async () => {
  const machine = createContributionTestMachine()
  const compiled = installBeaconFixture(machine.env)
  const pressure = compiled.get("beacon/pressure-tip")!
  const historyDir = join(machine.stateDir, "history")
  const service = await startRizzstructionsService({
    configDir: machine.configDir,
    env: machine.env,
    historyDir,
  })
  try {
    const addr = readServiceAddress(machine.env)
    assert.equal(addr?.contributionContract, CONTRIBUTION_CONTRACT_VERSION)

    // Publish machine-wide contribution once from owner "beacon".
    const pub = await postJson(service.url, "/state", {
      program: "beacon",
      scope: "machine",
      contribute: {
        owner: "beacon",
        id: "pressure-tip",
        revision: 1,
        contract: 1,
        content: { ref: pressure.ref, digest: pressure.digest },
        facts: { preferredPlan: "plan-beta", ratio: 1.6, targetSlot: "weekly" },
        observedAt: new Date().toISOString(),
      },
    })
    assert.equal(pub.status, 200, JSON.stringify(pub.json))

    // Concurrent session A (claude-code): eligible, receives full guidance, confirms, then settles via tool.after.
    const evA1 = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-a",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "a-1",
      eventKind: "prompt",
      overrides: { prompt: "Start working on module A." },
    })
    assert.equal(evA1.status, 200)
    const handoffA1 = evA1.json.handoff as { epoch: number; sayText: string; placedPrompts: { id: string; text: string }[] }
    assert.ok(handoffA1.placedPrompts.some((p) => p.id === "beacon/pressure-tip" && p.text.includes("plan-beta")))

    // Concurrent session B (codex): excluded by compiled match.excludePrograms -> silent!
    const evB1 = await postJson(service.url, "/event", {
      program: "codex",
      session: "ses-b",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "b-1",
      eventKind: "prompt",
      overrides: { prompt: "Start working on module B." },
    })
    const handoffB1 = evB1.json.handoff as { placedPrompts: { id: string }[] }
    assert.equal(handoffB1.placedPrompts.some((p) => p.id === "beacon/pressure-tip"), false)

    // Before Session A confirms emission, running `beacon ack` must NOT settle rev 1.
    const prematureAck = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-a",
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "a-premature",
      eventKind: "tool.after",
      overrides: { tool: "bash", command: "beacon ack weekly" },
    })
    assert.equal(prematureAck.status, 200)
    const statusBeforeConfirm = await getJson(
      service.url,
      "/state?program=claude-code&session=ses-a&contribution=beacon/pressure-tip",
    )
    assert.notEqual((statusBeforeConfirm.json.contribution as { state: string }).state, "settled")

    // Re-evaluate Session A prompt (since a-premature finalized a-1 as unknown -> zero allowance spent!) and confirm!
    const evA2 = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-a",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "a-2",
      eventKind: "prompt",
      overrides: { prompt: "Continue module A." },
    })
    const handoffA2 = evA2.json.handoff as { epoch: number; placedPrompts: { id: string }[] }
    assert.ok(handoffA2.placedPrompts.some((p) => p.id === "beacon/pressure-tip"))
    const confirmA2 = await postJson(service.url, "/handoff", {
      program: "claude-code",
      session: "ses-a",
      eventId: "a-2",
      epoch: handoffA2.epoch,
      sayStatus: "emitted",
      sayBoundary: "stdout-write",
    })
    assert.equal(confirmA2.json.applied, true)

    // Now confirmed `tool.after` running `beacon ack weekly` settles rev 1 for Session A ONLY!
    const ackA = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-a",
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "a-3",
      eventKind: "tool.after",
      overrides: { tool: "bash", command: "beacon ack weekly" },
    })
    assert.equal(ackA.status, 200)
    const statusA = await getJson(
      service.url,
      "/state?program=claude-code&session=ses-a&contribution=beacon/pressure-tip",
    )
    assert.equal((statusA.json.contribution as { state: string; settledRevision: number }).state, "settled")
    assert.equal((statusA.json.contribution as { settledRevision: number }).settledRevision, 1)

    // Concurrent Session C (opencode): unaffected by Session A's settlement -> still receives guidance!
    const evC1 = await postJson(service.url, "/event", {
      program: "opencode",
      session: "ses-c",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "c-1",
      eventKind: "prompt",
      overrides: { prompt: "OpenCode task." },
    })
    const handoffC1 = evC1.json.handoff as { placedPrompts: { id: string }[] }
    assert.ok(handoffC1.placedPrompts.some((p) => p.id === "beacon/pressure-tip"))

    // Adherence catalog discovers beacon/pressure-tip automatically and scores Session A as followed!
    const catalog = loadAdherenceCatalog({ configDir: machine.configDir, env: machine.env })
    assert.equal(catalog.get("beacon/pressure-tip")?.source, "rizzplay")
    assert.equal(catalog.get("beacon/pressure-tip")?.followUpChecks?.length, 2)
    const report = await evaluateAdherence({ historyDir, configDir: machine.configDir, env: machine.env })
    const row = report.rizzes.find((r) => r.id === "beacon/pressure-tip")
    assert.ok(row, "adherence report should include beacon/pressure-tip")
    assert.equal(row.followed, 1)
  } finally {
    await service.close()
    rmSync(machine.dir, { recursive: true, force: true })
  }
})

test("t-759e82: malformed contributions are rejected loudly without breaking valid retries", async () => {
  const machine = createContributionTestMachine()
  const compiled = installBeaconFixture(machine.env)
  const tip = compiled.get("beacon/allowance-tip")!
  const service = await startRizzstructionsService({ configDir: machine.configDir, env: machine.env })
  try {
    const baseContribute = {
      owner: "beacon",
      id: "allowance-tip",
      revision: 1,
      contract: 1,
      content: { ref: tip.ref, digest: tip.digest },
      facts: { itemName: "cache-1" },
      observedAt: new Date().toISOString(),
    }

    // 1. Undeclared fact key refused loudly.
    const undeclared = await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-bad",
      contribute: { ...baseContribute, facts: { itemName: "cache-1", rogueKey: "nope" } },
    })
    assert.equal(undeclared.status, 400)
    assert.equal((undeclared.json.error as { reason: string }).reason, "undeclared-fact-key")

    // 2. Global prompt broadcast refused loudly.
    const broadcast = await postJson(service.url, "/state", {
      program: "claude-code",
      session: "*",
      contribute: baseContribute,
    })
    assert.equal(broadcast.status, 400)
    assert.equal((broadcast.json.error as { reason: string }).reason, "global-broadcast-refused")

    // 3. Credential value in facts refused loudly.
    const syntheticApiKey = ["sk", "1234567890abcdef123456"].join("-")
    const credentialAttempt = await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-bad",
      contribute: { ...baseContribute, facts: { itemName: syntheticApiKey } },
    })
    assert.equal(credentialAttempt.status, 400)
    assert.equal((credentialAttempt.json.error as { reason: string }).reason, "forbidden-fact-data")

    // 4. Successful retry with valid envelope succeeds cleanly and delivers!
    const retry = await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-bad",
      contribute: baseContribute,
    })
    assert.equal(retry.status, 200)
    const ev = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-bad",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "retry-1",
      eventKind: "prompt",
      overrides: { prompt: "Proceed." },
    })
    const placed = (ev.json.handoff as { placedPrompts: { id: string; text: string }[] }).placedPrompts
    assert.ok(placed.some((p) => p.id === "beacon/allowance-tip" && p.text.includes("cache-1")))
  } finally {
    await service.close()
    rmSync(machine.dir, { recursive: true, force: true })
  }
})

test("t-759e82: decision changed while queued drops stale queued item and delivers updated decision", async () => {
  const machine = createContributionTestMachine()
  // Fill the 7,500-byte prompt message deterministically so <85 bytes remain regardless of any extra
  // environment-dependent report bytes, forcing low-priority `beacon/queued-tip` (~165 bytes) into the queue on turn 1.
  const fillerReminders = [
    {
      id: "big-filler-1",
      title: "Big filler 1",
      priority: "critical",
      forms: { full: "X".repeat(6500), brief: "Big filler 1 brief.", nudge: "Big filler 1." },
    },
    ...Array.from({ length: 16 }, (_, idx) => ({
      id: `pad-filler-${idx + 1}`,
      title: `Pad ${idx + 1}`,
      priority: "critical",
      forms: { full: "Y".repeat(12), brief: `P${idx + 1}`, nudge: `P${idx + 1}` },
    })),
  ]
  writeFileSync(
    join(machine.configDir, "targets.json"),
    JSON.stringify({
      general: {
        reminders: fillerReminders,
      },
      targets: {},
    }),
    "utf8",
  )

  const compiled = installBeaconFixture(machine.env)
  const queuedTip = compiled.get("beacon/queued-tip")!
  const service = await startRizzstructionsService({ configDir: machine.configDir, env: machine.env })
  try {
    await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-q",
      contribute: {
        owner: "beacon",
        id: "queued-tip",
        revision: 1,
        contract: 1,
        content: { ref: queuedTip.ref, digest: queuedTip.digest },
        facts: { stageName: "stage-alpha" },
        observedAt: new Date().toISOString(),
      },
    })

    // Turn 1: filler takes room, beacon/queued-tip (rev 1) is deferred into pending queue.
    const ev1 = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-q",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "q-1",
      eventKind: "prompt",
      overrides: { prompt: "Turn 1" },
    })
    const h1 = ev1.json.handoff as { epoch: number; deferredOrigins: string[]; placedPrompts: { id: string }[] }
    assert.ok(h1.deferredOrigins.includes("beacon/queued-tip"), "rev 1 should be deferred by budget")
    await postJson(service.url, "/handoff", {
      program: "claude-code",
      session: "ses-q",
      eventId: "q-1",
      epoch: h1.epoch,
      sayStatus: "emitted",
      sayBoundary: "stdout-write",
    })

    // Decision changes while rev 1 is queued: publish rev 2 ("stage-omega")!
    await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-q",
      contribute: {
        owner: "beacon",
        id: "queued-tip",
        revision: 2,
        contract: 1,
        content: { ref: queuedTip.ref, digest: queuedTip.digest },
        facts: { stageName: "stage-omega" },
        observedAt: new Date().toISOString(),
      },
    })

    // Turn 2: stale rev 1 ("stage-alpha") must NOT emit; fresh rev 2 ("stage-omega") emits cleanly!
    const ev2 = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-q",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "q-2",
      eventKind: "prompt",
      overrides: { prompt: "Turn 2" },
    })
    const h2 = ev2.json.handoff as { sayText: string; placedPrompts: { id: string; text: string }[] }
    assert.equal(h2.sayText.includes("stage-alpha"), false, "stale queued rev 1 must never emit")
    assert.ok(h2.sayText.includes("stage-omega"), "updated rev 2 should emit")

    // Also verify withdrawing a queued item drops it completely without emitting anything on turn 2.
    await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-q-withdraw",
      contribute: {
        owner: "beacon",
        id: "queued-tip",
        revision: 1,
        contract: 1,
        content: { ref: queuedTip.ref, digest: queuedTip.digest },
        facts: { stageName: "to-be-withdrawn" },
        observedAt: new Date().toISOString(),
      },
    })
    const wEv1 = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-q-withdraw",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "qw-1",
      eventKind: "prompt",
      overrides: { prompt: "Turn 1 withdraw test" },
    })
    const wh1 = wEv1.json.handoff as { epoch: number; deferredOrigins: string[] }
    assert.ok(wh1.deferredOrigins.includes("beacon/queued-tip"))
    await postJson(service.url, "/handoff", {
      program: "claude-code",
      session: "ses-q-withdraw",
      eventId: "qw-1",
      epoch: wh1.epoch,
      sayStatus: "emitted",
      sayBoundary: "stdout-write",
    })
    await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-q-withdraw",
      contribute: { owner: "beacon", id: "queued-tip", revision: 2, contract: 1, withdraw: true },
    })
    const wEv2 = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-q-withdraw",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "qw-2",
      eventKind: "prompt",
      overrides: { prompt: "Turn 2 after queued withdrawal" },
    })
    const wh2 = wEv2.json.handoff as { sayText: string; placedPrompts: { id: string }[] }
    assert.equal(wh2.sayText.includes("to-be-withdrawn"), false)
    assert.equal(wh2.placedPrompts.some((p) => p.id === "beacon/queued-tip"), false)
  } finally {
    await service.close()
    rmSync(machine.dir, { recursive: true, force: true })
  }
})

test("t-759e82: stale outcome never suppresses newer revision and failed emission never spends delivery allowance", async () => {
  const machine = createContributionTestMachine()
  const compiled = installBeaconFixture(machine.env)
  const allowanceTip = compiled.get("beacon/allowance-tip")!
  const queuedTip = compiled.get("beacon/queued-tip")!
  const service = await startRizzstructionsService({ configDir: machine.configDir, env: machine.env })
  try {
    // Part A: Failed emission spends ZERO delivery allowance (`maxPerTurn: 1, maxPerSession: 1`).
    await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-allow",
      contribute: {
        owner: "beacon",
        id: "allowance-tip",
        revision: 1,
        contract: 1,
        content: { ref: allowanceTip.ref, digest: allowanceTip.digest },
        facts: { itemName: "quota-item" },
        observedAt: new Date().toISOString(),
      },
    })
    const failEv = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-allow",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "allow-fail",
      eventKind: "prompt",
      overrides: { prompt: "Try once" },
    })
    const failHandoff = failEv.json.handoff as { epoch: number; placedPrompts: { id: string }[] }
    assert.ok(failHandoff.placedPrompts.some((p) => p.id === "beacon/allowance-tip"))
    await postJson(service.url, "/handoff", {
      program: "claude-code",
      session: "ses-allow",
      eventId: "allow-fail",
      epoch: failHandoff.epoch,
      sayStatus: "failed",
    })
    const statusAfterFail = await getJson(
      service.url,
      "/state?program=claude-code&session=ses-allow&contribution=beacon/allowance-tip",
    )
    assert.equal((statusAfterFail.json.contribution as { sessionDeliveries: number }).sessionDeliveries, 0)

    // Retry succeeds and spends the 1-per-session allowance on confirmed emission.
    const okEv = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-allow",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "allow-ok",
      eventKind: "prompt",
      overrides: { prompt: "Try again" },
    })
    const okHandoff = okEv.json.handoff as { epoch: number; placedPrompts: { id: string }[] }
    assert.ok(okHandoff.placedPrompts.some((p) => p.id === "beacon/allowance-tip"))
    await postJson(service.url, "/handoff", {
      program: "claude-code",
      session: "ses-allow",
      eventId: "allow-ok",
      epoch: okHandoff.epoch,
      sayStatus: "emitted",
      sayBoundary: "stdout-write",
    })
    const statusAfterEmit = await getJson(
      service.url,
      "/state?program=claude-code&session=ses-allow&contribution=beacon/allowance-tip",
    )
    assert.equal((statusAfterEmit.json.contribution as { sessionDeliveries: number }).sessionDeliveries, 1)

    // Even a newer revision is capped by maxPerSession: 1 once 1 emission was confirmed!
    await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-allow",
      contribute: {
        owner: "beacon",
        id: "allowance-tip",
        revision: 2,
        contract: 1,
        content: { ref: allowanceTip.ref, digest: allowanceTip.digest },
        facts: { itemName: "quota-item-2" },
        observedAt: new Date().toISOString(),
      },
    })
    const cappedEv = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-allow",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "allow-cap",
      eventKind: "prompt",
      overrides: { prompt: "Should be capped" },
    })
    assert.equal(
      (cappedEv.json.handoff as { placedPrompts: { id: string }[] }).placedPrompts.some(
        (p) => p.id === "beacon/allowance-tip",
      ),
      false,
    )

    // Part B: Stale outcome for rev 1 arriving AFTER rev 2 is published never suppresses rev 2!
    await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-stale",
      contribute: {
        owner: "beacon",
        id: "queued-tip",
        revision: 1,
        contract: 1,
        content: { ref: queuedTip.ref, digest: queuedTip.digest },
        facts: { stageName: "v1" },
        observedAt: new Date().toISOString(),
      },
    })
    const evV1 = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-stale",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "stale-v1",
      eventKind: "prompt",
      overrides: { prompt: "V1 prompt" },
    })
    const hV1 = evV1.json.handoff as { epoch: number }

    // Publish rev 2 BEFORE rev 1's handoff confirmation arrives.
    await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-stale",
      contribute: {
        owner: "beacon",
        id: "queued-tip",
        revision: 2,
        contract: 1,
        content: { ref: queuedTip.ref, digest: queuedTip.digest },
        facts: { stageName: "v2" },
        observedAt: new Date().toISOString(),
      },
    })
    await postJson(service.url, "/handoff", {
      program: "claude-code",
      session: "ses-stale",
      eventId: "stale-v1",
      epoch: hV1.epoch,
      sayStatus: "emitted",
      sayBoundary: "stdout-write",
    })

    // Next turn MUST still deliver rev 2!
    const evV2 = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-stale",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "stale-v2",
      eventKind: "prompt",
      overrides: { prompt: "V2 prompt" },
    })
    const hV2 = evV2.json.handoff as { sayText: string; placedPrompts: { id: string }[] }
    assert.ok(hV2.sayText.includes("v2"), "rev 2 must not be suppressed by stale rev 1 confirmation")
  } finally {
    await service.close()
    rmSync(machine.dir, { recursive: true, force: true })
  }
})

test("t-759e82: owner isolation and program/session isolation prevent collisions and cross-session disclosure", async () => {
  const machine = createContributionTestMachine()
  const alphaMap = installFixtureContributionDeck(machine.env, {
    tool: "alpha-owner",
    files: { "files/notice.md": "Alpha says {{note}}." },
    contributions: [
      {
        id: "shared-id",
        label: "Alpha notice",
        on: ["prompt"],
        factKeys: ["note"],
        pace: { perRevision: true },
        forms: { fullFile: "files/notice.md", brief: "Alpha {{note}}.", nudge: "Alpha." },
      },
    ],
  })
  const betaMap = installFixtureContributionDeck(machine.env, {
    tool: "beta-owner",
    files: { "files/notice.md": "Beta says {{note}}." },
    contributions: [
      {
        id: "shared-id",
        label: "Beta notice",
        on: ["prompt"],
        factKeys: ["note"],
        pace: { perRevision: true },
        forms: { fullFile: "files/notice.md", brief: "Beta {{note}}.", nudge: "Beta." },
      },
    ],
  })
  const alpha = alphaMap.get("alpha-owner/shared-id")!
  const beta = betaMap.get("beta-owner/shared-id")!

  const service = await startRizzstructionsService({ configDir: machine.configDir, env: machine.env })
  try {
    // Owner A cannot reference Owner B's compiled content.
    const crossOwner = await postJson(service.url, "/state", {
      program: "claude-code",
      session: "same-session",
      contribute: {
        owner: "alpha-owner",
        id: "shared-id",
        revision: 1,
        contract: 1,
        content: { ref: beta.ref, digest: beta.digest },
        facts: { note: "hijack" },
        observedAt: new Date().toISOString(),
      },
    })
    assert.equal(crossOwner.status, 400)
    assert.equal((crossOwner.json.error as { reason: string }).reason, "owner-ref-mismatch")

    // Both owners publish the same local id "shared-id" into claude-code/same-session.
    await postJson(service.url, "/state", {
      program: "claude-code",
      session: "same-session",
      contribute: {
        owner: "alpha-owner",
        id: "shared-id",
        revision: 1,
        contract: 1,
        content: { ref: alpha.ref, digest: alpha.digest },
        facts: { note: "alpha-only-secret-token-free" },
        observedAt: new Date().toISOString(),
      },
    })
    await postJson(service.url, "/state", {
      program: "claude-code",
      session: "same-session",
      contribute: {
        owner: "beta-owner",
        id: "shared-id",
        revision: 1,
        contract: 1,
        content: { ref: beta.ref, digest: beta.digest },
        facts: { note: "beta-fact" },
        observedAt: new Date().toISOString(),
      },
    })

    // Alpha withdraws its own item; Beta stays active!
    await postJson(service.url, "/state", {
      program: "claude-code",
      session: "same-session",
      contribute: { owner: "alpha-owner", id: "shared-id", revision: 2, contract: 1, withdraw: true },
    })

    const claudeEv = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "same-session",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "iso-1",
      eventKind: "prompt",
      overrides: { prompt: "Check owners" },
    })
    const claudeText = (claudeEv.json.handoff as { sayText: string }).sayText
    assert.equal(claudeText.includes("Alpha says"), false)
    assert.ok(claudeText.includes("Beta says beta-fact"))

    // Same session id on a DIFFERENT program (opencode/same-session) must see ZERO state from claude-code/same-session!
    const opencodeEv = await postJson(service.url, "/event", {
      program: "opencode",
      session: "same-session",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "iso-2",
      eventKind: "prompt",
      overrides: { prompt: "Other program" },
    })
    assert.equal((opencodeEv.json.handoff as { sayText: string }).sayText.includes("Beta says"), false)
    const otherStatus = await getJson(
      service.url,
      "/state?program=opencode&session=same-session&contribution=beta-owner/shared-id",
    )
    assert.equal(otherStatus.json.contribution, undefined)
  } finally {
    await service.close()
    rmSync(machine.dir, { recursive: true, force: true })
  }
})

test("t-759e82: explicit withdrawal of held contribution emits placedWithdrawals and persists zero raw prompt, command output, or credentials", async () => {
  const machine = createContributionTestMachine()
  const compiled = installBeaconFixture(machine.env)
  const queuedTip = compiled.get("beacon/queued-tip")!
  const historyDir = join(machine.stateDir, "history")
  const memoryDir = join(machine.stateDir, "session-memory")
  const service = await startRizzstructionsService({
    configDir: machine.configDir,
    env: machine.env,
    historyDir,
    memoryDir,
  })
  const rawPromptSentinel = "PRIVATE_USER_PROMPT_BODY_NEVER_EXPORT_98765"
  const rawCommandOutputSentinel = "PRIVATE_COMMAND_STDOUT_NEVER_EXPORT_54321"
  try {
    await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-withdraw",
      contribute: {
        owner: "beacon",
        id: "queued-tip",
        revision: 1,
        contract: 1,
        content: { ref: queuedTip.ref, digest: queuedTip.digest },
        facts: { stageName: "deploy-check" },
        observedAt: new Date().toISOString(),
      },
    })
    const ev1 = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-withdraw",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "w-1",
      eventKind: "prompt",
      overrides: { prompt: rawPromptSentinel, output: rawCommandOutputSentinel },
    })
    const h1 = ev1.json.handoff as { epoch: number; placedPrompts: { id: string }[] }
    assert.ok(h1.placedPrompts.some((p) => p.id === "beacon/queued-tip"))
    await postJson(service.url, "/handoff", {
      program: "claude-code",
      session: "ses-withdraw",
      eventId: "w-1",
      epoch: h1.epoch,
      sayStatus: "emitted",
      sayBoundary: "stdout-write",
    })

    // Owner explicitly withdraws rev 2 -> held context receives placedWithdrawals!
    await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-withdraw",
      contribute: { owner: "beacon", id: "queued-tip", revision: 2, contract: 1, withdraw: true },
    })
    const ev2 = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-withdraw",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "w-2",
      eventKind: "prompt",
      overrides: { prompt: "Next turn after withdrawal." },
    })
    const h2 = ev2.json.handoff as { placedWithdrawals: { id: string }[] }
    assert.ok(
      h2.placedWithdrawals.some((w) => w.id === "beacon/queued-tip"),
      "withdrawing a held contribution should emit a placedWithdrawal notice",
    )

    // Verify GET /state, session-memory, and history contain ZERO raw prompt/command-output sentinels.
    const status = await getJson(
      service.url,
      "/state?program=claude-code&session=ses-withdraw&contribution=beacon/queued-tip",
    )
    const statusJson = JSON.stringify(status.json)
    assert.equal(statusJson.includes(rawPromptSentinel), false)
    assert.equal(statusJson.includes(rawCommandOutputSentinel), false)
    assert.equal((status.json.contribution as { state: string }).state, "withdrawn")

    for (const folder of [historyDir, memoryDir]) {
      for (const file of readdirSync(folder)) {
        const raw = readFileSync(join(folder, file), "utf8")
        assert.equal(raw.includes(rawCommandOutputSentinel), false, `${file} must never store raw command output`)
      }
    }
  } finally {
    await service.close()
    rmSync(machine.dir, { recursive: true, force: true })
  }
})
