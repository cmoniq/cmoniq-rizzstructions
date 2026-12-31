/**
 * Restart resilience, companion suppression counters, legacy compatibility, outage fallback,
 * and 4-IDE hook/history parity for handoff-committed delivery state (`t-d4924c`, Checks 3 & 4).
 */
import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { createClaudeCodeAdapter, runHook } from "@cmoniq/cmoniq-ide-adapter"
import { rizzplayPath, writeStoredRizzplay, type Rizzplay, type RizzplayContribution } from "@cmoniq/cmoniq-rizzler"
import {
  createRizzstructionsTool,
  startRizzstructionsService,
  type RizzstructionsService,
  type ServiceEventAnswer,
  type ServiceEventRequest,
  type ServiceHandoffAnswer,
  type ServiceHandoffReport,
  type TargetRegistry,
} from "../src/index.js"
import { BASELINE_IDS, materializeBaselineWorkspace, SANITIZED_HOST } from "./fixtures/baseline-playbook-fixture.js"
import { runBaselineIdeHook, startBaselineServiceHarness } from "./fixtures/baseline-runtime-fixture.js"
import { compareIdeStepsWithHistory } from "./fixtures/baseline-order-assertions.js"
import { machine, writeRegistry } from "./rizzplays-test-machine.js"

const FORMS = (tag: string, pad = 0) => ({
  full: `FULL ${tag}: ${"x".repeat(pad)} follow all steps.`,
  brief: `BRIEF ${tag}: follow the short rule.`,
  nudge: `NUDGE ${tag}.`,
})

async function postEvent(service: RizzstructionsService, request: ServiceEventRequest): Promise<ServiceEventAnswer> {
  const response = await fetch(`${service.url}/event`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  })
  assert.equal(response.status, 200)
  return (await response.json()) as ServiceEventAnswer
}

async function postHandoff(service: RizzstructionsService, report: ServiceHandoffReport): Promise<ServiceHandoffAnswer> {
  const response = await fetch(`${service.url}/handoff`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(report),
  })
  assert.equal(response.status, 200)
  return (await response.json()) as ServiceHandoffAnswer
}

