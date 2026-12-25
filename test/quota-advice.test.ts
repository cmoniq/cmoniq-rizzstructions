/**
 * Tests for the `quota-advice` conditional instruction and machine-wide state flow
 * from quotapus into rizzstructions (`SRQ-RIZ-079`, `SRQ-QTP-025`).
 */

import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, it } from "node:test"
import {
  QUOTA_ADVICE_RULE_ID,
  QUOTA_ADVICE_STATE_NAMESPACE,
  evaluateQuotaSwitchNudge,
  inferSubscriptionFromModel,
  renderQuotaAdviceInstruction,
  resolveActiveSubscription,
  startRizzstructionsService,
  type QuotaAdviceSnapshot,
  type ServiceEventAnswer,
  type TargetRegistry,
} from "../src/index.js"

const BASE_NOW_MS = Date.parse("2026-12-25T16:00:00.000Z")

function hoursAhead(hours: number, baseMs = BASE_NOW_MS): string {
  return new Date(baseMs + Math.round(hours * 3_600_000)).toISOString()
}

function makeAdvice(overrides: Partial<QuotaAdviceSnapshot> = {}, baseMs = BASE_NOW_MS): QuotaAdviceSnapshot {
  return {
    readAt: new Date(baseMs).toISOString(),
    recommended: [
      {
        rank: 1,
        subscription: "claude",
        label: "Claude",
        pool: "general",
        primaryUrgency: 2.5,
        reason: "57% week left (resets in 1d 16h, 1.49%/h)",
        week: { resetAt: hoursAhead(40, baseMs) },
        fiveHour: { resetAt: hoursAhead(3, baseMs) },
      },
      {
        rank: 2,
        subscription: "google",
        label: "Google",
        pool: "gemini",
        primaryUrgency: 1.5,
        reason: "95% week left (resets in 3d 1h, 0.89%/h)",
        week: { resetAt: hoursAhead(73, baseMs) },
        fiveHour: { resetAt: hoursAhead(3, baseMs) },
      },
    ],
    ...overrides,
  }
}

