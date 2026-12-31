import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { cmoniqToolsPath, isCmoniqToolEnabled } from "../src/service/cmoniq-tools.js"
import { compileServiceRules } from "../src/service/rules.js"
import { startRizzstructionsService, type ServiceEventAnswer } from "../src/index.js"

test("cmoniqToolsPath honours CMONIQ_TOOLS_FILE and XDG_CONFIG_HOME", () => {
  assert.equal(cmoniqToolsPath({ CMONIQ_TOOLS_FILE: "/tmp/tools.json" }), "/tmp/tools.json")
  assert.equal(
    cmoniqToolsPath({ XDG_CONFIG_HOME: "/tmp/xdg" }),
    "/tmp/xdg/cmoniq/cmoniq-tools.json",
  )
})

test("isCmoniqToolEnabled returns false for missing, malformed, absent, or disabled entries", () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-cmoniq-tools-"))
  try {
    const missing = join(dir, "missing.json")
    assert.equal(isCmoniqToolEnabled("rattorney", { CMONIQ_TOOLS_FILE: missing }), false)

    const bad = join(dir, "bad.json")
    writeFileSync(bad, "{ not json")
    assert.equal(isCmoniqToolEnabled("rattorney", { CMONIQ_TOOLS_FILE: bad }), false)

    const standalone = join(dir, "standalone.json")
    writeFileSync(
      standalone,
      JSON.stringify({ version: 1, tools: { rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" } } }),
    )
    assert.equal(isCmoniqToolEnabled("rizzstructions", { CMONIQ_TOOLS_FILE: standalone }), true)
    assert.equal(isCmoniqToolEnabled("rattorney", { CMONIQ_TOOLS_FILE: standalone }), false)

    const disabled = join(dir, "disabled.json")
    writeFileSync(
      disabled,
      JSON.stringify({ version: 1, tools: { rattorney: { enabled: false } } }),
    )
    assert.equal(isCmoniqToolEnabled("rattorney", { CMONIQ_TOOLS_FILE: disabled }), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("compileServiceRules omits request-contract rules unless rattorney is enabled in cmoniq-tools.json", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-rules-gate-"))
  try {
    const standalone = join(dir, "standalone.json")
    writeFileSync(standalone, JSON.stringify({ version: 1, tools: {} }))
    const withoutRattorney = await compileServiceRules(undefined, dir, [], {
      CMONIQ_TOOLS_FILE: standalone,
      RIZZSTRUCTIONS_CONFIG_DIR: join(dir, "playbook"),
    })
    assert.equal(withoutRattorney.byOwner.has("request-contract"), false)

    const withRattorneyFile = join(dir, "with-rattorney.json")
    writeFileSync(
      withRattorneyFile,
      JSON.stringify({
        version: 1,
        tools: {
          rattorney: { package: "@cmoniq/cmoniq-rattorney" },
          reqcoon: { package: "@cmoniq/cmoniq-reqcoon" },
        },
      }),
    )
    const withRattorney = await compileServiceRules(undefined, dir, [], {
      CMONIQ_TOOLS_FILE: withRattorneyFile,
      RIZZSTRUCTIONS_CONFIG_DIR: join(dir, "playbook"),
    })
    assert.equal(
      withRattorney.byOwner.has("request-contract"),
      false,
      "all request-contract and requirement-identification rules now live in owner contributions, not built-ins",
    )
    assert.equal(
      withRattorney.byOwner.has("chain-propagation"),
      false,
      "chain-propagation now lives in reqcoon contributions, not built-ins",
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("standalone rizzstructions service never delivers rattorney rules when rattorney is absent", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-standalone-svc-"))
  writeFileSync(
    join(dir, "targets.json"),
    JSON.stringify({
      general: {
        reminders: [
          {
            id: "breath-and-align",
            title: "BREATH & ALIGN",
            enabled: true,
            forms: {
              full: "Pause and check alignment.",
              brief: "Check alignment.",
              nudge: "Check alignment.",
            },
          },
        ],
      },
      targets: {},
    }),
  )
  const missingTools = join(dir, "cmoniq-tools.json")
  const service = await startRizzstructionsService({
    configDir: dir,
    port: 0,
    announce: false,
    env: { ...process.env, CMONIQ_TOOLS_FILE: missingTools, RIZZSTRUCTIONS_CONFIG_DIR: join(dir, "playbook") },
  })
  try {
    await fetch(`${service.url}/state`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        program: "claude-code",
        session: "s1",
        namespace: "contract",
        value: {
          phase: "validated",
          isChatOnly: false,
          requests: [{ meaning: "test", outcome: "completed", thread: ["r1"] }],
          settled: [],
        },
      }),
    })
    const res = await fetch(`${service.url}/event`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        program: "claude-code",
        session: "s1",
        moments: ["prompt"],
        configDir: dir,
      }),
    })
    const answer = (await res.json()) as ServiceEventAnswer
    const ids = answer.deliveries.map((d) => d.id)
    assert.ok(ids.includes("reminder:breath-and-align"), "breath-and-align still delivers")
    assert.ok(!ids.includes("accountability-card"), "rattorney accountability-card is not delivered")
    assert.ok(!ids.includes("offline-mode"), "rattorney offline-mode is not delivered")
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
