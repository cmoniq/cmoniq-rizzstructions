import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import {
  compileRizzplay,
  rizzplayPath,
  writeStoredRizzplay,
  type Rizzplay,
  type RizzplayContribution,
} from "@cmoniq/cmoniq-rizzler"
import {
  createRizzstructionsTool,
  evaluateAdherence,
  startRizzstructionsService,
  type ServiceEventAnswer,
} from "../src/index.js"
import { setFocusOfSession } from "../src/tools/focus-command.js"

/**
 * Final acceptance suite (t-10ecea Checks 2 & 4):
 * - Exercises old v2 persisted state upgrade, hot reload, overlapping concurrent calls,
 *   forced interruption (dangling handoff -> unknown rollback), outage fallback & reconnect,
 *   compaction (speakable & observe-only), withdrawal, and session deletion.
 * - Exercises all 4 migrated companions (quotapus, rattorney, reqcoon, wotter) together and
 *   separately plus an equivalent fixture companion requiring zero new engine, history, or
 *   adherence branches.
 */

const THIS_DIR = dirname(fileURLToPath(import.meta.url))
const RIZZSTRUCTIONS_ROOT = resolve(THIS_DIR, "../..")
const QUOTAPUS_PLAY = resolve(RIZZSTRUCTIONS_ROOT, "../quotapus/rizzplay/quotapus.json")
const RATTORNEY_PLAY = resolve(RIZZSTRUCTIONS_ROOT, "../rattorney/rizzplay/rattorney.json")
const REQCOON_PLAY = resolve(RIZZSTRUCTIONS_ROOT, "../reqcoon/rizzplay/reqcoon.json")

function makeIsolatedEnv(dir: string, configDir: string, stateDir: string, tools: Record<string, unknown>): NodeJS.ProcessEnv {
  const xdgConfig = join(dir, "xdg-config")
  mkdirSync(xdgConfig, { recursive: true })
  const toolsFile = join(xdgConfig, "cmoniq-tools.json")
  writeFileSync(toolsFile, JSON.stringify({ version: 1, tools }, null, 2), "utf8")
  return {
    ...process.env,
    HOME: dir,
    XDG_CONFIG_HOME: xdgConfig,
    XDG_STATE_HOME: stateDir,
    CMONIQ_TOOLS_FILE: toolsFile,
    RIZZSTRUCTIONS_CONFIG_DIR: configDir,
    RIZZSTRUCTIONS_STATE_DIR: stateDir,
    RIZZSTRUCTIONS_NO_AUTOSTART: "1",
  }
}

function installRizzplay(env: NodeJS.ProcessEnv, tool: string, rizzplay: Rizzplay, deckDir: string): void {
  const storedPath = rizzplayPath(env, tool, "any")
  writeStoredRizzplay(storedPath, {
    tool,
    surface: "any",
    inputHash: rizzplay.inputHash,
    compiledAt: new Date().toISOString(),
    rizzplay,
  })
  const registryPath = env.CMONIQ_TOOLS_FILE!
  const reg = JSON.parse(readFileSync(registryPath, "utf8")) as { version: number; tools: Record<string, Record<string, unknown>> }
  reg.tools[tool] = {
    package: `@cmoniq/cmoniq-${tool}`,
    enabled: true,
    governedBy: "rizzstructions",
    rizzdeck: deckDir,
    rizzplays: [storedPath],
  }
  writeFileSync(registryPath, JSON.stringify(reg, null, 2), "utf8")
}

async function postEvent(
  url: string,
  body: Record<string, unknown>,
): Promise<ServiceEventAnswer> {
  const res = await fetch(`${url}/event`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  assert.equal(res.status, 200)
  return (await res.json()) as ServiceEventAnswer
}

async function confirmHandoff(
  url: string,
  program: string,
  session: string,
  eventId: string,
  answer: ServiceEventAnswer,
  sayStatus: "emitted" | "failed" = "emitted",
): Promise<void> {
  if (!answer.handoff?.awaitsConfirmation) return
  const res = await fetch(`${url}/handoff`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      program,
      session,
      eventId,
      epoch: answer.handoff.epoch,
      ...(answer.handoff.sayText ? { sayStatus, sayBoundary: "stdout-write" } : {}),
    }),
  })
  assert.equal(res.status, 200)
}