describe("quota-advice evaluation rules (SRQ-RIZ-079)", () => {
  it("resolves active subscription from model prefix first, then IDE program", () => {
    assert.equal(inferSubscriptionFromModel("claude-sonnet-4"), "claude")
    assert.equal(inferSubscriptionFromModel("gemini-2.5-pro"), "google")
    assert.equal(inferSubscriptionFromModel("minimax-m3.1-flash"), "minimax")
    assert.equal(inferSubscriptionFromModel("openai/gpt-5-codex"), "openai")
    assert.equal(inferSubscriptionFromModel("custom-local"), undefined)

    assert.equal(resolveActiveSubscription("claude-code", undefined), "claude")
    assert.equal(resolveActiveSubscription("codex", undefined), "openai")
    assert.equal(resolveActiveSubscription("antigravity", undefined), "google")
    assert.equal(resolveActiveSubscription("opencode", "minimax-m3.1-flash"), "minimax")
    assert.equal(resolveActiveSubscription("opencode", undefined), undefined)
  })

  it("enforces the 1.25x urgency margin, active-exhausted trigger, staleness, and dismissal rules", () => {
    const advice = makeAdvice()

    // Antigravity (google, 1.5) vs Claude (2.5 -> 1.67x >= 1.25x): fires!
    const match = evaluateQuotaSwitchNudge({ program: "antigravity", advice }, BASE_NOW_MS)
    assert.ok(match)
    assert.equal(match.targetKey, "claude/general")
    assert.equal(match.activeSubscription, "google")
    const rendered = renderQuotaAdviceInstruction(match)
    assert.match(rendered.full, /Claude \/ general/)
    assert.match(rendered.full, /quotapus advise dismiss --subscription claude/)
    assert.match(rendered.brief, /Mention once in one short line/)
    assert.match(rendered.nudge, /quotapus advise dismiss --subscription claude/)

    // Already on #1 (claude-code): silent.
    assert.equal(evaluateQuotaSwitchNudge({ program: "claude-code", advice }, BASE_NOW_MS), undefined)

    // Codex (openai) is exhausted/absent from recommended: fires even though activePool is undefined.
    const codexMatch = evaluateQuotaSwitchNudge({ program: "codex", advice }, BASE_NOW_MS)
    assert.equal(codexMatch?.targetKey, "claude/general")
    assert.equal(codexMatch?.activePool, undefined)

    // Margin boundary: 1.24x stays silent; exact 1.25x fires.
    const closeAdvice = makeAdvice({
      recommended: [
        { ...advice.recommended![0]!, primaryUrgency: 1.24 },
        { ...advice.recommended![1]!, primaryUrgency: 1.0 },
      ],
    })
    assert.equal(evaluateQuotaSwitchNudge({ program: "antigravity", advice: closeAdvice }, BASE_NOW_MS), undefined)

    const exactBoundaryAdvice = makeAdvice({
      recommended: [
        { ...advice.recommended![0]!, primaryUrgency: 1.25 },
        { ...advice.recommended![1]!, primaryUrgency: 1.0 },
      ],
    })
    assert.ok(evaluateQuotaSwitchNudge({ program: "antigravity", advice: exactBoundaryAdvice }, BASE_NOW_MS))

    // Already nudged for claude/general in this session: silent; different #1 fires.
    assert.equal(
      evaluateQuotaSwitchNudge(
        { program: "antigravity", advice, nudgedTarget: "claude/general" },
        BASE_NOW_MS,
      ),
      undefined,
    )
    assert.ok(
      evaluateQuotaSwitchNudge(
        { program: "antigravity", advice, nudgedTarget: "minimax/general" },
        BASE_NOW_MS,
      ),
    )

    // Stale readAt (> 30m old) or expired top window reset -> silent.
    assert.equal(
      evaluateQuotaSwitchNudge({ program: "antigravity", advice }, BASE_NOW_MS + 31 * 60_000),
      undefined,
    )
    const expiredResetAdvice = makeAdvice({
      recommended: [
        { ...advice.recommended![0]!, fiveHour: { resetAt: new Date(BASE_NOW_MS - 1_000).toISOString() } },
        advice.recommended![1]!,
      ],
    })
    assert.equal(
      evaluateQuotaSwitchNudge({ program: "antigravity", advice: expiredResetAdvice }, BASE_NOW_MS),
      undefined,
    )

    // Dismissals: wildcard, subscription-level, and pool-level silence nudge; expired or unrelated pool does not.
    const dismissedAll = makeAdvice({
      dismissals: [{ subscription: "*", until: hoursAhead(4) }],
    })
    assert.equal(evaluateQuotaSwitchNudge({ program: "antigravity", advice: dismissedAll }, BASE_NOW_MS), undefined)

    const dismissedSub = makeAdvice({
      dismissals: [{ subscription: "claude", until: hoursAhead(4) }],
    })
    assert.equal(evaluateQuotaSwitchNudge({ program: "antigravity", advice: dismissedSub }, BASE_NOW_MS), undefined)

    const dismissedExpired = makeAdvice({
      dismissals: [{ subscription: "claude", until: new Date(BASE_NOW_MS - 1_000).toISOString() }],
    })
    assert.ok(evaluateQuotaSwitchNudge({ program: "antigravity", advice: dismissedExpired }, BASE_NOW_MS))

    const dismissedOtherPool = makeAdvice({
      dismissals: [{ subscription: "claude", pool: "other", until: hoursAhead(4) }],
    })
    assert.ok(evaluateQuotaSwitchNudge({ program: "antigravity", advice: dismissedOtherPool }, BASE_NOW_MS))
  })
})

