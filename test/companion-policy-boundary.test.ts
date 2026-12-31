import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { rizzplayPath, writeStoredRizzplay, type Rizzplay, type RizzplayContribution } from "@cmoniq/cmoniq-rizzler"
import { ServiceSessions } from "../src/service/sessions.js"
import { setFocusOfSession } from "../src/tools/focus-command.js"
import { createRizzstructionsTool } from "../src/tools/rizzstructions-tool.js"

/**
 * Companion policy boundary tests (`t-93c969`):
 * - Policy, rendering, and delivery effects remain distinct.
 * - A live machine-state update arriving between selection and handoff (or while queued)
 *   never marks a newer quota target or newer wake-up task as seen.
 * - Restarting with persisted pending companion items flushes valid items cleanly and drops
 *   items invalidated by newer live state (such as snooze or superseded quota targets).
 */

const QUOTA_ADVICE_WIRE_ID = "quota-advice"
const DEFERRED_WAKEUP_WIRE_ID = "deferred-wakeup"
const THIS_DIR = dirname(fileURLToPath(import.meta.url))
const RIZZSTRUCTIONS_ROOT = resolve(THIS_DIR, "../..")
const QUOTAPUS_BUNDLED_RIZZDECK = resolve(RIZZSTRUCTIONS_ROOT, "../quotapus/rizzdeck")
const QUOTAPUS_BUNDLED_RIZZPLAY = resolve(RIZZSTRUCTIONS_ROOT, "../quotapus/rizzplay/quotapus.json")
const RATTORNEY_BUNDLED_RIZZDECK = resolve(RIZZSTRUCTIONS_ROOT, "../rattorney/rizzdeck")
const RATTORNEY_BUNDLED_RIZZPLAY = resolve(RIZZSTRUCTIONS_ROOT, "../rattorney/rizzplay/rattorney.json")

function makeEnv(dir: string, tools: Record<string, unknown>): NodeJS.ProcessEnv {
  const cfgDir = join(dir, "xdg-config")
  const stateDir = join(dir, "xdg-state")
  mkdirSync(cfgDir, { recursive: true })
  mkdirSync(stateDir, { recursive: true })
  const toolsFile = join(cfgDir, "cmoniq-tools.json")
  writeFileSync(toolsFile, JSON.stringify({ version: 1, tools }, null, 2), "utf8")
  return {
    ...process.env,
    HOME: dir,
    XDG_CONFIG_HOME: cfgDir,
    XDG_STATE_HOME: stateDir,
    CMONIQ_TOOLS_FILE: toolsFile,
  }
}

function installBundledQuotapusContribution(env: NodeJS.ProcessEnv): RizzplayContribution {
  const rizzplay = JSON.parse(readFileSync(QUOTAPUS_BUNDLED_RIZZPLAY, "utf8")) as Rizzplay
  const compiled = rizzplay.contributions?.find((entry) => entry.ref === "quotapus/quota-advice")
  assert.ok(compiled, "bundled quotapus/rizzplay/quotapus.json must define quotapus/quota-advice")
  const storedPath = rizzplayPath(env, "quotapus", "any")
  writeStoredRizzplay(storedPath, {
    tool: "quotapus",
    surface: "any",
    inputHash: rizzplay.inputHash,
    compiledAt: new Date().toISOString(),
    rizzplay,
  })
  const registryPath = env.CMONIQ_TOOLS_FILE!
  const registry = JSON.parse(readFileSync(registryPath, "utf8")) as {
    version: number
    tools: Record<string, Record<string, unknown>>
  }
  registry.tools.quotapus = {
    package: "@cmoniq/cmoniq-quotapus",
    enabled: true,
    governedBy: "rizzstructions",
    rizzdeck: QUOTAPUS_BUNDLED_RIZZDECK,
    rizzplays: [storedPath],
  }
  writeFileSync(registryPath, JSON.stringify(registry, null, 2), "utf8")
  return compiled
}