async function postState(service: RizzstructionsService, body: Record<string, unknown>): Promise<void> {
  const response = await fetch(`${service.url}/state`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  assert.equal(response.status, 200)
}

function writeFile(dir: string, rel: string, content: string): string {
  const full = join(dir, rel)
  mkdirSync(join(full, ".."), { recursive: true })
  writeFileSync(full, content, "utf8")
  return rel
}

function readSessionMemoryFile(memoryDir: string, program: string, session: string): Record<string, unknown> {
  const key = `${program}/${session}`.replace(/[^a-zA-Z0-9._-]/g, "_")
  return JSON.parse(readFileSync(join(memoryDir, `${key}.json`), "utf8")) as Record<string, unknown>
}

const THIS_DIR = dirname(fileURLToPath(import.meta.url))
const RIZZSTRUCTIONS_ROOT = resolve(THIS_DIR, "../..")
const QUOTAPUS_BUNDLED_RIZZDECK = resolve(RIZZSTRUCTIONS_ROOT, "../quotapus/rizzdeck")
const QUOTAPUS_BUNDLED_RIZZPLAY = resolve(RIZZSTRUCTIONS_ROOT, "../quotapus/rizzplay/quotapus.json")
const RATTORNEY_BUNDLED_RIZZDECK = resolve(RIZZSTRUCTIONS_ROOT, "../rattorney/rizzdeck")
const RATTORNEY_BUNDLED_RIZZPLAY = resolve(RIZZSTRUCTIONS_ROOT, "../rattorney/rizzplay/rattorney.json")

function installBundledQuotapusRizzplay(env: NodeJS.ProcessEnv): {
  readonly compiled: RizzplayContribution
  readonly storedPath: string
} {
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
  return { compiled, storedPath }
}

function installBundledRattorneyRizzplay(env: NodeJS.ProcessEnv): {
  readonly wakeupCompiled: RizzplayContribution
  readonly storedPath: string
} {
  const rizzplay = JSON.parse(readFileSync(RATTORNEY_BUNDLED_RIZZPLAY, "utf8")) as Rizzplay
  const wakeupCompiled = rizzplay.contributions?.find((entry) => entry.ref === "rattorney/deferred-wakeup")
  assert.ok(wakeupCompiled, "bundled rattorney/rizzplay/rattorney.json must define rattorney/deferred-wakeup")
  const storedPath = rizzplayPath(env, "rattorney", "any")
  writeStoredRizzplay(storedPath, {
    tool: "rattorney",
    surface: "any",
    inputHash: rizzplay.inputHash,
    compiledAt: new Date().toISOString(),
    rizzplay,
  })
  return { wakeupCompiled, storedPath }
}

function wakeupContributionBody(
  compiled: RizzplayContribution,
  program: string,
  session: string,
  revision: number,
  shortId: string,
  title: string,
): Record<string, unknown> {
  return {
    program,
    session,
    contribute: {
      owner: "rattorney",
      id: "deferred-wakeup",
      revision,
      contract: 1,
      content: { ref: compiled.ref, digest: compiled.digest },
      facts: {
        taskIds: [`task:${shortId}`],
        fullLines: [
          `- **${shortId}** (rizzstructions, backlog): ${title} — matched command "check-wake". Open: \`rattorney task update ${shortId} --status open\` · Snooze: \`rattorney task snooze ${shortId} --until 2027-01-09\` · Drop: \`rattorney task close ${shortId} --resolution dropped\``,
        ],
        briefItems: [
          `${shortId} "${title}" (matched command "check-wake"; open: \`rattorney task update ${shortId} --status open\`, snooze: \`rattorney task snooze ${shortId} --until 2027-01-09\`, drop: \`rattorney task close ${shortId} --resolution dropped\`)`,
        ],
        nudgeItems: [`${shortId} "${title}" (matched command "check-wake")`],
        overflowLine: "",
        overflowNote: "",
        snoozeExample: "2027-01-09",
      },
      observedAt: new Date().toISOString(),
    },
  }
}

function quotaContributionBody(compiled: RizzplayContribution, revision: number, expiresAt: string): Record<string, unknown> {
  return {
    program: "quotapus",
    scope: "machine",
    contribute: {
      owner: "quotapus",
      id: "quota-advice",
      revision,
      contract: 1,
      content: { ref: compiled.ref, digest: compiled.digest },
      facts: {
        targetKey: "openai/general",
        topSubscription: "openai",
        topLabel: "OpenAI",
        topPool: "general",
        topReason: "80% week left",
        activeSubscription: "claude",
        activeContext: "claude (20% week left)",
        dismissCommand: "quotapus advise dismiss --subscription openai",
      },
      observedAt: new Date().toISOString(),
      expiresAt,
      match: { excludePrograms: ["codex"] },
    },
  }
}

test("t-d4924c (Check 3): restart with deferred items (emit, withdraw, drop stale advice, no duplicate notification) and failed quota/wake-up handoff preserving suppression allowance", async (t) => {
  if (!existsSync(QUOTAPUS_BUNDLED_RIZZPLAY) || !existsSync(RATTORNEY_BUNDLED_RIZZPLAY)) {
    t.skip("sibling companion rizzplays are unavailable in standalone repository")
    return
  }
  const { env, dir } = machine()
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  const historyDir = join(dir, "history")
  const memoryDir = join(dir, "memory")
  const contractFile = join(dir, "contracts.json")
  const { compiled: quotapusCompiled, storedPath: quotapusRizzplayPath } = installBundledQuotapusRizzplay(env)
  const { wakeupCompiled: rattorneyWakeupCompiled, storedPath: rattorneyRizzplayPath } = installBundledRattorneyRizzplay(env)
  writeRegistry(env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    quotapus: {
      package: "@cmoniq/cmoniq-quotapus",
      enabled: true,
      governedBy: "rizzstructions",
      rizzdeck: QUOTAPUS_BUNDLED_RIZZDECK,
      rizzplays: [quotapusRizzplayPath],
    },
    rattorney: {
      package: "@cmoniq/cmoniq-rattorney",
      enabled: true,
      governedBy: "rizzstructions",
      rizzdeck: RATTORNEY_BUNDLED_RIZZDECK,
      rizzplays: [rattorneyRizzplayPath],
    },
    squirrelevant: { enabled: true },
  })

  const bigA = writeFile(configDir, "domains/big-a.md", FORMS("BIG-A", 7180).full)
  const deferredLive = writeFile(configDir, "domains/deferred-live.md", FORMS("DEFERRED-LIVE", 1600).full)
  const deferredGone = writeFile(configDir, "domains/deferred-gone.md", FORMS("DEFERRED-GONE", 1600).full)

  const registry: TargetRegistry = {
    domains: {
      "big-a": { description: "Big A", rules: bigA, rulesBrief: "Big A brief.", rulesNudge: "Big A." },
      "deferred-live": { description: "Deferred Live", rules: deferredLive, rulesBrief: "Live brief.", rulesNudge: "Live." },
      "deferred-gone": { description: "Deferred Gone", rules: deferredGone, rulesBrief: "Gone brief.", rulesNudge: "Gone." },
    },
    targets: {},
  }
  writeFileSync(join(configDir, "targets.json"), JSON.stringify(registry, null, 2))

  let service = await startRizzstructionsService({ configDir, port: 0, announce: false, historyDir, memoryDir, contractFile, env })
  try {
    const program = "claude-code"
    const session = "s-restart-queue"

    await postState(service, {
      program,
      session,
      namespace: "contract",
      value: { focus: { abilities: ["domain:big-a", "domain:deferred-live", "domain:deferred-gone"] } },
      notify: {
        id: "notify:restart-once",
        owner: "external-tool",
        label: "External notice",
        form: "full",
        text: "NOTIFY ONCE AFTER RESTART: " + "n".repeat(1500),
      },
    })

    // Event A (prompt, 7,500 B): big-a fits; deferred-live, deferred-gone, and notification defer!
    const evA = await postEvent(service, {
      program,
      session,
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "rs-a",
      eventKind: "prompt",
    })
    assert.ok(evA.handoff!.placedPrompts.length >= 1)
    assert.ok(!evA.handoff!.placedPrompts.some((p) => p.id === "rule:domain:deferred-gone"))
    await postHandoff(service, { program, session, eventId: "rs-a", epoch: evA.handoff!.epoch, sayStatus: "emitted" })

    // Restart service while deferred-live, deferred-gone, and notification sit in persisted pendingQueue!
    await service.close()
    service = await startRizzstructionsService({ configDir, port: 0, announce: false, historyDir, memoryDir, contractFile, env })

    // Withdraw deferred-gone (unsent!) BEFORE Event B -> must cancel silently with ZERO phantom withdrawal!
    await postState(service, {
      program,
      session,
      namespace: "contract",
      value: { focus: { abilities: ["domain:big-a", "domain:deferred-live"] } },
    })

    // Event B (post-tool, 9,500 B): emits deferred-live and notification once; deferred-gone cancelled with zero withdrawal!
    const evB = await postEvent(service, {
      program,
      session,
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "rs-b",
      eventKind: "tool.after",
      overrides: { tool: "bash", command: "ls" },
    })
    const emittedAfterRestart = [...evB.handoff!.placedPrompts.map((p) => p.id)]
    assert.deepEqual(evB.handoff!.placedWithdrawals, [], "withdrawing an unsent deferred item across restart must emit zero phantom withdrawal")
    assert.ok(!emittedAfterRestart.includes("rule:domain:deferred-gone"), "withdrawn deferred item must not emit")
    await postHandoff(service, { program, session, eventId: "rs-b", epoch: evB.handoff!.epoch, sayStatus: "emitted" })

    // Flush any remaining item if notification + deferred-live split across B & C.
    const evC = await postEvent(service, {
      program,
      session,
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "rs-c",
      eventKind: "tool.after",
      overrides: { tool: "bash", command: "pwd" },
    })
    if (evC.handoff?.awaitsConfirmation) {
      emittedAfterRestart.push(...evC.handoff.placedPrompts.map((p) => p.id))
      await postHandoff(service, { program, session, eventId: "rs-c", epoch: evC.handoff.epoch, sayStatus: "emitted" })
    }
    assert.ok(emittedAfterRestart.includes("rule:domain:deferred-live"), "live deferred item must survive restart")
    const notifCount = emittedAfterRestart.filter((id) => id === "notify:restart-once").length
    assert.equal(notifCount, 1, "service notification must arrive once across restart without duplication")

    // Companion/contribution suppression counters: failed quota-advice & deferred-wakeup handoff must NOT spend allowance!
    const compSession = "s-companion-suppression"
    const futureReset = new Date(Date.now() + 30 * 60 * 1000).toISOString()
    await postState(service, quotaContributionBody(quotapusCompiled, 1, futureReset))

    // Stale/dismissed deferred quota-advice across restart (overflow -> restart -> withdraw -> zero stale advice!).
    const staleAdviceSession = "s-stale-advice-restart"
    await postState(service, {
      program: "claude-code",
      session: staleAdviceSession,
      namespace: "contract",
      value: { focus: { abilities: ["domain:big-a"] } },
    })
    const sa1 = await postEvent(service, {
      program: "claude-code",
      session: staleAdviceSession,
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "sa-1",
      eventKind: "prompt",
      overrides: { prompt: "Crowded prompt with quota advice", model: "claude-sonnet-4" },
    })
    assert.ok(!sa1.handoff!.placedPrompts.some((p) => p.id === "quota-advice"), "low-priority quota-advice defers behind big-a")
    await postHandoff(service, { program: "claude-code", session: staleAdviceSession, eventId: "sa-1", epoch: sa1.handoff!.epoch, sayStatus: "emitted" })
    await service.close()
    service = await startRizzstructionsService({ configDir, port: 0, announce: false, historyDir, memoryDir, contractFile, env })
    await postState(service, {
      program: "quotapus",
      scope: "machine",
      contribute: { owner: "quotapus", id: "quota-advice", revision: 2, contract: 1, withdraw: true },
    })
    const sa2 = await postEvent(service, {
      program: "claude-code",
      session: staleAdviceSession,
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "sa-2",
      eventKind: "tool.after",
      overrides: { tool: "bash", command: "ls" },
    })
    assert.ok(!sa2.handoff!.placedPrompts.some((p) => p.id === "quota-advice"), "dismissed deferred quota-advice must never emit after restart")

    // Restore active contribution (rev 3) for failed-handoff suppression allowance verification.
    await postState(service, quotaContributionBody(quotapusCompiled, 3, futureReset))

    // 1) Failed quota-advice handoff preserves suppression allowance.
    const q1 = await postEvent(service, {
      program: "claude-code",
      session: compSession,
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "q-fail",
      eventKind: "prompt",
      overrides: { prompt: "Check quota", model: "claude-sonnet-4" },
    })
    assert.ok(q1.handoff!.placedPrompts.some((p) => p.id === "quota-advice"))
    await postHandoff(service, { program: "claude-code", session: compSession, eventId: "q-fail", epoch: q1.handoff!.epoch, sayStatus: "failed" })

    const q2 = await postEvent(service, {
      program: "claude-code",
      session: compSession,
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "q-ok",
      eventKind: "prompt",
      overrides: { prompt: "Retry quota", model: "claude-sonnet-4" },
    })
    assert.ok(q2.handoff!.placedPrompts.some((p) => p.id === "quota-advice"), "failed quota-advice handoff must preserve suppression allowance")
    await postHandoff(service, { program: "claude-code", session: compSession, eventId: "q-ok", epoch: q2.handoff!.epoch, sayStatus: "emitted" })

    const q3 = await postEvent(service, {
      program: "claude-code",
      session: compSession,
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "q-suppressed",
      eventKind: "prompt",
      overrides: { prompt: "Third turn", model: "claude-sonnet-4" },
    })
    assert.ok(!q3.handoff!.placedPrompts.some((p) => p.id === "quota-advice"), "emitted quota-advice must suppress repeats")

    // 2) Failed deferred-wakeup handoff preserves suppression allowance.
    await postState(
      service,
      wakeupContributionBody(rattorneyWakeupCompiled, "claude-code", compSession, 1, "t-wake01", "Check wake-up task"),
    )
    const w1 = await postEvent(service, {
      program: "claude-code",
      session: compSession,
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "w-fail",
      eventKind: "tool.after",
      overrides: { tool: "bash", command: "check-wake" },
    })
    assert.ok(w1.handoff!.placedPrompts.some((p) => p.id === "deferred-wakeup"))
    await postHandoff(service, { program: "claude-code", session: compSession, eventId: "w-fail", epoch: w1.handoff!.epoch, sayStatus: "failed" })

    const w2 = await postEvent(service, {
      program: "claude-code",
      session: compSession,
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "w-ok",
      eventKind: "tool.after",
      overrides: { tool: "bash", command: "check-wake" },
    })
    assert.ok(w2.handoff!.placedPrompts.some((p) => p.id === "deferred-wakeup"), "failed wake-up handoff must preserve suppression allowance")
    await postHandoff(service, { program: "claude-code", session: compSession, eventId: "w-ok", epoch: w2.handoff!.epoch, sayStatus: "emitted" })

    const w3 = await postEvent(service, {
      program: "claude-code",
      session: compSession,
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "w-suppressed",
      eventKind: "tool.after",
      overrides: { tool: "bash", command: "check-wake" },
    })
    assert.ok(!w3.handoff!.placedPrompts.some((p) => p.id === "deferred-wakeup"), "emitted wake-up must suppress repeats")
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("t-d4924c (Check 4): old vs new clients (unconfirmed-legacy vs confirmed), outage fallback & reconnection, program-origin prompts, silent compaction, and 4-IDE hook/history parity", async () => {
  const workspace = materializeBaselineWorkspace({ enableSquirrelevant: true })
  const harness = await startBaselineServiceHarness(workspace)
  try {
    // 1. Old client (omits commitMode) vs new client (commitMode: "handoff") emissionStatus honesty.
    await harness.focusOn("claude-code", "ses-legacy", `domain:${BASELINE_IDS.domain}`)
    const legacyAns = await harness.postEvent("claude-code", "ses-legacy", ["prompt"], { prompt: "Legacy client" })
    assert.equal(legacyAns.handoff, undefined)
    const legacyMem = readSessionMemoryFile(workspace.memoryDir, "claude-code", "ses-legacy")
    const legacyRule = (legacyMem.runtime as { rules: [string, { emissionStatus?: string }][] }).rules.find(
      ([id]) => id === BASELINE_IDS.domainRule,
    )
    assert.equal(legacyRule?.[1]?.emissionStatus, "unconfirmed-legacy", "legacy clients must be tagged unconfirmed-legacy")

    await harness.focusOn("claude-code", "ses-confirmed", `domain:${BASELINE_IDS.domain}`)
    const confirmedOut = await runBaselineIdeHook(harness, "claude-code", {
      hook_event_name: "UserPromptSubmit",
      session_id: "ses-confirmed",
      prompt_id: "p-conf-1",
      prompt: "New handoff client",
      cwd: SANITIZED_HOST.cwd,
    })
    assert.match(confirmedOut.renderedText, new RegExp(BASELINE_IDS.domainRule))
    const confirmedMem = readSessionMemoryFile(workspace.memoryDir, "claude-code", "ses-confirmed")
    const confirmedRule = (confirmedMem.runtime as { rules: [string, { emissionStatus?: string }][] }).rules.find(
      ([id]) => id === BASELINE_IDS.domainRule,
    )
    assert.equal(confirmedRule?.[1]?.emissionStatus, "confirmed", "handoff-committed client must be tagged confirmed")

    // 2. Program-origin prompt suppression (SRQ-RIZ-085) + deterministic outage fallback & reconnection.
    const progSession = "ses-program-origin"
    await harness.focusOn("claude-code", progSession, `domain:${BASELINE_IDS.domain}`)
    const userPrompt = await runBaselineIdeHook(harness, "claude-code", {
      hook_event_name: "UserPromptSubmit",
      session_id: progSession,
      prompt_id: "p-user-1",
      prompt: "User work",
      cwd: SANITIZED_HOST.cwd,
    })
    assert.match(userPrompt.renderedText, new RegExp(BASELINE_IDS.domainRule))
    const programPrompt = await runBaselineIdeHook(harness, "claude-code", {
      hook_event_name: "UserPromptSubmit",
      session_id: progSession,
      prompt_id: "p-prog-1",
      prompt: "<task-notification>done</task-notification>",
      cwd: SANITIZED_HOST.cwd,
    })
    assert.equal(programPrompt.renderedText, "", "program-origin prompt after user prompt must deliver nothing")

    // Outage fallback & reconnection: unreachable service -> deterministic local fallback -> reconnect cleanly!
    const deadEnv: NodeJS.ProcessEnv = { ...harness.env, RIZZSTRUCTIONS_SERVICE_URL: "http://127.0.0.1:1" }
    const offlineTool = createRizzstructionsTool({ configDir: workspace.playbookDir, env: deadEnv, logDir: null })
    const offlineRes = await runHook({
      adapter: createClaudeCodeAdapter(),
      tools: [offlineTool],
      payload: {
        hook_event_name: "UserPromptSubmit",
        session_id: "ses-outage",
        prompt_id: "p-out-1",
        prompt: "Offline prompt",
        cwd: SANITIZED_HOST.cwd,
      },
    })
    assert.match(offlineRes.stdout, /service-unreachable/, "offline fallback surfaces unreachable report without blocking")
    await harness.focusOn("claude-code", "ses-outage", `domain:${BASELINE_IDS.domain}`)
    const reconnected = await runBaselineIdeHook(harness, "claude-code", {
      hook_event_name: "UserPromptSubmit",
      session_id: "ses-outage",
      prompt_id: "p-out-2",
      prompt: "Reconnected prompt",
      cwd: SANITIZED_HOST.cwd,
    })
    assert.match(reconnected.renderedText, new RegExp(BASELINE_IDS.domainRule), "reconnection resumes server-authoritative handoff cleanly")

    // 3. Final hook answers agree with committed delivery state across ALL FOUR IDE fixtures!
    const ccSid = "ses-4ide-claude"
    await harness.focusOn("claude-code", ccSid, `target:${BASELINE_IDS.handbook}`, `domain:${BASELINE_IDS.domain}`)
    const ccS1 = await runBaselineIdeHook(harness, "claude-code", {
      hook_event_name: "UserPromptSubmit",
      session_id: ccSid,
      prompt_id: "p1",
      prompt: "Start",
      cwd: SANITIZED_HOST.cwd,
    })
    const ccS2 = await runBaselineIdeHook(harness, "claude-code", {
      hook_event_name: "SessionStart",
      source: "compact",
      session_id: ccSid,
      cwd: SANITIZED_HOST.cwd,
    })
    const ccCmp = compareIdeStepsWithHistory(
      [
        { moment: "prompt", renderedText: ccS1.renderedText },
        { moment: "compaction", renderedText: ccS2.renderedText },
      ],
      harness.readHistory("claude-code", ccSid, true),
    )
    for (const cmp of ccCmp) {
      assert.deepEqual(cmp.missingFromIde, [])
      assert.deepEqual(cmp.missingFromHistory, [])
      assert.deepEqual(cmp.formMismatches, [])
    }

    const ocSid = "ses-4ide-opencode"
    await harness.focusOn("opencode", ocSid, `target:${BASELINE_IDS.handbook}`, `domain:${BASELINE_IDS.domain}`)
    const ocS1 = await runBaselineIdeHook(harness, "opencode", {
      kind: "prompt",
      payload: { sessionID: ocSid, messageID: "m1", prompt: { text: "Start OpenCode" } },
    })
    const ocS2 = await runBaselineIdeHook(harness, "opencode", {
      kind: "tool.after",
      payload: { sessionID: ocSid, messageID: "m1", tool: "bash", input: { command: "deployctl status" }, result: { output: "ok" } },
    })
    const ocCmp = compareIdeStepsWithHistory(
      [
        { moment: "prompt", renderedText: ocS1.renderedText },
        { moment: "post-tool", renderedText: ocS2.renderedText },
      ],
      harness.readHistory("opencode", ocSid, true),
    )
    for (const cmp of ocCmp) {
      assert.deepEqual(cmp.missingFromIde, [])
      assert.deepEqual(cmp.missingFromHistory, [])
      assert.deepEqual(cmp.formMismatches, [])
    }

    const cxSid = "ses-4ide-codex"
    await harness.focusOn("codex", cxSid, `domain:${BASELINE_IDS.domain}`)
    const cxS1 = await runBaselineIdeHook(harness, "codex", {
      hook_event_name: "UserPromptSubmit",
      session_id: cxSid,
      turn_id: "t1",
      prompt: "Start Codex",
      cwd: SANITIZED_HOST.cwd,
    })
    assert.match(cxS1.renderedText, /Release craft rules:/)
    const cxCompact = await runBaselineIdeHook(harness, "codex", {
      hook_event_name: "PostCompact",
      session_id: cxSid,
      cwd: SANITIZED_HOST.cwd,
    })
    assert.equal(cxCompact.renderedText, "", "Codex PostCompact is observe-only and emits nothing")
    const cxRecover = await runBaselineIdeHook(harness, "codex", {
      hook_event_name: "PreToolUse",
      session_id: cxSid,
      tool_name: "Bash",
      tool_input: { command: "ls" },
      cwd: SANITIZED_HOST.cwd,
    })
    assert.match(cxRecover.renderedText, /Release craft rules:/, "Codex recovers full rules on next speakable hook")
    const cxHistory = harness.readHistory("codex", cxSid, true)
    assert.ok(cxHistory.some((r) => r.moment === "prompt" && r.deliveries.some((d) => d.id === BASELINE_IDS.domainRule)))
    assert.ok(cxHistory.some((r) => r.moment === "compaction" && r.deliveries.some((d) => d.id === BASELINE_IDS.domainRule && d.reason === "compaction")))

    const agSid = "ses-4ide-antigravity"
    await harness.focusOn("antigravity", agSid, `domain:${BASELINE_IDS.domain}`)
    const agS1 = await runBaselineIdeHook(harness, "antigravity", {
      hookEventName: "PreInvocation",
      conversationId: agSid,
      invocationNum: 0,
      lastUserInput: "Start Antigravity",
    })
    assert.match(agS1.renderedText, /Release craft rules:/)
    const agToolObs = await runBaselineIdeHook(harness, "antigravity", {
      hookEventName: "PostToolUse",
      conversationId: agSid,
      toolCall: { name: "run_command", args: { CommandLine: "deployctl status" } },
      result: "ok",
    })
    assert.equal(agToolObs.renderedText, "", "an Antigravity tool hook takes no text itself")
    const agNextCall = await runBaselineIdeHook(harness, "antigravity", {
      hookEventName: "PreInvocation",
      conversationId: agSid,
      invocationNum: 1,
    })
    const agHist = harness.readHistory("antigravity", agSid, true)
    assert.match(agNextCall.renderedText, /USING BEACON DEPLOY/, "the text of the tool call comes before the next call of the model")
    assert.deepEqual(agHist.map((r) => r.moment), ["prompt", "post-tool"], "the history holds the text at its tool call")
    assert.ok(agHist[0]!.deliveries.some((d) => d.id === BASELINE_IDS.domainRule))
  } finally {
    await harness.close()
    workspace.cleanup()
  }
})