describe("rizzstructions service end-to-end quota-advice delivery (SRQ-RIZ-079)", () => {
  it("delivers once per session across IDEs, stays silent on #1, and respects machine-state dismissal updates", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rizz-quota-advice-"))
    const registry: TargetRegistry = { general: { reminders: [] }, targets: {} }
    writeFileSync(join(dir, "targets.json"), JSON.stringify(registry))
    const toolsPath = join(dir, "cmoniq-tools.json")
    writeFileSync(
      toolsPath,
      JSON.stringify({ version: 1, tools: { quotapus: { package: "@cmoniq/cmoniq-quotapus", enabled: true } } }),
    )

    const service = await startRizzstructionsService({
      configDir: dir,
      announce: false,
      env: {
        ...process.env,
        HOME: dir,
        XDG_STATE_HOME: join(dir, "state"),
        XDG_CONFIG_HOME: join(dir, "config"),
        CMONIQ_TOOLS_FILE: toolsPath,
      },
    })

    try {
      const nowMs = Date.now()
      const freshAdvice = makeAdvice({}, nowMs)

      // Publish machine-wide quota-advice from quotapus.
      const pubRes = await fetch(`${service.url}/state`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          program: "quotapus",
          scope: "machine",
          namespace: QUOTA_ADVICE_STATE_NAMESPACE,
          value: freshAdvice,
        }),
      })
      assert.equal(pubRes.status, 200)

      // 1. Antigravity prompt 1 -> receives quota-advice nudge.
      const agyPrompt1 = (await (
        await fetch(`${service.url}/event`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            program: "antigravity",
            session: "sess-agy-1",
            moments: ["prompt"],
            overrides: { prompt: "help me refactor this module" },
          }),
        })
      ).json()) as ServiceEventAnswer
      const agyNudge1 = agyPrompt1.deliveries.find((d) => d.id === QUOTA_ADVICE_RULE_ID)
      assert.ok(agyNudge1, "expected quota-advice nudge on antigravity first prompt")
      assert.match(agyNudge1.text, /Claude \/ general/)
      assert.match(agyNudge1.text, /quotapus advise dismiss/)

      // 2. Antigravity prompt 2 (same #1) -> silent (once per session unless #1 changes).
      const agyPrompt2 = (await (
        await fetch(`${service.url}/event`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            program: "antigravity",
            session: "sess-agy-1",
            moments: ["prompt"],
            overrides: { prompt: "now run the tests" },
          }),
        })
      ).json()) as ServiceEventAnswer
      assert.equal(
        agyPrompt2.deliveries.some((d) => d.id === QUOTA_ADVICE_RULE_ID && d.form !== "withdrawal"),
        false,
        "must not re-nudge same #1 target in same session",
      )

      // 3. Claude Code session (already on #1) -> silent.
      const claudePrompt = (await (
        await fetch(`${service.url}/event`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            program: "claude-code",
            session: "sess-claude-1",
            moments: ["prompt"],
            overrides: { prompt: "fix bug" },
          }),
        })
      ).json()) as ServiceEventAnswer
      assert.equal(claudePrompt.deliveries.some((d) => d.id === QUOTA_ADVICE_RULE_ID), false)

      // 4. OpenCode session with model=minimax-m3.1-flash -> receives nudge.
      const opencodePrompt = (await (
        await fetch(`${service.url}/event`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            program: "opencode",
            session: "sess-oc-1",
            moments: ["prompt"],
            overrides: { prompt: "write docs", model: "minimax-m3.1-flash" },
          }),
        })
      ).json()) as ServiceEventAnswer
      assert.ok(opencodePrompt.deliveries.some((d) => d.id === QUOTA_ADVICE_RULE_ID))

      // 5. Publish dismissal -> new antigravity session stays completely silent.
      const dismissedAdvice = makeAdvice(
        { dismissals: [{ subscription: "claude", until: hoursAhead(4, nowMs) }] },
        nowMs,
      )
      await fetch(`${service.url}/state`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          program: "quotapus",
          scope: "machine",
          namespace: QUOTA_ADVICE_STATE_NAMESPACE,
          value: dismissedAdvice,
        }),
      })
      const agyAfterDismiss = (await (
        await fetch(`${service.url}/event`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            program: "antigravity",
            session: "sess-agy-2",
            moments: ["prompt"],
            overrides: { prompt: "start fresh task" },
          }),
        })
      ).json()) as ServiceEventAnswer
      assert.equal(agyAfterDismiss.deliveries.some((d) => d.id === QUOTA_ADVICE_RULE_ID), false)
    } finally {
      await service.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("stays disabled when quotapus is explicitly disabled in cmoniq-tools.json", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rizz-quota-disabled-"))
    writeFileSync(join(dir, "targets.json"), JSON.stringify({ general: { reminders: [] }, targets: {} }))
    const toolsPath = join(dir, "cmoniq-tools.json")
    writeFileSync(
      toolsPath,
      JSON.stringify({ version: 1, tools: { quotapus: { package: "@cmoniq/cmoniq-quotapus", enabled: false } } }),
    )

    const service = await startRizzstructionsService({
      configDir: dir,
      announce: false,
      env: {
        ...process.env,
        HOME: dir,
        XDG_STATE_HOME: join(dir, "state"),
        XDG_CONFIG_HOME: join(dir, "config"),
        CMONIQ_TOOLS_FILE: toolsPath,
      },
    })

    try {
      await fetch(`${service.url}/state`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          program: "quotapus",
          scope: "machine",
          namespace: QUOTA_ADVICE_STATE_NAMESPACE,
          value: makeAdvice({}, Date.now()),
        }),
      })
      const ans = (await (
        await fetch(`${service.url}/event`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            program: "antigravity",
            session: "sess-disabled",
            moments: ["prompt"],
            overrides: { prompt: "hello" },
          }),
        })
      ).json()) as ServiceEventAnswer
      assert.equal(ans.deliveries.some((d) => d.id === QUOTA_ADVICE_RULE_ID), false)
    } finally {
      await service.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