function quotaContribution(
  compiled: RizzplayContribution,
  revision: number,
  subscription: string,
  label: string,
  pool: string,
  nowIso: string,
) {
  return {
    program: "quotapus",
    scope: "machine" as const,
    contribute: {
      owner: "quotapus",
      id: "quota-advice",
      revision,
      contract: 1,
      content: { ref: compiled.ref, digest: compiled.digest },
      facts: {
        targetKey: `${subscription}/${pool}`,
        topSubscription: subscription,
        topLabel: label,
        topPool: pool,
        topReason: `${label} ${pool} has high expiring room`,
        activeSubscription: "claude",
        activeContext: "claude (steady room)",
        dismissCommand: `quotapus advise dismiss --subscription ${subscription}`,
      },
      observedAt: nowIso,
      expiresAt: new Date(Date.parse(nowIso) + 1_800_000).toISOString(),
    },
  }
}

async function confirmHandoff(
  sessions: ServiceSessions,
  program: string,
  session: string,
  eventId: string,
  answer: Awaited<ReturnType<ServiceSessions["evaluate"]>>,
  sayStatus: "emitted" | "failed" = "emitted",
) {
  if (!answer.handoff?.awaitsConfirmation) return
  const reply = await sessions.commitHandoff({
    program,
    session,
    eventId,
    epoch: answer.handoff.epoch,
    ...(answer.handoff.sayText ? { sayStatus, sayBoundary: "stdout-write" } : {}),
  })
  assert.equal(reply.applied, true)
}

