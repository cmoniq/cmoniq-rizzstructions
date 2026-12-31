import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { rizzplayStoreDir } from "@cmoniq/cmoniq-rizzler"
import { readServiceAddress, supportsContributionContract, writeServiceAddress } from "../src/service/address.js"
import { startRizzstructionsService } from "../src/service/server.js"
import {
  createContributionTestMachine,
  getJson,
  installBeaconFixture,
  installFixtureContributionDeck,
  postJson,
  writeTestToolsRegistry,
} from "./contribution-companion-fixture.js"

function sampleHostRoutedMcpSnapshot(idePid: number) {
  return {
    stale: [],
    guidance: [
      {
        idePid,
        full: "Legacy host-routed MCP notice: restart stale server.",
        brief: "Restart stale MCP server.",
        nudge: "Restart stale MCP.",
      },
    ],
  }
}

test("t-88bd63: compatibility matrix across old/new publishers, old/new consumers, and unsupported contract versions (WF-RIZ-06)", async () => {
  const machine = createContributionTestMachine("riz-compat-")
  writeTestToolsRegistry(machine.env, { wotter: { enabled: true } })
  const service = await startRizzstructionsService({ configDir: machine.configDir, env: machine.env })
  try {
    // 1. New consumer advertises contributionContract: 1 in service.json and /healthz.
    const liveAddr = readServiceAddress(machine.env)
    assert.equal(supportsContributionContract(liveAddr, 1), true)
    const health = await getJson(service.url, "/healthz")
    assert.equal(health.json.contributionContract, 1)

    // 2. Old consumer (service.json without contributionContract) -> feature detection returns false,
    //    so a new publisher falls back to legacy namespace only.
    const legacyStateDir = join(machine.dir, "old-consumer-state")
    const oldEnv = { ...machine.env, RIZZSTRUCTIONS_STATE_DIR: legacyStateDir }
    writeServiceAddress({ url: service.url, pid: process.pid, startedAt: new Date().toISOString() }, oldEnv)
    assert.equal(supportsContributionContract(readServiceAddress(oldEnv), 1), false)

    // 3. Existing host-routed namespace publisher talking to new consumer keeps working unchanged.
    const legacyPub = await postJson(service.url, "/state", {
      program: "wotter",
      scope: "machine",
      namespace: "mcp-servers",
      value: sampleHostRoutedMcpSnapshot(77001),
    })
    assert.equal(legacyPub.status, 200)
    const legacyEv = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-legacy-pub",
      idePid: 77001,
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "legacy-1",
      eventKind: "prompt",
      overrides: { prompt: "Start compat-check work.", model: "claude-sonnet-4" },
    })
    const legacyPlaced = (legacyEv.json.handoff as { placedPrompts: { id: string }[] }).placedPrompts
    assert.ok(legacyPlaced.some((p) => p.id === "stale-mcp-server"), "host-routed stale-mcp-server rule should still fire")

    // 4. Newer publisher sending contract: 2 to contract: 1 service receives loud unsupported-contract refusal.
    const compiled = installBeaconFixture(machine.env)
    const tip = compiled.get("beacon/allowance-tip")!
    const v2Attempt = await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-v2",
      contribute: {
        owner: "beacon",
        id: "allowance-tip",
        revision: 1,
        contract: 2,
        content: { ref: tip.ref, digest: tip.digest },
        facts: { itemName: "future" },
        observedAt: new Date().toISOString(),
      },
    })
    assert.equal(v2Attempt.status, 400)
    assert.equal((v2Attempt.json.error as { reason: string }).reason, "unsupported-contract")
  } finally {
    await service.close()
    rmSync(machine.dir, { recursive: true, force: true })
  }
})

