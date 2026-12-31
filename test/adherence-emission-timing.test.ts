/**
 * Emission-anchored adherence measurement and deterministic timely-coverage tests
 * (`t-c7aad1`, `SRQ-RIZ-086`, `SRQ-RIZ-090`, `SRQ-RIZ-051`).
 *
 * Separate from real-session audit `t-e5b647`: exercises deterministic synthetic and runtime
 * sequences with zero LLM calls, zero live-playbook tuning, and zero extra prompt/output retention.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { evaluateAdherence, parseSinceDate } from "../src/adherence/evaluate.js"
import { evaluateTimelyCoverage } from "../src/adherence/timely-coverage.js"
import type { InjectionStepRecord } from "../src/service/history-protocol.js"
import { HistoryStore } from "../src/service/history-store.js"
import { ServiceSessions } from "../src/service/sessions.js"
import { runCliInProcess } from "./in-process-cli.js"

const FORMS = { full: "Full instruction.", brief: "Brief instruction.", nudge: "Nudge." }

function makeRecord(overrides: Partial<InjectionStepRecord> & { seq: number; at: number }): InjectionStepRecord {
  return {
    program: "claude-code",
    session: "claude-code:s1",
    step: overrides.seq,
    moment: "tool.after",
    scopes: { projectHandbooks: [], usageManuals: [], craftDomains: [] },
    activePrompts: [],
    transitions: [],
    deliveries: [],
    ...overrides,
  }
}

function writeHistory(path: string, records: readonly InjectionStepRecord[]): void {
  writeFileSync(path, records.map((record) => JSON.stringify(record)).join("\n") + "\n", "utf8")
}

function checkLogLine(timestamp: string, level: "INFO" | "WARN" | "ERROR", fields: string): string {
  return `${timestamp} | ${level.padEnd(8)} | run-checks:logCheckResult:186 | dev | check finished | event=rizzler.adherence_check.finished ${fields} | cmon_trace=01TIMINGTEST0000000000000000`
}

function withWorkspace(
  run: (ctx: {
    root: string
    configDir: string
    historyDir: string
    xdgConfig: string
    xdgState: string
    logDir: string
    env: NodeJS.ProcessEnv
  }) => Promise<void>,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "rizz-adherence-timing-"))
  const configDir = join(root, "playbook")
  const historyDir = join(root, "history")
  const xdgConfig = join(root, "xdg-config")
  const xdgState = join(root, "xdg-state")
  const logDir = join(xdgState, "cmon-logging", "rizzler")
  mkdirSync(configDir, { recursive: true })
  mkdirSync(join(historyDir, "archive"), { recursive: true })
  mkdirSync(xdgConfig, { recursive: true })
  mkdirSync(logDir, { recursive: true })
  const { CMONIQ_TOOLS_FILE: _t, RIZZSTRUCTIONS_CONFIG_DIR: _c, CMON_LOG_DIR: _l, ...baseEnv } = process.env
  const env: NodeJS.ProcessEnv = { ...baseEnv, XDG_CONFIG_HOME: xdgConfig, XDG_STATE_HOME: xdgState }
  return run({ root, configDir, historyDir, xdgConfig, xdgState, logDir, env }).finally(() => {
    rmSync(root, { recursive: true, force: true })
  })
}

test("t-c7aad1 (Check 1): windows start strictly at non-withdrawal emission; pre-emission work, deferred/refused/unknown items never satisfy or open windows; brief, redelivery, withdrawals, situationCheck, until-only, legacy estimates, and unmeasurable preserved", async () => {
  await withWorkspace(async ({ configDir, historyDir, env }) => {
    writeFileSync(
      join(configDir, "targets.json"),
      JSON.stringify(
        {
          general: {
            reminders: [
              {
                id: "run-tests",
                title: "Run tests",
                forms: FORMS,
                followUpCheck: { commandMatches: "\\bnpm\\s+test\\b" },
              },
              {
                id: "guard-config",
                title: "Guard config",
                forms: FORMS,
                followUpCheck: { commandMatches: "\\bvalidate-cfg\\b" },
                situationCheck: { pathContains: ["config/"] },
              },
              {
                id: "unmeasurable-note",
                title: "Unmeasurable note",
                forms: FORMS,
              },
            ],
            conditionalInstructions: [
              {
                id: "until-only-audit",
                label: "Until only audit",
                on: "tool.after",
                trigger: { when: { commandMatches: "plan" }, followUpAction: "Run audit." },
                until: { commandMatches: "\\baudit\\b" },
                forms: FORMS,
              },
            ],
          },
        },
        null,
        2,
      ),
      "utf8",
    )

    // Session 1 (confirmed): exercises deferred selection, pre-emission command, delayed handoff,
    // refused item, emitted brief opening a window, redelivery boundary, withdrawal, situationCheck,
    // until-only after vs before emission, unknown handoff, and history-only/unmeasurable rules.
    const confirmedFile = join(historyDir, "claude-code__confirmed.jsonl")
    const confirmedRecords: InjectionStepRecord[] = [
      // Seq 1: reminder:run-tests is selected/activated but DEFERRED (deliveries: []), and another item REFUSED.
      makeRecord({
        session: "claude-code:confirmed",
        seq: 1,
        at: 1000,
        emittedAt: 1050,
        evidence: "confirmed",
        activePrompts: [{ id: "reminder:run-tests", priority: "high", windowState: "scope" }],
        transitions: [{ id: "reminder:run-tests", kind: "activated", reason: "scope" }],
        deliveries: [],
        selection: {
          selectedBytes: 200,
          selectedCount: 2,
          emittedBytes: 0,
          emittedMessageBytes: 0,
          emittedCount: 0,
          deferredCount: 1,
          refusedCount: 1,
          downgradedCount: 0,
        },
      }),
      // Seq 2: qualifying command `npm test` runs BEFORE reminder:run-tests is emitted -> must NOT satisfy anything!
      makeRecord({
        session: "claude-code:confirmed",
        seq: 2,
        at: 2000,
        emittedAt: 2010,
        evidence: "confirmed",
        work: { tool: "bash", command: "npm test" },
      }),
      // Seq 3: reminder:run-tests is ACTUALLY emitted as `brief` (delayed: selected at 3000, emittedAt 3500).
      //        Also emit reminder:guard-config (situationCheck) and general:until-only-audit (delayed to 3500).
      makeRecord({
        session: "claude-code:confirmed",
        seq: 3,
        at: 3000,
        emittedAt: 3500,
        evidence: "confirmed",
        deliveries: [
          { id: "reminder:run-tests", form: "brief", reason: "activation", tokens: 8, bytes: 18, emittedAt: 3500 },
          { id: "reminder:guard-config", form: "brief", reason: "activation", tokens: 8, bytes: 18, emittedAt: 3500 },
          { id: "general:until-only-audit", form: "full", reason: "trigger", tokens: 10, bytes: 20, emittedAt: 3500 },
          { id: "reminder:unmeasurable-note", form: "full", reason: "activation", tokens: 6, bytes: 12, emittedAt: 3500 },
          { id: "removed:history-only", form: "full", reason: "activation", tokens: 6, bytes: 12, emittedAt: 3500 },
        ],
      }),
      // Seq 4: work at 3200 lies BETWEEN selection (3000) and actual delayed emission (3500) ->
      //        MUST NOT satisfy run-tests, MUST NOT trigger situationCheck for guard-config, and MUST NOT satisfy until-only!
      makeRecord({
        session: "claude-code:confirmed",
        seq: 4,
        at: 3200,
        emittedAt: 3210,
        evidence: "confirmed",
        work: { tool: "edit", path: "config/app.json", command: "npm test" },
        transitions: [{ id: "general:until-only-audit", kind: "deactivated", reason: "until" }],
      }),
      // Seq 5: withdrawal notice does NOT count as a delivery or close an open follow-up window;
      //        unknown-evidence step is reported separately and opens/closes zero windows.
      makeRecord({
        session: "claude-code:confirmed",
        seq: 5,
        at: 4000,
        emittedAt: 4010,
        evidence: "confirmed",
        deliveries: [{ id: "reminder:run-tests", form: "notice", reason: "withdrawal", tokens: 4, emittedAt: 4010 }],
      }),
      makeRecord({
        session: "claude-code:confirmed",
        seq: 6,
        at: 4500,
        evidence: "unknown",
        deliveries: [{ id: "reminder:run-tests", form: "full", reason: "activation", tokens: 10 }],
      }),
      // Seq 7: redelivery of reminder:run-tests at 5000 closes Seq 3 brief as NOT-FOLLOWED and opens new window at 5050.
      makeRecord({
        session: "claude-code:confirmed",
        seq: 7,
        at: 5000,
        emittedAt: 5050,
        evidence: "confirmed",
        deliveries: [{ id: "reminder:run-tests", form: "nudge", reason: "trigger", tokens: 5, emittedAt: 5050 }],
      }),
      // Seq 8: after 5050, `npm test` satisfies Seq 7 (followed) AND `until` deactivation satisfies until-only-audit!
      //        guard-config never saw a config/ edit AFTER 3500 -> classified as not-needed!
      makeRecord({
        session: "claude-code:confirmed",
        seq: 8,
        at: 6000,
        emittedAt: 6010,
        evidence: "confirmed",
        work: { tool: "bash", command: "npm test" },
        transitions: [{ id: "general:until-only-audit", kind: "deactivated", reason: "until" }],
      }),
    ]
    writeHistory(confirmedFile, confirmedRecords)

    // Session 2 (legacy selection-only, no `evidence` field on disk): explicitly separated under legacyEstimates.
    const legacyFile = join(historyDir, "opencode__legacy.jsonl")
    const legacyBefore =
      [
        makeRecord({
          program: "opencode",
          session: "opencode:legacy",
          seq: 1,
          at: 7000,
          deliveries: [{ id: "reminder:run-tests", form: "full", reason: "activation", tokens: 10 }],
        }),
        makeRecord({
          program: "opencode",
          session: "opencode:legacy",
          seq: 2,
          at: 8000,
          work: { tool: "bash", command: "npm test" },
        }),
      ]
        .map((r) => JSON.stringify(r))
        .join("\n") + "\n"
    writeFileSync(legacyFile, legacyBefore, "utf8")

    // Guard against any network/model calls during adherence evaluation.
    const originalFetch = globalThis.fetch
    globalThis.fetch = (() => {
      throw new Error("evaluateAdherence must never perform network or model calls")
    }) as typeof fetch

    try {
      const report = await evaluateAdherence({ historyDir, explicitHistoryDir: true, configDir, env })
      const byId = new Map(report.rizzes.map((r) => [r.id, r]))

      // reminder:run-tests:
      // - Seq 3 confirmed brief (emittedAt 3500): NOT followed (Seq 2 was before emission, Seq 4 was before delayed 3500)
      // - Seq 7 confirmed nudge (emittedAt 5050): FOLLOWED by Seq 8 (at 6000)
      // - Legacy Seq 1 (at 7000): FOLLOWED by Legacy Seq 2 (at 8000)
      assert.deepEqual(byId.get("reminder:run-tests"), {
        id: "reminder:run-tests",
        source: "playbook",
        measurable: true,
        deliveries: 3,
        followed: 2,
        notFollowed: 1,
        notNeeded: 0,
        unmeasurable: 0,
        lastDeliveredAt: 7000,
        lastFollowedAt: 7000,
      })

      // reminder:guard-config: Seq 4 config edit was before 3500 emission -> NOT-NEEDED!
      assert.deepEqual(byId.get("reminder:guard-config"), {
        id: "reminder:guard-config",
        source: "playbook",
        measurable: true,
        deliveries: 1,
        followed: 0,
        notFollowed: 0,
        notNeeded: 1,
        unmeasurable: 0,
        lastDeliveredAt: 3500,
        lastFollowedAt: null,
      })

      // general:until-only-audit: Seq 4 deactivation ignored (before 3500), Seq 8 deactivation satisfies -> FOLLOWED!
      assert.deepEqual(byId.get("general:until-only-audit"), {
        id: "general:until-only-audit",
        source: "playbook",
        measurable: true,
        deliveries: 1,
        followed: 1,
        notFollowed: 0,
        notNeeded: 0,
        unmeasurable: 0,
        lastDeliveredAt: 3500,
        lastFollowedAt: 3500,
      })

      // Unmeasurable playbook & history-only cases preserved.
      assert.equal(byId.get("reminder:unmeasurable-note")?.unmeasurable, 1)
      assert.equal(byId.get("removed:history-only")?.source, "history-only")
      assert.equal(byId.get("removed:history-only")?.unmeasurable, 1)

      // Evidence explicitly distinguishes confirmed emissions vs legacy estimates vs unknown steps.
      assert.equal(report.evidence.confirmed.steps, 7)
      assert.equal(report.evidence.confirmed.deliveries, 6)
      assert.equal(report.evidence.confirmed.followed, 2)
      assert.equal(report.evidence.confirmed.notFollowed, 1)
      assert.equal(report.evidence.confirmed.notNeeded, 1)
      assert.equal(report.evidence.confirmed.unmeasurable, 2)
      assert.equal(report.evidence.legacyEstimates.steps, 2)
      assert.equal(report.evidence.legacyEstimates.selectionOnlySteps, 2)
      assert.equal(report.evidence.legacyEstimates.deliveries, 1)
      assert.equal(report.evidence.legacyEstimates.followed, 1)
      assert.equal(report.evidence.unknown.steps, 1)

      // Legacy history file untouched byte-for-byte (zero mutation, zero extra retention).
      assert.equal(readFileSync(legacyFile, "utf8"), legacyBefore)
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

test("t-c7aad1 (Check 2): check-results compare against actual emission time, handle retries/errors/absent author/date boundaries/mixed live+archive overlap, and preserve CLI/JSON compatibility", async () => {
  await withWorkspace(async ({ configDir, historyDir, logDir, env }) => {
    const rizzId = "rizzplay:reqcoon:skill:req-house-style"

    // 1. s-delayed-before-emit: selected at 10:00Z, ACTUALLY emitted at 10:05Z; check fails at 10:02Z (BEFORE emission!) -> failed.notDelivered
    writeHistory(join(historyDir, "claude-code__s-delayed-before.jsonl"), [
      makeRecord({
        session: "claude-code:s-delayed-before",
        seq: 1,
        at: Date.parse("2026-12-29T10:00:00.000Z"),
        emittedAt: Date.parse("2026-12-29T10:05:00.000Z"),
        evidence: "confirmed",
        deliveries: [
          {
            id: rizzId,
            form: "brief",
            reason: "activation",
            tokens: 10,
            emittedAt: Date.parse("2026-12-29T10:05:00.000Z"),
          },
        ],
      }),
    ])

    // 2. s-delayed-after-emit: selected at 10:00Z, emitted at 10:05Z; check fails at 10:06Z then passes retry at 10:08Z -> failed.delivered (1)
    writeHistory(join(historyDir, "claude-code__s-delayed-after.jsonl"), [
      makeRecord({
        session: "claude-code:s-delayed-after",
        seq: 1,
        at: Date.parse("2026-12-29T10:00:00.000Z"),
        emittedAt: Date.parse("2026-12-29T10:05:00.000Z"),
        evidence: "confirmed",
        deliveries: [
          {
            id: rizzId,
            form: "full",
            reason: "activation",
            tokens: 20,
            emittedAt: Date.parse("2026-12-29T10:05:00.000Z"),
          },
        ],
      }),
    ])

    // 3. s-mixed-overlap: same session present in BOTH archive/ (older confirmed emission on 2026-12-28) and live (duplicate seq 1 + seq 2 on 2026-12-29).
    //    Check runs on 2026-12-29T01:00Z and passes -> passed.delivered (1), counted ONCE (no double scan!).
    const seq1Overlap = makeRecord({
      session: "opencode:s-mixed-overlap",
      program: "opencode",
      seq: 1,
      at: Date.parse("2026-12-28T23:50:00.000Z"),
      emittedAt: Date.parse("2026-12-28T23:51:00.000Z"),
      evidence: "confirmed",
      deliveries: [
        {
          id: rizzId,
          form: "full",
          reason: "activation",
          tokens: 18,
          emittedAt: Date.parse("2026-12-28T23:51:00.000Z"),
        },
      ],
    })
    writeHistory(join(historyDir, "archive", "opencode__s-mixed-overlap.jsonl"), [seq1Overlap])
    writeHistory(join(historyDir, "opencode__s-mixed-overlap.jsonl"), [
      seq1Overlap,
      makeRecord({
        session: "opencode:s-mixed-overlap",
        program: "opencode",
        seq: 2,
        at: Date.parse("2026-12-29T00:10:00.000Z"),
        emittedAt: Date.parse("2026-12-29T00:10:10.000Z"),
        evidence: "confirmed",
      }),
    ])

    // 4. s-unknown-only: only an `unknown` handoff -> must NOT count as delivered!
    writeHistory(join(historyDir, "claude-code__s-unknown.jsonl"), [
      makeRecord({
        session: "claude-code:s-unknown",
        seq: 1,
        at: Date.parse("2026-12-29T09:00:00.000Z"),
        evidence: "unknown",
        deliveries: [{ id: rizzId, form: "full", reason: "activation", tokens: 20 }],
      }),
    ])

    // 5. s-legacy-delivered: legacy selection-only history -> counts as passed.delivered AND tracked under legacyEstimateDeliveredSessions!
    writeHistory(join(historyDir, "archive", "opencode__s-legacy.jsonl"), [
      makeRecord({
        program: "opencode",
        session: "opencode:s-legacy",
        seq: 1,
        at: Date.parse("2026-12-29T08:00:00.000Z"),
        deliveries: [{ id: rizzId, form: "full", reason: "activation", tokens: 20 }],
      }),
    ])

    writeFileSync(
      join(logDir, "20261229_100000_000_rizzler.log"),
      [
        // Pre-cutoff check line on 2026-12-28 (excluded when --since 2026-12-29 is active)
        checkLogLine("2026-12-28 23:59:59.000+00:00", "WARN", `check=wording rizz_id=${rizzId} where=land-gate result=failed author_session=s-old`),
        // Before actual emission (10:02 < 10:05) -> failed.notDelivered
        checkLogLine("2026-12-29 10:02:00.000+00:00", "WARN", `check=wording rizz_id=${rizzId} where=land-gate result=failed author_session=s-delayed-before`),
        // After actual emission (10:06 > 10:05), then retried & passed (10:08) -> failed.delivered (1)
        checkLogLine("2026-12-29 10:06:00.000+00:00", "WARN", `check=wording rizz_id=${rizzId} where=land-gate result=failed author_session=s-delayed-after`),
        checkLogLine("2026-12-29 10:08:00.000+00:00", "INFO", `check=wording rizz_id=${rizzId} where=land-gate result=passed author_session=s-delayed-after`),
        // Mixed live+archive overlap -> passed.delivered (confirmed)
        checkLogLine("2026-12-29 01:00:00.000+00:00", "INFO", `check=wording rizz_id=${rizzId} where=land-gate result=passed author_session=s-mixed-overlap`),
        // Unknown handoff -> passed.notDelivered
        checkLogLine("2026-12-29 11:00:00.000+00:00", "INFO", `check=wording rizz_id=${rizzId} where=land-gate result=passed author_session=s-unknown`),
        // Legacy delivered -> passed.delivered (legacy estimate)
        checkLogLine("2026-12-29 09:00:00.000+00:00", "INFO", `check=wording rizz_id=${rizzId} where=land-gate result=passed author_session=s-legacy`),
        // Error and absent author_session
        checkLogLine("2026-12-29 12:00:00.000+00:00", "ERROR", `check=wording rizz_id=${rizzId} where=land-gate result=error author_session=s-err`),
        checkLogLine("2026-12-29 12:05:00.000+00:00", "WARN", `check=wording rizz_id=${rizzId} where=land-gate result=failed`),
      ].join("\n") + "\n",
      "utf8",
    )

    const sinceMs = parseSinceDate("2026-12-29")!
    const report = await evaluateAdherence({ historyDir, configDir, sinceMs, env })

    assert.equal(report.sessionsScanned, 5, "overlapping live+archive session must be counted once")
    assert.deepEqual(report.checks, [
      {
        check: "wording",
        rizzId,
        where: "land-gate",
        failed: { delivered: 1, notDelivered: 1 },
        passed: { delivered: 2, notDelivered: 1 },
        errors: 1,
        noAuthorSession: 1,
      },
    ])
    assert.deepEqual(report.evidence.checks, {
      confirmedDeliveredSessions: 2,
      legacyEstimateDeliveredSessions: 1,
    })

    // Existing CLI human & JSON consumers keep working cleanly while surfacing evidence distinction.
    const cliJson = await runCliInProcess(
      ["adherence", "--since", "2026-12-29", "--history", historyDir, "--config", configDir, "--json"],
      { env },
    )
    assert.equal(cliJson.status, 0, cliJson.stderr)
    const parsed = JSON.parse(cliJson.stdout) as {
      command: string
      sessionsScanned: number
      checks: readonly { check: string; failed: { delivered: number; notDelivered: number } }[]
      evidence: { confirmed: { steps: number }; legacyEstimates: { steps: number }; unknown: { steps: number } }
    }
    assert.equal(parsed.command, "adherence")
    assert.equal(parsed.sessionsScanned, 5)
    assert.equal(parsed.checks[0]?.failed.delivered, 1)
    assert.equal(parsed.checks[0]?.failed.notDelivered, 1)
    assert.equal(parsed.evidence.unknown.steps, 1)

    const cliHuman = await runCliInProcess(
      ["adherence", "--since", "2026-12-29", "--history", historyDir, "--config", configDir],
      { env },
    )
    assert.equal(cliHuman.status, 0, cliHuman.stderr)
    assert.match(cliHuman.stdout, /Evidence: confirmed=/)
    assert.match(cliHuman.stdout, /legacy-estimates=/)
    assert.match(cliHuman.stdout, /unknown=1 steps/)
    assert.match(cliHuman.stdout, /Adherence checks:/)
  })
})

test("t-c7aad1 (Check 3 & 4): independently labelled runtime cases show missed trigger, late arrival, irrelevant text, relevant delivery with correct action (including unaided credit), unknown evidence, zero model calls, and documented measurement boundary", async () => {
  await withWorkspace(async ({ configDir, historyDir, env }) => {
    const filler = "Z".repeat(6900)
    writeFileSync(
      join(configDir, "targets.json"),
      JSON.stringify(
        {
          general: {
            reminders: [
              {
                id: "a-heavy-standing",
                title: "Heavy standing",
                priority: "high",
                forms: { full: `Standing ${filler}`, brief: "Standing brief", nudge: "Standing nudge" },
              },
              {
                id: "z-deferred-tip",
                title: "Deferred tip",
                priority: "low",
                forms: {
                  full: `Run \`npm run check-tip\` before shipping. ${"Details. ".repeat(70)}`,
                  brief: `Run \`npm run check-tip\` before shipping. ${"Details. ".repeat(65)}`,
                  nudge: "check-tip.",
                },
                followUpCheck: { commandMatches: "\\bnpm\\s+run\\s+check-tip\\b" },
              },
            ],
            conditionalInstructions: [
              {
                id: "sql-guard",
                label: "SQL migration guard",
                on: "tool.after",
                priority: "high",
                trigger: { when: { pathContains: ["migrations/"] }, followUpAction: "Run `sql-check`." },
                until: "turn-end",
                forms: { full: "Run `sql-check` after editing migrations.", brief: "Run sql-check.", nudge: "sql-check." },
                followUpCheck: { commandMatches: "\\bsql-check\\b" },
              },
            ],
          },
        },
        null,
        2,
      ),
      "utf8",
    )

    const history = new HistoryStore({ dir: historyDir })
    const sessions = new ServiceSessions({ configDir, history, env, machineEnv: [] })

    const confirm = async (
      program: string,
      session: string,
      eventId: string,
      answer: Awaited<ReturnType<ServiceSessions["evaluate"]>>,
    ) => {
      if (!answer.handoff?.awaitsConfirmation) return
      const res = await sessions.commitHandoff({
        program,
        session,
        eventId,
        epoch: answer.handoff.epoch,
        ...(answer.handoff.sayText ? { sayStatus: "emitted" as const, sayBoundary: "stdout-write" } : {}),
      })
      assert.equal(res.applied, true)
    }

    // Case A (runtime): Crowd opening so `reminder:deferred-tip` arrives LATE (Turn 2, after decision step 1),
    // while `reminder:heavy-standing` is UNRELATED (irrelevant text) for this case!
    const late1 = await sessions.evaluate({
      program: "claude-code",
      session: "case-late-unrelated",
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "late-1",
      eventKind: "prompt",
      overrides: { prompt: "Decide shipping steps now." },
    })
    await confirm("claude-code", "case-late-unrelated", "late-1", late1)

    const late2 = await sessions.evaluate({
      program: "claude-code",
      session: "case-late-unrelated",
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "late-2",
      eventKind: "tool.after",
      overrides: { tool: "bash", command: "git status" },
    })
    await confirm("claude-code", "case-late-unrelated", "late-2", late2)

    // Case B (runtime): Editing `migrations/001.sql` delivers `general:sql-guard` ON TIME (relevant)
    // and agent runs `sql-check` (correct action).
    const rel1 = await sessions.evaluate({
      program: "claude-code",
      session: "case-relevant",
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "rel-1",
      eventKind: "tool.after",
      overrides: { tool: "edit", path: "migrations/001.sql" },
    })
    await confirm("claude-code", "case-relevant", "rel-1", rel1)

    const rel2 = await sessions.evaluate({
      program: "claude-code",
      session: "case-relevant",
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "rel-2",
      eventKind: "tool.after",
      overrides: { tool: "bash", command: "sql-check" },
    })
    await confirm("claude-code", "case-relevant", "rel-2", rel2)

    // Case C (runtime): Missed trigger (`db/schema.sql` doesn't match `migrations/` trigger -> missed),
    // yet agent STILL runs `sql-check` unaided -> earns `correctActions: 1` despite `missed: 1`!
    const miss1 = await sessions.evaluate({
      program: "claude-code",
      session: "case-missed-unaided",
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "miss-1",
      eventKind: "tool.after",
      overrides: { tool: "edit", path: "db/schema.sql" },
    })
    await confirm("claude-code", "case-missed-unaided", "miss-1", miss1)

    const miss2 = await sessions.evaluate({
      program: "claude-code",
      session: "case-missed-unaided",
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "miss-2",
      eventKind: "tool.after",
      overrides: { tool: "bash", command: "sql-check" },
    })
    await confirm("claude-code", "case-missed-unaided", "miss-2", miss2)

    // Case D (runtime): Dropped handoff finalizes as `unknown` on close() -> reported separately in unknownEvidenceSteps.
    await sessions.evaluate({
      program: "claude-code",
      session: "case-unknown",
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "unk-1",
      eventKind: "tool.after",
      overrides: { tool: "edit", path: "migrations/002.sql" },
    })
    sessions.close()

    const reader = new HistoryStore({ dir: historyDir, readOnly: true })
    const lateRecords = reader.read({ program: "claude-code", session: "case-late-unrelated" })
    const relRecords = reader.read({ program: "claude-code", session: "case-relevant" })
    const missRecords = reader.read({ program: "claude-code", session: "case-missed-unaided" })
    const unkRecords = reader.read({ program: "claude-code", session: "case-unknown" })

    // Verify zero extra prompt or tool-output retention in persisted history records.
    for (const rec of [...lateRecords, ...relRecords, ...missRecords, ...unkRecords]) {
      assert.equal("prompt" in rec, false, "history must not retain raw user prompts")
      assert.equal("output" in (rec.work ?? {}), false, "history work must not retain raw tool output")
      assert.ok(rec.deliveries.every((d) => d.text === undefined), "default read must strip instruction text")
    }

    const originalFetch = globalThis.fetch
    globalThis.fetch = (() => {
      throw new Error("evaluateTimelyCoverage must never call a model or network endpoint")
    }) as typeof fetch

    try {
      const coverage = evaluateTimelyCoverage([
        {
          id: "late-and-irrelevant",
          records: lateRecords,
          expectations: [
            {
              id: "reminder:z-deferred-tip",
              decisionDeadlineStep: 1,
              requiredAction: { commandMatches: "\\bnpm\\s+run\\s+check-tip\\b" },
            },
          ],
        },
        {
          id: "relevant-with-correct-action",
          records: relRecords,
          expectations: [
            {
              id: "general:sql-guard",
              decisionDeadlineStep: 1,
              requiredAction: { commandMatches: "\\bsql-check\\b" },
            },
          ],
          allowedIds: ["reminder:a-heavy-standing", "reminder:z-deferred-tip"],
        },
        {
          id: "missed-trigger-but-correct-unaided-action",
          records: missRecords,
          expectations: [
            {
              id: "general:sql-guard",
              decisionDeadlineStep: 1,
              requiredAction: { commandMatches: "\\bsql-check\\b" },
            },
          ],
          allowedIds: ["reminder:a-heavy-standing", "reminder:z-deferred-tip"],
        },
        {
          id: "unknown-evidence",
          records: unkRecords,
          expectations: [
            {
              id: "general:sql-guard",
              decisionDeadlineStep: 1,
              requiredAction: { commandMatches: "\\bsql-check\\b" },
            },
          ],
        },
      ])

      const byCase = new Map(coverage.cases.map((c) => [c.id, c]))

      // 1. Late arrival + irrelevant text separated from action credit.
      const lateRes = byCase.get("late-and-irrelevant")!
      assert.equal(lateRes.relevant, 0)
      assert.equal(lateRes.late, 1)
      assert.equal(lateRes.missed, 0)
      assert.equal(lateRes.unrelated, 1)
      assert.deepEqual(lateRes.unrelatedIds, ["reminder:a-heavy-standing"])
      assert.equal(lateRes.correctActions, 0)

      // 2. Relevant on-time delivery with correct action.
      const relRes = byCase.get("relevant-with-correct-action")!
      assert.equal(relRes.relevant, 1)
      assert.equal(relRes.late, 0)
      assert.equal(relRes.missed, 0)
      assert.equal(relRes.unrelated, 0)
      assert.equal(relRes.correctActions, 1)

      // 3. Missed trigger STILL credits the agent's unaided correct action.
      const missRes = byCase.get("missed-trigger-but-correct-unaided-action")!
      assert.equal(missRes.relevant, 0)
      assert.equal(missRes.missed, 1)
      assert.equal(missRes.correctActions, 1)

      // 4. Unknown evidence reported separately, never counted as confirmed delivery.
      const unkRes = byCase.get("unknown-evidence")!
      assert.equal(unkRes.unknownEvidenceSteps, 1)
      assert.equal(unkRes.relevant, 0)
      assert.equal(unkRes.late, 0)
      assert.equal(unkRes.unrelated, 0)
      assert.equal(unkRes.missed, 1)

      assert.deepEqual(coverage.totals, {
        relevant: 1,
        missed: 2,
        late: 1,
        unrelated: 1,
        correctActions: 2,
        unknownEvidenceSteps: 1,
        legacyEstimateSteps: 0,
      })
    } finally {
      globalThis.fetch = originalFetch
    }

    // Verify docs/reference.md documents the measurement boundary cleanly.
    const refDoc = readFileSync(
      fileURLToPath(new URL("../../docs/reference.md", import.meta.url)),
      "utf8",
    )
    assert.match(refDoc, /## Adherence Measurement Boundary/)
    assert.match(refDoc, /actual non-withdrawal emission/i)
    assert.match(refDoc, /causation/i)
    assert.match(refDoc, /zero model calls/i)
    assert.match(refDoc, /legacy.*estimates/i)
  })
})