test("t-93c969: changed quota advice contribution between selection and handoff never marks the newer target as seen (WF-RIZ-06)", async (t) => {
  if (!existsSync(QUOTAPUS_BUNDLED_RIZZPLAY)) {
    t.skip("sibling quotapus rizzplay is unavailable in standalone repository")
    return
  }
  const dir = mkdtempSync(join(tmpdir(), "rizz-companion-quota-"))
  const configDir = join(dir, "playbook")
  const memoryDir = join(dir, "memory")
  mkdirSync(configDir, { recursive: true })
  const env = makeEnv(dir, {})
  const compiled = installBundledQuotapusContribution(env)

  try {
    const sessions = new ServiceSessions({ configDir, memoryDir, env, machineEnv: [] })
    const nowIso = new Date().toISOString()

    // 1. Publish target A (`google/weekly`, rev 1) and select it on ev-1 (still awaiting handoff).
    assert.equal(sessions.publishContribution(quotaContribution(compiled, 1, "google", "Gemini Ultra", "weekly", nowIso)).ok, true)

    const ev1 = await sessions.evaluate({
      program: "claude-code",
      session: "ses-quota-race",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-q1",
      eventKind: "prompt",
      overrides: { prompt: "Start working on the task." },
    })
    const q1 = ev1.deliveries.find((d) => d.id === QUOTA_ADVICE_WIRE_ID)
    assert.ok(q1 !== undefined, "expected initial quota advice for google/weekly")
    assert.match(q1.text, /Gemini Ultra/)

    // 2. BEFORE POST /handoff arrives, quotapus publishes a NEW #1 target B (`openai/weekly`, rev 2).
    assert.equal(sessions.publishContribution(quotaContribution(compiled, 2, "openai", "ChatGPT Pro", "weekly", nowIso)).ok, true)

    // 3. Confirm ev-1 (which emitted target A, NOT target B).
    await confirmHandoff(sessions, "claude-code", "ses-quota-race", "ev-q1", ev1, "emitted")

    // 4. Next prompt MUST still deliver target B because only target A was confirmed emitted.
    const ev2 = await sessions.evaluate({
      program: "claude-code",
      session: "ses-quota-race",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-q2",
      eventKind: "prompt",
      overrides: { prompt: "Continue with the next step." },
    })
    const q2 = ev2.deliveries.find((d) => d.id === QUOTA_ADVICE_WIRE_ID)
    assert.ok(q2 !== undefined, "newer target openai/weekly must NOT have been marked seen by google/weekly handoff")
    assert.match(q2.text, /ChatGPT Pro/)

    // 5. If ev-q2 FAILS host handoff, target B still remains unseen and retries on ev-q3.
    await confirmHandoff(sessions, "claude-code", "ses-quota-race", "ev-q2", ev2, "failed")

    const ev3 = await sessions.evaluate({
      program: "claude-code",
      session: "ses-quota-race",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-q3",
      eventKind: "prompt",
      overrides: { prompt: "Retry step." },
    })
    const q3 = ev3.deliveries.find((d) => d.id === QUOTA_ADVICE_WIRE_ID)
    assert.ok(q3 !== undefined, "failed handoff must not suppress openai/weekly")
    assert.match(q3.text, /ChatGPT Pro/)
    await confirmHandoff(sessions, "claude-code", "ses-quota-race", "ev-q3", ev3, "emitted")

    // 6. After target B is confirmed emitted, a fourth prompt stays silent.
    const ev4 = await sessions.evaluate({
      program: "claude-code",
      session: "ses-quota-race",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-q4",
      eventKind: "prompt",
      overrides: { prompt: "One more step." },
    })
    assert.equal(
      ev4.deliveries.some((d) => d.id === QUOTA_ADVICE_WIRE_ID),
      false,
      "confirmed target openai/weekly must stay suppressed",
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("t-93c969: queued quota advice contribution superseded by live update drops stale text and surfaces newer target", async (t) => {
  if (!existsSync(QUOTAPUS_BUNDLED_RIZZPLAY)) {
    t.skip("sibling quotapus rizzplay is unavailable in standalone repository")
    return
  }
  const dir = mkdtempSync(join(tmpdir(), "rizz-companion-quota-queued-"))
  const configDir = join(dir, "playbook")
  const memoryDir = join(dir, "memory")
  mkdirSync(configDir, { recursive: true })

  // Create high-priority standing reminders that fill the 7,500 B opening prompt budget
  // so low-priority `quota-advice` is deferred into the server pending queue on Turn 1.
  const fillerReminders = [
    {
      id: "r1",
      title: "R1",
      priority: "critical",
      forms: { full: "X".repeat(6500), brief: "R1 brief", nudge: "R1 nudge" },
    },
    ...Array.from({ length: 16 }, (_, idx) => ({
      id: `pad-${idx + 1}`,
      title: `Pad ${idx + 1}`,
      priority: "critical",
      forms: { full: "Y".repeat(12), brief: `P${idx + 1}`, nudge: `P${idx + 1}` },
    })),
  ]
  writeFileSync(
    join(configDir, "targets.json"),
    JSON.stringify({ general: { reminders: fillerReminders }, targets: {} }, null, 2),
    "utf8",
  )

  const env = makeEnv(dir, {})
  const compiled = installBundledQuotapusContribution(env)
  try {
    const sessions = new ServiceSessions({ configDir, memoryDir, env, machineEnv: [] })
    const nowIso = new Date().toISOString()

    assert.equal(sessions.publishContribution(quotaContribution(compiled, 1, "google", "Gemini Ultra", "weekly", nowIso)).ok, true)

    // Turn 1: budget crowded -> quota-advice for google/weekly is deferred into pendingQueue.
    const ev1 = await sessions.evaluate({
      program: "claude-code",
      session: "ses-quota-queue",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-c1",
      eventKind: "prompt",
      overrides: { prompt: "Opening prompt." },
    })
    assert.equal(
      ev1.deliveries.some((d) => d.id === QUOTA_ADVICE_WIRE_ID),
      false,
      "low-priority quota advice should be deferred on a crowded opening prompt",
    )
    await confirmHandoff(sessions, "claude-code", "ses-quota-queue", "ev-c1", ev1, "emitted")

    // Live update switches #1 to openai/weekly (rev 2) while google/weekly sits in pendingQueue.
    assert.equal(sessions.publishContribution(quotaContribution(compiled, 2, "openai", "ChatGPT Pro", "weekly", nowIso)).ok, true)

    // Turn 2: stale google/weekly is dropped; fresh openai/weekly is emitted instead!
    const ev2 = await sessions.evaluate({
      program: "claude-code",
      session: "ses-quota-queue",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-c2",
      eventKind: "prompt",
      overrides: { prompt: "Second prompt." },
    })
    const q2 = ev2.deliveries.find((d) => d.id === QUOTA_ADVICE_WIRE_ID)
    assert.ok(q2 !== undefined, "expected fresh openai/weekly advice after stale queued google/weekly dropped")
    assert.match(q2.text, /ChatGPT Pro/)
    assert.doesNotMatch(q2.text, /Gemini Ultra/)
    await confirmHandoff(sessions, "claude-code", "ses-quota-queue", "ev-c2", ev2, "emitted")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

function installBundledRattorneyWakeupContribution(env: NodeJS.ProcessEnv): RizzplayContribution {
  const rizzplay = JSON.parse(readFileSync(RATTORNEY_BUNDLED_RIZZPLAY, "utf8")) as Rizzplay
  const compiled = rizzplay.contributions?.find((entry) => entry.ref === "rattorney/deferred-wakeup")
  assert.ok(compiled, "bundled rattorney/rizzplay/rattorney.json must define rattorney/deferred-wakeup")
  const storedPath = rizzplayPath(env, "rattorney", "any")
  writeStoredRizzplay(storedPath, {
    tool: "rattorney",
    surface: "any",
    inputHash: rizzplay.inputHash,
    compiledAt: new Date().toISOString(),
    rizzplay,
  })
  const registryPath = env.CMONIQ_TOOLS_FILE!
  const registry = JSON.parse(readFileSync(registryPath, "utf8")) as {
    version: number
    tools: Record<string, Record<string, unknown>>
  }
  registry.tools.rattorney = {
    package: "@cmoniq/cmoniq-rattorney",
    enabled: true,
    governedBy: "rizzstructions",
    rizzdeck: RATTORNEY_BUNDLED_RIZZDECK,
    rizzplays: [storedPath],
  }
  writeFileSync(registryPath, JSON.stringify(registry, null, 2), "utf8")
  return compiled
}

test("t-93c969: wake-up live update between selection and handoff, restart with pending queue, and snooze withdrawal via generic contributions", async (t) => {
  if (!existsSync(RATTORNEY_BUNDLED_RIZZPLAY)) {
    t.skip("sibling rattorney rizzplay is unavailable in standalone repository")
    return
  }
  const dir = mkdtempSync(join(tmpdir(), "rizz-companion-wakeup-"))
  const configDir = join(dir, "playbook")
  const memoryDir = join(dir, "memory")
  mkdirSync(configDir, { recursive: true })

  // Crowded opening reminder (~7,200 B) so low-priority wake-up is deferred across a restart.
  const filler = "Y".repeat(7100)
  writeFileSync(
    join(configDir, "targets.json"),
    JSON.stringify(
      {
        general: {
          reminders: [
            {
              id: "w1",
              title: "W1",
              priority: "high",
              forms: { full: `W1 ${filler}`, brief: "W1 brief", nudge: "W1 nudge" },
            },
          ],
        },
      },
      null,
      2,
    ),
    "utf8",
  )

  const env = makeEnv(dir, { rattorney: { enabled: true } })
  const wakeupCompiled = installBundledRattorneyWakeupContribution(env)
  const publishWakeup = (sessions: ServiceSessions, session: string, revision: number, shortId: string, title: string) => {
    const out = sessions.publishContribution({
      program: "claude-code",
      session,
      contribute: {
        owner: "rattorney",
        id: "deferred-wakeup",
        revision,
        contract: 1,
        content: { ref: wakeupCompiled.ref, digest: wakeupCompiled.digest },
        facts: {
          taskIds: [`task:${shortId}`],
          fullLines: [`- **${shortId}** (rizzstructions, backlog): ${title} — matched keyword "deploy".`],
          briefItems: [`${shortId} "${title}" (matched keyword "deploy")`],
          nudgeItems: [`${shortId} "${title}" (matched keyword "deploy")`],
          overflowLine: "",
          overflowNote: "",
          snoozeExample: "2027-01-09",
        },
        observedAt: new Date().toISOString(),
      },
    })
    assert.equal(out.ok, true, JSON.stringify(out))
  }

  try {
    // Part A: Restart with pending queued wake-up contribution.
    const sessions1 = new ServiceSessions({ configDir, memoryDir, env, machineEnv: [] })
    publishWakeup(sessions1, "ses-wake-restart", 1, "t-aaaaaa", "Check alpha migration")

    const ev1 = await sessions1.evaluate({
      program: "claude-code",
      session: "ses-wake-restart",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-w1",
      eventKind: "prompt",
      overrides: { prompt: "Let's deploy the release." },
    })
    assert.equal(ev1.deliveries.some((d) => d.id === DEFERRED_WAKEUP_WIRE_ID), false)
    await confirmHandoff(sessions1, "claude-code", "ses-wake-restart", "ev-w1", ev1, "emitted")

    // Restart service using same memoryDir: storedContributions & pendingQueue survive restart.
    const sessions2 = new ServiceSessions({ configDir, memoryDir, env, machineEnv: [] })

    const ev2 = await sessions2.evaluate({
      program: "claude-code",
      session: "ses-wake-restart",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-w2",
      eventKind: "prompt",
      overrides: { prompt: "Continue deploy checks." },
    })
    const w2 = ev2.deliveries.find((d) => d.id === DEFERRED_WAKEUP_WIRE_ID)
    assert.ok(w2 !== undefined, "queued wake-up must flush cleanly after restart")
    assert.match(w2.text, /t-aaaaaa/)

    // Part B: BEFORE POST /handoff arrives for ev-w2 (rev 1), rattorney publishes rev 2 (taskB).
    publishWakeup(sessions2, "ses-wake-restart", 2, "t-bbbbbb", "Check beta rollback")

    // Confirm ev-w2 (which emitted ONLY rev 1 / taskA).
    await confirmHandoff(sessions2, "claude-code", "ses-wake-restart", "ev-w2", ev2, "emitted")
    const statusAfterEv2 = sessions2.contributionStatusOf({
      scope: "session",
      program: "claude-code",
      session: "ses-wake-restart",
      canonicalId: "rattorney/deferred-wakeup",
    })
    assert.equal(statusAfterEv2?.deliveredRevision, 1, "stale rev 1 handoff must NOT advance deliveredRevision to rev 2")

    // Turn 3 MUST surface rev 2 (taskB) and NOT repeat taskA.
    const ev3 = await sessions2.evaluate({
      program: "claude-code",
      session: "ses-wake-restart",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-w3",
      eventKind: "prompt",
      overrides: { prompt: "Finish deploy verification." },
    })
    const w3 = ev3.deliveries.find((d) => d.id === DEFERRED_WAKEUP_WIRE_ID)
    assert.ok(w3 !== undefined, "taskB (rev 2) must still fire after live update during taskA (rev 1) handoff")
    assert.match(w3.text, /t-bbbbbb/)
    assert.doesNotMatch(w3.text, /t-aaaaaa/)
    await confirmHandoff(sessions2, "claude-code", "ses-wake-restart", "ev-w3", ev3, "emitted")

    // Part C: Queued wake-up withdrawn (e.g. snoozed in rattorney) before flush is dropped without emitting.
    const sessions3 = new ServiceSessions({ configDir, memoryDir: join(dir, "memory-snooze"), env, machineEnv: [] })
    publishWakeup(sessions3, "ses-wake-snooze", 1, "t-aaaaaa", "Check alpha migration")
    const s1 = await sessions3.evaluate({
      program: "claude-code",
      session: "ses-wake-snooze",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-s1",
      eventKind: "prompt",
      overrides: { prompt: "Start deploy." },
    })
    assert.equal(s1.deliveries.some((d) => d.id === DEFERRED_WAKEUP_WIRE_ID), false)
    await confirmHandoff(sessions3, "claude-code", "ses-wake-snooze", "ev-s1", s1, "emitted")

    // Withdraw before Turn 2 (rattorney snoozed taskA).
    const wd = sessions3.publishContribution({
      program: "claude-code",
      session: "ses-wake-snooze",
      contribute: { owner: "rattorney", id: "deferred-wakeup", revision: 2, contract: 1, withdraw: true },
    })
    assert.equal(wd.ok, true)
    const s2 = await sessions3.evaluate({
      program: "claude-code",
      session: "ses-wake-snooze",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-s2",
      eventKind: "prompt",
      overrides: { prompt: "Continue deploy." },
    })
    assert.equal(
      s2.deliveries.some((d) => d.id === DEFERRED_WAKEUP_WIRE_ID),
      false,
      "withdrawn wake-up must be dropped from pendingQueue instead of emitting stale text",
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("t-3701f2: generic contribution handoff rollback never advances deliveredRevision for reqcoon chain-propagation", async (t) => {
  if (!existsSync(resolve(RIZZSTRUCTIONS_ROOT, "../reqcoon/rizzplay/reqcoon.json"))) {
    t.skip("sibling reqcoon rizzplay is unavailable in standalone repository")
    return
  }
  const dir = mkdtempSync(join(tmpdir(), "rizz-companion-chain-rollback-"))
  const configDir = join(dir, "playbook")
  const memoryDir = join(dir, "memory")
  mkdirSync(configDir, { recursive: true })
  const env = makeEnv(dir, {})
  const reqcoonPlay = JSON.parse(
    readFileSync(resolve(RIZZSTRUCTIONS_ROOT, "../reqcoon/rizzplay/reqcoon.json"), "utf8"),
  ) as Rizzplay
  const compiled = reqcoonPlay.contributions?.find((c) => c.ref === "reqcoon/chain-propagation-instruction")
  assert.ok(compiled, "bundled reqcoon/rizzplay/reqcoon.json must define reqcoon/chain-propagation-instruction")
  const storedPath = rizzplayPath(env, "reqcoon", "any")
  writeStoredRizzplay(storedPath, {
    tool: "reqcoon",
    surface: "any",
    inputHash: reqcoonPlay.inputHash,
    compiledAt: new Date().toISOString(),
    rizzplay: reqcoonPlay,
  })
  const registry = JSON.parse(readFileSync(env.CMONIQ_TOOLS_FILE!, "utf8")) as {
    version: number
    tools: Record<string, Record<string, unknown>>
  }
  registry.tools.reqcoon = {
    package: "@cmoniq/cmoniq-reqcoon",
    enabled: true,
    governedBy: "rizzstructions",
    rizzdeck: resolve(RIZZSTRUCTIONS_ROOT, "../reqcoon/rizzdeck"),
    rizzplays: [storedPath],
  }
  writeFileSync(env.CMONIQ_TOOLS_FILE!, JSON.stringify(registry, null, 2), "utf8")

  try {
    const sessions = new ServiceSessions({ configDir, memoryDir, env, machineEnv: [] })
    const pub = sessions.publishContribution({
      program: "claude-code",
      session: "ses-chain-pure",
      contribute: {
        owner: "reqcoon",
        id: "chain-propagation-instruction",
        revision: 1,
        contract: 1,
        content: { ref: compiled.ref, digest: compiled.digest },
        facts: {
          lines: ["Requirement chain — the edit of src/core.ts touches the chain:", "- SRQ-DEM-001 — Keep chain propagation pure."],
          briefText: "Requirement chain: SRQ-DEM-001.",
          nudgeText: "Requirement chain touched (SRQ-DEM-001).",
        },
        observedAt: new Date().toISOString(),
      },
    })
    assert.equal(pub.ok, true)

    const ev1 = await sessions.evaluate({
      program: "claude-code",
      session: "ses-chain-pure",
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "ev-ch1",
      eventKind: "tool.after",
      overrides: { tool: "edit", path: "src/core.ts" },
    })
    assert.ok(ev1.deliveries.some((d) => d.id === "chain-propagation-instruction"))
    await confirmHandoff(sessions, "claude-code", "ses-chain-pure", "ev-ch1", ev1, "failed")
    assert.equal(
      sessions.contributionStatusOf({
        scope: "session",
        program: "claude-code",
        session: "ses-chain-pure",
        canonicalId: "reqcoon/chain-propagation-instruction",
      })?.deliveredRevision,
      undefined,
      "failed handoff must not advance deliveredRevision",
    )

    const ev2 = await sessions.evaluate({
      program: "claude-code",
      session: "ses-chain-pure",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-ch2",
      eventKind: "prompt",
      overrides: { prompt: "Next turn." },
    })
    assert.ok(ev2.deliveries.some((d) => d.id === "chain-propagation-instruction"))
    await confirmHandoff(sessions, "claude-code", "ses-chain-pure", "ev-ch2", ev2, "emitted")
    assert.equal(
      sessions.contributionStatusOf({
        scope: "session",
        program: "claude-code",
        session: "ses-chain-pure",
        canonicalId: "reqcoon/chain-propagation-instruction",
      })?.deliveredRevision,
      1,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("t-3701f2: mandatory denials and standalone focus guard survive unavailable guidance and absent/disabled rattorney", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-standalone-focus-"))
  const stateDir = join(dir, "state")
  const configDir = join(dir, "playbook")
  mkdirSync(stateDir, { recursive: true })
  mkdirSync(configDir, { recursive: true })
  // Point service address to a dead port so guidance service is completely unavailable.
  writeFileSync(join(stateDir, "service.json"), JSON.stringify({ url: "http://127.0.0.1:1" }), "utf8")

  try {
    for (const toolsConfig of [{}, { rattorney: { enabled: false } }] as Record<string, unknown>[]) {
      const env = {
        ...makeEnv(dir, toolsConfig),
        XDG_STATE_HOME: stateDir,
        RIZZSTRUCTIONS_NO_AUTOSTART: "1",
      }
      const tool = createRizzstructionsTool({ configDir, env, logDir: null })
      const sessionId = `ses-unfocused-${Object.keys(toolsConfig).length}`

      const refused = await tool.handle({
        kind: "tool.before",
        ide: "claude-code",
        sessionId,
        tool: "edit",
        input: { filePath: "src/app.ts" },
      })
      assert.equal(refused.length, 1, "write without focus must be refused even when guidance is unavailable and rattorney absent/disabled")
      assert.equal(refused[0]!.kind, "refuse")
      assert.match(refused[0]!.kind === "refuse" ? refused[0]!.reason : "", /no focus/i)

      // Recording standalone focus allows subsequent writes.
      const focused = setFocusOfSession({ session: sessionId, none: true }, env)
      assert.equal(focused.ok, true)
      const afterFocus = await tool.handle(
        {
          kind: "tool.before",
          ide: "claude-code",
          sessionId,
          tool: "edit",
          input: { filePath: "src/app.ts" },
        },
        { canSay: false, supportsContextMarks: false },
      )
      assert.equal(
        afterFocus.some((action) => action.kind === "refuse"),
        false,
        "write with focus must not be refused",
      )
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("t-3701f2: generic engine, lifecycle policy, message composer, catalogue, session orchestration, and adherence catalog hold zero companion-specific branches", () => {
  const srcRoot = fileURLToPath(new URL("../../src", import.meta.url))
  const genericFiles = [
    "core/engine.ts",
    "core/session-ledger.ts",
    "core/session-ledger-commit.ts",
    "core/lifecycle-policy.ts",
    "core/compose-message.ts",
    "core/deduplicate-candidates.ts",
    "service/runtime-catalogue.ts",
    "service/rules.ts",
    "service/sessions.ts",
    "service/host-identity-state.ts",
    "service/handoff-reconcile.ts",
    "service/handoff-commit.ts",
    "service/handoff-commit-record.ts",
    "service/session-handoff.ts",
    "service/evaluate-session-delivery.ts",
    "conditional-instructions/host-routed-guidance.ts",
    "adherence/catalog.ts",
  ]

  const stripComments = (source: string): string =>
    source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")

  const forbidden =
    /\b(?:quotapus|rattorney|reqcoon|wotter|QUOTA_ADVICE_RULE_ID|DEFERRED_WAKEUP_RULE_ID|SessionQuotaAdviceState|SessionWakeupState|SessionIdeMcpState)\b|["'](?:quota-advice|deferred-wakeup|stale-mcp-server|post-edit-mirror|request-reading|requirement-identification|offline-mode|chain-propagation|mcp-servers)["']/g

  for (const rel of genericFiles) {
    const code = stripComments(readFileSync(join(srcRoot, rel), "utf8"))
    const matches = [...code.matchAll(forbidden)].map((m) => m[0])
    assert.deepEqual(
      matches,
      [],
      `Generic runtime file src/${rel} must not contain companion-specific branches, found: ${matches.join(", ")}`,
    )
  }
})