test("t-88bd63: migration anti-double-emission silences legacy rule when active contribution supersedes it", async () => {
  const machine = createContributionTestMachine("riz-migrate-")
  const migratedMap = installFixtureContributionDeck(machine.env, {
    tool: "wotter",
    files: {
      "files/mcp-tip.md":
        "Migrated owner-defined stale MCP tip: restart {{toolName}}.",
    },
    contributions: [
      {
        id: "stale-mcp-migrated",
        label: "Stale MCP server (owner-defined)",
        wireId: "stale-mcp-server",
        supersedesLegacyRuleId: "stale-mcp-server",
        on: ["prompt"],
        priority: "high",
        factKeys: ["toolName"],
        pace: { perRevision: true },
        maxAgeMs: 1_800_000,
        forms: {
          fullFile: "files/mcp-tip.md",
          brief: "Restart {{toolName}}.",
          nudge: "Restart {{toolName}}.",
        },
      },
    ],
  })
  const migrated = migratedMap.get("wotter/stale-mcp-migrated")!
  const service = await startRizzstructionsService({ configDir: machine.configDir, env: machine.env })
  try {
    const nowIso = new Date().toISOString()
    // Dual-publish BOTH legacy host-routed namespace AND new generic contribution during migration!
    await postJson(service.url, "/state", {
      program: "wotter",
      scope: "machine",
      namespace: "mcp-servers",
      value: sampleHostRoutedMcpSnapshot(77002),
    })
    const contribPub = await postJson(service.url, "/state", {
      program: "wotter",
      scope: "machine",
      contribute: {
        owner: "wotter",
        id: "stale-mcp-migrated",
        revision: 1,
        contract: 1,
        content: { ref: migrated.ref, digest: migrated.digest },
        facts: { toolName: "rattorney" },
        match: { idePids: [77002] },
        observedAt: nowIso,
      },
    })
    assert.equal(contribPub.status, 200, JSON.stringify(contribPub.json))

    const ev = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-dual",
      idePid: 77002,
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "dual-1",
      eventKind: "prompt",
      overrides: { prompt: "Start compat-check dual-publish turn.", model: "claude-sonnet-4" },
    })
    const placed = (ev.json.handoff as { placedPrompts: { id: string; text: string }[] }).placedPrompts
    const mcpItems = placed.filter((p) => p.id === "stale-mcp-server")
    assert.equal(mcpItems.length, 1, "coexisting legacy and generic paths must emit exactly once (zero double emission)")
    assert.ok(mcpItems[0]!.text.includes("Migrated owner-defined stale MCP tip"), "new generic contribution should take precedence")

    // Withdrawing the new contribution cleanly restores legacy rule fallback on a fresh session!
    await postJson(service.url, "/state", {
      program: "wotter",
      scope: "machine",
      contribute: { owner: "wotter", id: "stale-mcp-migrated", revision: 2, contract: 1, withdraw: true },
    })
    const fallbackEv = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-fallback",
      idePid: 77002,
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "dual-2",
      eventKind: "prompt",
      overrides: { prompt: "After withdrawal compat-check.", model: "claude-sonnet-4" },
    })
    const fallbackItems = (fallbackEv.json.handoff as { placedPrompts: { id: string; text: string }[] }).placedPrompts.filter(
      (p) => p.id === "stale-mcp-server",
    )
    assert.equal(fallbackItems.length, 1)
    assert.equal(fallbackItems[0]!.text.includes("Migrated owner-defined stale MCP tip"), false)
  } finally {
    await service.close()
    rmSync(machine.dir, { recursive: true, force: true })
  }
})