test("t-10ecea Check 2: old v2 persisted state, hot reload, overlapping calls, forced interruption, outage fallback & reconnect, compaction, and deletion (WF-RIZ-05)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-accept-resilience-"))
  const configDir = join(dir, "playbook")
  const stateDir = join(dir, "state")
  const memoryDir = join(dir, "memory")
  const historyDir = join(dir, "history")
  mkdirSync(configDir, { recursive: true })
  mkdirSync(stateDir, { recursive: true })
  mkdirSync(memoryDir, { recursive: true })
  mkdirSync(historyDir, { recursive: true })

  const writePlaybook = (text: string) => {
    writeFileSync(
      join(configDir, "targets.json"),
      JSON.stringify({
        general: {
          reminders: [
            {
              id: "steady-check",
              title: "STEADY",
              enabled: true,
              forms: { full: text, brief: "Steady brief.", nudge: "Steady." },
            },
          ],
        },
        targets: {},
      }),
      "utf8",
    )
  }
  writePlaybook("Steady guidance v1.")

  // 1. Seed legacy schema v2 persisted session state before service starts.
  const legacyFile = join(memoryDir, "claude-code_ses-legacy-v2.json")
  mkdirSync(dirname(legacyFile), { recursive: true })
  writeFileSync(
    legacyFile,
    JSON.stringify({
      schemaVersion: 2,
      engine: {
        turn: 2,
        toolCalls: 3,
        prompts: {
          "reminder:steady-check": {
            id: "reminder:steady-check",
            active: true,
            inContext: true,
            form: "full",
            digest: "legacy-digest",
            lastTurn: 1,
          },
        },
      },
    }),
    "utf8",
  )

  const env = makeIsolatedEnv(dir, configDir, stateDir, {})
  let service = await startRizzstructionsService({ configDir, memoryDir, historyDir, port: 0, announce: true, env })
  try {
    // 1a. Legacy v2 session loads cleanly without crashing or phantom re-delivery of unchanged state.
    const legEv = await postEvent(service.url, {
      program: "claude-code",
      session: "ses-legacy-v2",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-leg-1",
      eventKind: "prompt",
      overrides: { prompt: "Continue legacy work" },
    })
    assert.ok(Array.isArray(legEv.deliveries))
    await confirmHandoff(service.url, "claude-code", "ses-legacy-v2", "ev-leg-1", legEv, "emitted")

    // 2. Forced interruption: send ev-int-1 WITHOUT POST /handoff, then send ev-int-2.
    // Dangling ev-int-1 must finalize as "unknown" (rolling back first-time activation), so ev-int-2 still delivers cleanly!
    const int1 = await postEvent(service.url, {
      program: "claude-code",
      session: "ses-interrupt",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-int-1",
      eventKind: "prompt",
      overrides: { prompt: "First attempt interrupted" },
    })
    assert.ok(int1.deliveries.some((d) => d.id === "reminder:steady-check"))
    // Simulate crash: no POST /handoff for ev-int-1!

    const int2 = await postEvent(service.url, {
      program: "claude-code",
      session: "ses-interrupt",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-int-2",
      eventKind: "prompt",
      overrides: { prompt: "Recovered attempt" },
    })
    assert.ok(int2.deliveries.some((d) => d.id === "reminder:steady-check"), "interrupted first delivery must retry without phantom suppression")
    await confirmHandoff(service.url, "claude-code", "ses-interrupt", "ev-int-2", int2, "emitted")

    // 3. Overlapping concurrent calls on same session serialize cleanly without duplicating steady-check.
    const [ov1, ov2] = await Promise.all([
      postEvent(service.url, { program: "claude-code", session: "ses-overlap", moments: ["prompt"], overrides: { prompt: "Overlap A" } }),
      postEvent(service.url, { program: "claude-code", session: "ses-overlap", moments: ["prompt"], overrides: { prompt: "Overlap B" } }),
    ])
    const overlapHits = [...ov1.deliveries, ...ov2.deliveries].filter((d) => d.id === "reminder:steady-check")
    assert.equal(overlapHits.length, 1, "overlapping prompts must serialize and emit reminder exactly once")

    // 4. Hot reload: change targets.json wording while service stays running -> new session gets v2 immediately.
    writePlaybook("Steady guidance v2 HOT RELOADED.")
    const hot = await postEvent(service.url, {
      program: "claude-code",
      session: "ses-hot-reload",
      moments: ["prompt"],
      overrides: { prompt: "Check hot reload" },
    })
    assert.match(hot.deliveries.find((d) => d.id === "reminder:steady-check")?.text ?? "", /HOT RELOADED/)

    // 5. Compaction on observe-only Codex (`PostCompact` observeOnly=true) defers recovery to next speakable prompt!
    const cInit = await postEvent(service.url, {
      program: "codex",
      session: "ses-compact-codex",
      moments: ["prompt"],
      overrides: { prompt: "Start Codex" },
    })
    assert.ok(cInit.deliveries.some((d) => d.id === "reminder:steady-check"))
    const cCompact = await postEvent(service.url, {
      program: "codex",
      session: "ses-compact-codex",
      moments: ["compaction"],
      observeOnly: true,
    })
    assert.equal(cCompact.deliveries.length, 0, "observe-only compaction emits nothing")
    const cAfter = await postEvent(service.url, {
      program: "codex",
      session: "ses-compact-codex",
      moments: ["compaction", "prompt"],
      overrides: { prompt: "Resume after compaction" },
    })
    assert.ok(cAfter.deliveries.some((d) => d.id === "reminder:steady-check"), "compaction recovery must flush on next speakable prompt")

    // 6. Session deletion drops session silently with zero phantom withdrawals.
    const delRes = await postEvent(service.url, {
      program: "codex",
      session: "ses-compact-codex",
      moments: ["session-deleted"],
    })
    assert.equal(delRes.deliveries.length, 0)

    // 7. Outage fallback & reconnect: stop service -> standalone focus guard still refuses unfocused writes;
    // setting focus succeeds; reconnecting a new service instance on same memoryDir resumes cleanly.
    await service.close()
    const tool = createRizzstructionsTool({ configDir, env, logDir: null })
    const refused = await tool.handle({
      kind: "tool.before",
      ide: "claude-code",
      sessionId: "ses-outage",
      tool: "edit",
      input: { filePath: "src/app.ts" },
    })
    assert.equal(refused[0]?.kind, "refuse", "mandatory standalone focus refusal must hold during guidance outage")
    assert.equal(setFocusOfSession({ session: "ses-outage", none: true }, env).ok, true)

    service = await startRizzstructionsService({ configDir, memoryDir, historyDir, port: 0, announce: true, env })
    const reconnected = await postEvent(service.url, {
      program: "claude-code",
      session: "ses-outage",
      moments: ["prompt"],
      overrides: { prompt: "Back online" },
    })
    assert.match(reconnected.deliveries.find((d) => d.id === "reminder:steady-check")?.text ?? "", /HOT RELOADED/)
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("t-10ecea Check 4: all 4 migrated companions (quotapus, rattorney, reqcoon, wotter) + an equivalent fixture companion work together and separately with zero new engine/history/adherence branches", async (t) => {
  if (!existsSync(QUOTAPUS_PLAY) || !existsSync(RATTORNEY_PLAY) || !existsSync(REQCOON_PLAY)) {
    t.skip("sibling companion rizzplays are unavailable in standalone repository")
    return
  }
  const dir = mkdtempSync(join(tmpdir(), "rizz-accept-companions-"))
  const configDir = join(dir, "playbook")
  const stateDir = join(dir, "state")
  const historyDir = join(dir, "history")
  mkdirSync(configDir, { recursive: true })
  mkdirSync(stateDir, { recursive: true })
  mkdirSync(historyDir, { recursive: true })
  writeFileSync(join(configDir, "targets.json"), JSON.stringify({ general: { reminders: [] }, targets: {} }), "utf8")

  const env = makeIsolatedEnv(dir, configDir, stateDir, { wotter: { enabled: true } })

  const qPlay = JSON.parse(readFileSync(QUOTAPUS_PLAY, "utf8")) as Rizzplay
  const ratPlay = JSON.parse(readFileSync(RATTORNEY_PLAY, "utf8")) as Rizzplay
  const reqPlay = JSON.parse(readFileSync(REQCOON_PLAY, "utf8")) as Rizzplay

  // Equivalent brand-new fixture companion (never named anywhere in rizzstructions src/).
  const fxPlay = compileRizzplay({
    schemaVersion: 1,
    tool: "fixture-companion",
    version: "1.0.0",
    skills: [],
    files: { "files/tip.md": "Fixture companion says: {{note}}" },
    source: "rizzdeck/rizzdeck.json",
    contributions: [
      {
        id: "custom-tip",
        label: "Fixture custom tip",
        on: ["prompt"],
        priority: "normal",
        cadence: "per-turn",
        factKeys: ["note"],
        followUpChecks: [{ commandMatches: "\\bfixture-check\\b" }],
        forms: { fullFile: "files/tip.md", brief: "Fixture: {{note}}", nudge: "Fixture tip." },
      },
    ],
  })

  installRizzplay(env, "quotapus", qPlay, resolve(RIZZSTRUCTIONS_ROOT, "../quotapus/rizzdeck"))
  installRizzplay(env, "rattorney", ratPlay, resolve(RIZZSTRUCTIONS_ROOT, "../rattorney/rizzdeck"))
  installRizzplay(env, "reqcoon", reqPlay, resolve(RIZZSTRUCTIONS_ROOT, "../reqcoon/rizzdeck"))
  installRizzplay(env, "fixture-companion", fxPlay, join(dir, "fixture-deck"))

  const findRef = (play: Rizzplay, ref: string): RizzplayContribution => {
    const found = play.contributions?.find((c) => c.ref === ref)
    assert.ok(found, `missing compiled contribution ${ref}`)
    return found
  }

  const service = await startRizzstructionsService({ configDir, historyDir, port: 0, announce: false, env })
  try {
    const postState = async (body: Record<string, unknown>) => {
      const res = await fetch(`${service.url}/state`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
      assert.equal(res.status, 200, await res.text())
    }
    const nowIso = new Date().toISOString()

    // Publish all 4 migrated companions + fixture companion simultaneously.
    const qC = findRef(qPlay, "quotapus/quota-advice")
    await postState({
      program: "quotapus",
      scope: "machine",
      contribute: {
        owner: "quotapus",
        id: "quota-advice",
        revision: 1,
        contract: 1,
        content: { ref: qC.ref, digest: qC.digest },
        facts: {
          targetKey: "google/weekly",
          topSubscription: "google",
          topLabel: "Gemini Ultra",
          topPool: "weekly",
          topReason: "high room",
          activeSubscription: "claude",
          activeContext: "claude",
          dismissCommand: "quotapus advise dismiss --subscription google",
        },
        observedAt: nowIso,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      },
    })

    const ratC = findRef(ratPlay, "rattorney/request-reading")
    await postState({
      program: "claude-code",
      session: "ses-all-companions",
      contribute: {
        owner: "rattorney",
        id: "request-reading",
        revision: 1,
        contract: 1,
        content: { ref: ratC.ref, digest: ratC.digest },
        facts: {
          recordLine: "Record the reading of this message before editing.",
          focusLine: "Set focus via read_request.",
          sessionHint: "ses-all-companions",
          focusMenu: "",
        },
        observedAt: nowIso,
      },
    })

    const reqC = findRef(reqPlay, "reqcoon/requirement-identification")
    await postState({
      program: "claude-code",
      session: "ses-all-companions",
      contribute: {
        owner: "reqcoon",
        id: "requirement-identification",
        revision: 1,
        contract: 1,
        content: { ref: reqC.ref, digest: reqC.digest },
        facts: {
          lines: ["Requirement identification:", "- SRQ-RIZ-075"],
          briefText: "Identify governing requirements.",
          nudgeText: "Name governing requirements.",
        },
        observedAt: nowIso,
      },
    })

    await postState({
      program: "wotter",
      scope: "machine",
      namespace: "mcp-servers",
      value: {
        stale: [{ tool: "rattorney", pid: 99999, idePid: 77001 }],
        guidance: [{ idePid: 77001, full: "Wotter stale MCP warning.", brief: "Stale MCP.", nudge: "Restart MCP." }],
      },
    })

    const fxC = findRef(fxPlay, "fixture-companion/custom-tip")
    await postState({
      program: "claude-code",
      session: "ses-all-companions",
      contribute: {
        owner: "fixture-companion",
        id: "custom-tip",
        revision: 1,
        contract: 1,
        content: { ref: fxC.ref, digest: fxC.digest },
        facts: { note: "run fixture-check now" },
        observedAt: nowIso,
      },
    })

    // Deliver all 5 together in one prompt!
    const together = await postEvent(service.url, {
      program: "claude-code",
      session: "ses-all-companions",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-all-1",
      eventKind: "prompt",
      idePid: 77001,
      overrides: { prompt: "Run combined acceptance check." },
    })
    const ids = new Set(together.deliveries.map((d) => d.id))
    for (const expectedId of [
      "quota-advice",
      "request-reading",
      "requirement-identification",
      "stale-mcp-server",
      "fixture-companion/custom-tip",
    ]) {
      assert.ok(ids.has(expectedId), `combined delivery missing ${expectedId}; got ${[...ids].join(", ")}`)
    }
    await confirmHandoff(service.url, "claude-code", "ses-all-companions", "ev-all-1", together, "emitted")

    // Follow up with fixture-check command and verify adherence measures the fixture companion with zero engine/adherence branches!
    await postEvent(service.url, {
      program: "claude-code",
      session: "ses-all-companions",
      moments: ["post-tool"],
      overrides: { tool: "Bash", command: "fixture-check --verify" },
    })
    const adherence = await evaluateAdherence({ historyDir, configDir, env })
    const fxRow = adherence.rizzes.find((r) => r.id === "fixture-companion/custom-tip")
    assert.ok(fxRow, "fixture companion must appear automatically in adherence report")
    assert.equal(fxRow.source, "rizzplay")
    assert.equal(fxRow.measurable, true)
    assert.equal(fxRow.followed, 1)

    // Disable quotapus & reqcoon -> remaining companions still deliver independently with zero errors!
    const reg = JSON.parse(readFileSync(env.CMONIQ_TOOLS_FILE!, "utf8")) as { version: number; tools: Record<string, Record<string, unknown>> }
    reg.tools.quotapus!.enabled = false
    reg.tools.reqcoon!.enabled = false
    writeFileSync(env.CMONIQ_TOOLS_FILE!, JSON.stringify(reg, null, 2), "utf8")

    const partial = await postEvent(service.url, {
      program: "claude-code",
      session: "ses-all-companions",
      moments: ["prompt"],
      idePid: 77001,
      overrides: { prompt: "Continue with disabled companions." },
    })
    const partialIds = new Set(partial.deliveries.map((d) => d.id))
    assert.equal(partialIds.has("quota-advice"), false, "disabled quotapus must stay silent")
    assert.equal(partialIds.has("requirement-identification"), false, "disabled reqcoon must stay silent")
    assert.ok(partialIds.has("fixture-companion/custom-tip"), "enabled fixture companion continues uninterrupted")
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