test("t-88bd63: disabled, missing, stale, upgraded tools and failing contributions leave unrelated work usable", async () => {
  const machine = createContributionTestMachine("riz-tools-")
  writeFileSync(
    join(machine.configDir, "targets.json"),
    JSON.stringify({
      general: {
        reminders: [
          {
            id: "standing-rule",
            title: "Standing playbook reminder",
            priority: "high",
            forms: { full: "Always keep unrelated work usable.", brief: "Keep work usable.", nudge: "Stay usable." },
          },
        ],
      },
      targets: {},
    }),
    "utf8",
  )

  // 1. Missing / zero companions installed: standalone rizzstructions works cleanly.
  writeTestToolsRegistry(machine.env, {})
  const standaloneService = await startRizzstructionsService({ configDir: machine.configDir, env: machine.env })
  try {
    const ev = await postJson(standaloneService.url, "/event", {
      program: "claude-code",
      session: "ses-standalone",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "solo-1",
      eventKind: "prompt",
      overrides: { prompt: "Standalone check" },
    })
    const placed = (ev.json.handoff as { placedPrompts: { id: string }[] }).placedPrompts
    assert.ok(placed.some((p) => p.id === "reminder:standing-rule"))
  } finally {
    await standaloneService.close()
  }

  // 2. Disabled, stale, upgraded, and broken/corrupt neighbour tools.
  const healthyV1 = installFixtureContributionDeck(machine.env, {
    tool: "healthy-tool",
    version: "1.0.0",
    files: { "files/tip.md": "Healthy v1 says {{msg}}." },
    contributions: [
      {
        id: "tip",
        label: "Healthy tip",
        on: ["prompt"],
        factKeys: ["msg"],
        maxAgeMs: 60_000,
        pace: { perRevision: true },
        forms: { fullFile: "files/tip.md", brief: "Healthy v1 {{msg}}.", nudge: "Healthy v1." },
      },
    ],
  }).get("healthy-tool/tip")!

  const disabledTip = installFixtureContributionDeck(machine.env, {
    tool: "disabled-tool",
    files: { "files/tip.md": "Disabled should stay silent: {{msg}}." },
    contributions: [
      {
        id: "tip",
        label: "Disabled tip",
        on: ["prompt"],
        factKeys: ["msg"],
        forms: { fullFile: "files/tip.md", brief: "Disabled {{msg}}.", nudge: "Disabled." },
      },
    ],
  }).get("disabled-tool/tip")!

  // Corrupt rizzplay JSON on disk for "broken-tool".
  mkdirSync(rizzplayStoreDir(machine.env), { recursive: true })
  writeFileSync(join(rizzplayStoreDir(machine.env), "broken-tool.json"), "{ invalid json !!!", "utf8")

  const service = await startRizzstructionsService({ configDir: machine.configDir, env: machine.env })
  try {
    // Malformed publish from broken-tool fails loudly without affecting healthy-tool or playbook rules.
    const brokenPub = await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-mixed",
      contribute: {
        owner: "broken-tool",
        id: "crash",
        revision: 1,
        contract: 1,
        content: { ref: "broken-tool/crash", digest: "sha256:" + "a".repeat(64) },
        facts: {},
        observedAt: new Date().toISOString(),
      },
    })
    assert.equal(brokenPub.status, 400)

    // Publish valid disabled-tool contribution, then mark disabled-tool enabled: false in cmoniq-tools.json.
    await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-mixed",
      contribute: {
        owner: "disabled-tool",
        id: "tip",
        revision: 1,
        contract: 1,
        content: { ref: disabledTip.ref, digest: disabledTip.digest },
        facts: { msg: "muted" },
        observedAt: new Date().toISOString(),
      },
    })
    const currentTools = JSON.parse(
      (await import("node:fs")).readFileSync(machine.env.CMONIQ_TOOLS_FILE!, "utf8"),
    ) as { tools: Record<string, Record<string, unknown>> }
    currentTools.tools["disabled-tool"] = { ...currentTools.tools["disabled-tool"], enabled: false }
    writeTestToolsRegistry(machine.env, currentTools.tools)

    // Stale observedAt (> maxAgeMs 60_000) expires silently without breaking standing-rule.
    const staleObservedAt = new Date(Date.now() - 120_000).toISOString()
    await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-mixed",
      contribute: {
        owner: "healthy-tool",
        id: "tip",
        revision: 1,
        contract: 1,
        content: { ref: healthyV1.ref, digest: healthyV1.digest },
        facts: { msg: "stale-data" },
        observedAt: staleObservedAt,
      },
    })
    const staleEv = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-mixed",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "mix-1",
      eventKind: "prompt",
      overrides: { prompt: "Mixed tools check" },
    })
    const stalePlaced = (staleEv.json.handoff as { placedPrompts: { id: string }[] }).placedPrompts
    assert.ok(stalePlaced.some((p) => p.id === "reminder:standing-rule"), "unrelated playbook rule stays usable")
    assert.equal(stalePlaced.some((p) => p.id === "disabled-tool/tip"), false, "disabled tool must stay silent")
    assert.equal(stalePlaced.some((p) => p.id === "healthy-tool/tip"), false, "stale observation must expire silently")

    // Upgrade healthy-tool compiled rizzplay to v2: old v1 digest is rejected (stale publisher),
    // upgraded v2 digest succeeds and delivers updated wording!
    const healthyV2 = installFixtureContributionDeck(machine.env, {
      tool: "healthy-tool",
      version: "2.0.0",
      files: { "files/tip.md": "Healthy v2 upgraded says {{msg}}." },
      contributions: [
        {
          id: "tip",
          label: "Healthy tip",
          on: ["prompt"],
          factKeys: ["msg"],
          maxAgeMs: 60_000,
          pace: { perRevision: true },
          forms: { fullFile: "files/tip.md", brief: "Healthy v2 {{msg}}.", nudge: "Healthy v2." },
        },
      ],
    }).get("healthy-tool/tip")!
    assert.notEqual(healthyV2.digest, healthyV1.digest)

    const staleDigestAttempt = await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-mixed",
      contribute: {
        owner: "healthy-tool",
        id: "tip",
        revision: 2,
        contract: 1,
        content: { ref: healthyV1.ref, digest: healthyV1.digest },
        facts: { msg: "old-digest" },
        observedAt: new Date().toISOString(),
      },
    })
    assert.equal(staleDigestAttempt.status, 400)
    assert.equal((staleDigestAttempt.json.error as { reason: string }).reason, "digest-mismatch")

    const upgradedPub = await postJson(service.url, "/state", {
      program: "claude-code",
      session: "ses-mixed",
      contribute: {
        owner: "healthy-tool",
        id: "tip",
        revision: 2,
        contract: 1,
        content: { ref: healthyV2.ref, digest: healthyV2.digest },
        facts: { msg: "fresh-v2" },
        observedAt: new Date().toISOString(),
      },
    })
    assert.equal(upgradedPub.status, 200)
    const upgradedEv = await postJson(service.url, "/event", {
      program: "claude-code",
      session: "ses-mixed",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "mix-2",
      eventKind: "prompt",
      overrides: { prompt: "After upgrade" },
    })
    const upgradedText = (upgradedEv.json.handoff as { sayText: string }).sayText
    assert.ok(upgradedText.includes("Healthy v2 upgraded says fresh-v2"))
  } finally {
    await service.close()
    rmSync(machine.dir, { recursive: true, force: true })
  }
})
