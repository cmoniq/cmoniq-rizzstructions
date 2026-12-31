/**
 * Tests for `rizzstructions adherence` check-result reporting from cmon-logging archives (`SRQ-RIZ-090`, `t-99a65d`).
 */
import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createLogger } from "@cmoniq/cmoniq-logging"
import { evaluateAdherence, parseSinceDate } from "../src/adherence/evaluate.js"
import type { InjectionStepRecord } from "../src/service/history-protocol.js"
import { runCliInProcess } from "./in-process-cli.js"

function makeRecord(overrides: Partial<InjectionStepRecord> & { seq: number; at: number }): InjectionStepRecord {
  return {
    program: "opencode",
    session: "opencode:s1",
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

function withTempEnv(
  run: (ctx: {
    root: string
    configDir: string
    historyDir: string
    xdgConfig: string
    xdgState: string
    rizzlerLogDir: string
    env: NodeJS.ProcessEnv
  }) => Promise<void> | void,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "rizz-adherence-checks-"))
  const configDir = join(root, "playbook")
  const historyDir = join(root, "history")
  const xdgConfig = join(root, "xdg-config")
  const xdgState = join(root, "xdg-state")
  const rizzlerLogDir = join(xdgState, "cmon-logging", "rizzler")
  mkdirSync(configDir, { recursive: true })
  mkdirSync(join(historyDir, "archive"), { recursive: true })
  mkdirSync(xdgConfig, { recursive: true })
  mkdirSync(rizzlerLogDir, { recursive: true })
  const { CMONIQ_TOOLS_FILE: _t, RIZZSTRUCTIONS_CONFIG_DIR: _c, CMON_LOG_DIR: _l, ...baseEnv } = process.env
  const env: NodeJS.ProcessEnv = { ...baseEnv, XDG_CONFIG_HOME: xdgConfig, XDG_STATE_HOME: xdgState }
  return Promise.resolve(run({ root, configDir, historyDir, xdgConfig, xdgState, rizzlerLogDir, env })).finally(() => {
    rmSync(root, { recursive: true, force: true })
  })
}

function textLine(timestamp: string, level: "INFO" | "WARN" | "ERROR", fields: string): string {
  return `${timestamp} | ${level.padEnd(8)} | run-checks:logCheckResult:186 | dev | check finished | event=rizzler.adherence_check.finished ${fields} | cmon_trace=01TESTTRACE000000000000000`
}

test("WF-RIZ-09: counts per-author-session failed/passed split by pre-result delivery, dedupes retries and landings, handles error/not-applicable/no-author-session", async () => {
  await withTempEnv(async ({ configDir, historyDir, rizzlerLogDir, env }) => {
    const rizzId = "rizzplay:reqcoon:skill:req-house-style"

    // Session s-fail-then-pass: delivered at 10:00Z, failed at 10:05Z, passed retry at 10:10Z -> 1 failed (delivered), 0 passed
    writeHistory(join(historyDir, "opencode__s-fail-then-pass.jsonl"), [
      makeRecord({
        session: "opencode:s-fail-then-pass",
        seq: 1,
        at: Date.parse("2026-12-28T10:00:00.000Z"),
        deliveries: [{ id: rizzId, form: "full", reason: "activation", tokens: 20 }],
      }),
    ])

    // Session s-pass-twice: delivered at 11:00Z, passed pre-rebase at 11:05Z and post-rebase at 11:06Z -> 1 passed (delivered)
    writeHistory(join(historyDir, "opencode__s-pass-twice.jsonl"), [
      makeRecord({
        session: "opencode:s-pass-twice",
        seq: 1,
        at: Date.parse("2026-12-28T11:00:00.000Z"),
        deliveries: [{ id: rizzId, form: "brief", reason: "trigger", tokens: 12 }],
      }),
    ])

    // Session s-delivered-after: check failed at 12:00Z, rizz delivered AFTER at 12:05Z -> 1 failed (notDelivered)
    writeHistory(join(historyDir, "antigravity__s-delivered-after.jsonl"), [
      makeRecord({
        program: "antigravity",
        session: "antigravity:s-delivered-after",
        seq: 1,
        at: Date.parse("2026-12-28T12:05:00.000Z"),
        deliveries: [{ id: rizzId, form: "full", reason: "activation", tokens: 20 }],
      }),
    ])

    // Session s-never-delivered: history exists without delivering rizz -> 1 passed (notDelivered)
    writeHistory(join(historyDir, "opencode__s-never-delivered.jsonl"), [
      makeRecord({
        session: "opencode:s-never-delivered",
        seq: 1,
        at: Date.parse("2026-12-28T09:00:00.000Z"),
        deliveries: [{ id: "reminder:other", form: "full", reason: "activation", tokens: 10 }],
      }),
    ])

    // Session s-na-then-pass: not-applicable at 13:00Z, delivery at 13:05Z, passed at 13:10Z -> 1 passed (delivered)
    // (not-applicable is not a counted result, so first counted result is 13:10Z)
    writeHistory(join(historyDir, "opencode__s-na-then-pass.jsonl"), [
      makeRecord({
        session: "opencode:s-na-then-pass",
        seq: 1,
        at: Date.parse("2026-12-28T13:05:00.000Z"),
        deliveries: [{ id: rizzId, form: "full", reason: "activation", tokens: 20 }],
      }),
    ])

    const lines = [
      textLine("2026-12-28 10:05:00.000+00:00", "WARN", `check=wording rizz_id=${rizzId} where=land-gate result=failed author_session=s-fail-then-pass`),
      textLine("2026-12-28 10:10:00.000+00:00", "INFO", `check=wording rizz_id=${rizzId} where=land-gate result=passed author_session=s-fail-then-pass`),
      textLine("2026-12-28 11:05:00.000+00:00", "INFO", `check=wording rizz_id=${rizzId} where=land-gate result=passed author_session=s-pass-twice`),
      textLine("2026-12-28 11:06:00.000+00:00", "INFO", `check=wording rizz_id=${rizzId} where=land-gate result=passed author_session=s-pass-twice`),
      textLine("2026-12-28 12:00:00.000+00:00", "WARN", `check=wording rizz_id=${rizzId} where=land-gate result=failed author_session=s-delivered-after`),
      textLine("2026-12-28 12:30:00.000+00:00", "INFO", `check=wording rizz_id=${rizzId} where=land-gate result=passed author_session=s-never-delivered`),
      textLine("2026-12-28 13:00:00.000+00:00", "INFO", `check=wording rizz_id=${rizzId} where=land-gate result=not-applicable author_session=s-na-then-pass`),
      textLine("2026-12-28 13:10:00.000+00:00", "INFO", `check=wording rizz_id=${rizzId} where=land-gate result=passed author_session=s-na-then-pass`),
      // Error results never count as failed (with or without author_session)
      textLine("2026-12-28 14:00:00.000+00:00", "ERROR", `check=wording rizz_id=${rizzId} where=land-gate result=error author_session=s-error-only`),
      textLine("2026-12-28 14:05:00.000+00:00", "ERROR", `check=wording rizz_id=${rizzId} where=land-gate result=error`),
      // Results without author_session
      textLine("2026-12-28 14:10:00.000+00:00", "WARN", `check=wording rizz_id=${rizzId} where=land-gate result=failed`),
      textLine("2026-12-28 14:15:00.000+00:00", "INFO", `check=wording rizz_id=${rizzId} where=land-gate result=passed`),
      // not-applicable without author_session counts nowhere
      textLine("2026-12-28 14:20:00.000+00:00", "INFO", `check=wording rizz_id=${rizzId} where=land-gate result=not-applicable`),
      // Unknown rizz_id (not in playbook or rizzplays) is still reported
      textLine("2026-12-28 15:00:00.000+00:00", "WARN", `check=custom rizz_id=rizzplay:unknown:skill:mystery where=pre-commit result=failed author_session=s-ghost`),
    ]
    writeFileSync(join(rizzlerLogDir, "20261228_100500_000_rizzler.log"), lines.join("\n") + "\n", "utf8")
    // Mirror into _csummary.log to prove summary files are skipped and never double-count errors or noAuthorSession
    writeFileSync(join(rizzlerLogDir, "rizzler_csummary.log"), lines.join("\n") + "\n", "utf8")

    const report = await evaluateAdherence({ historyDir, configDir, env })
    assert.equal(report.checks.length, 2)

    const wording = report.checks.find((c) => c.check === "wording")
    assert.deepEqual(wording, {
      check: "wording",
      rizzId,
      where: "land-gate",
      failed: { delivered: 1, notDelivered: 1 },
      passed: { delivered: 2, notDelivered: 1 },
      errors: 2,
      noAuthorSession: 2,
    })

    const unknown = report.checks.find((c) => c.check === "custom")
    assert.deepEqual(unknown, {
      check: "custom",
      rizzId: "rizzplay:unknown:skill:mystery",
      where: "pre-commit",
      failed: { delivered: 0, notDelivered: 1 },
      passed: { delivered: 0, notDelivered: 0 },
      errors: 0,
      noAuthorSession: 0,
    })

    // CLI human and JSON outputs include the checks section
    const cliHuman = await runCliInProcess(["adherence", "--history", historyDir, "--config", configDir], { env })
    assert.equal(cliHuman.status, 0, cliHuman.stderr)
    assert.match(cliHuman.stdout, /Adherence checks:/)
    assert.match(cliHuman.stdout, /wording.*rizzplay:reqcoon:skill:req-house-style.*failed-delivered=1 failed-not-delivered=1 passed-delivered=2 passed-not-delivered=1 errors=2 no-author-session=2/)

    const cliJson = await runCliInProcess(["adherence", "--history", historyDir, "--config", configDir, "--json", "--rizz", rizzId], { env })
    assert.equal(cliJson.status, 0, cliJson.stderr)
    const parsed = JSON.parse(cliJson.stdout) as { checks: readonly { check: string }[] }
    assert.equal(parsed.checks.length, 1)
    assert.equal(parsed.checks[0]?.check, "wording")
  })
})

test("joins session keys (<ide>:<id>) and bare identifiers across timezone offsets (numeric UTC comparison, not text)", async () => {
  await withTempEnv(async ({ configDir, historyDir, rizzlerLogDir, env }) => {
    const rizzId = "rizzplay:reqcoon:skill:req-house-style"

    // s-tz-after: delivery at 22:04:50Z; log line says 23:30:00+02:00 (= 21:30:00Z, BEFORE delivery!).
    // Naive string comparison ("22:04:50" < "23:30:00") would wrongly say delivered-before!
    writeHistory(join(historyDir, "claude-code__tz-after.jsonl"), [
      makeRecord({
        program: "claude-code",
        session: "claude-code:uuid-tz-after",
        seq: 1,
        at: Date.parse("2026-12-28T22:04:50.000Z"),
        deliveries: [{ id: rizzId, form: "full", reason: "activation", tokens: 15 }],
      }),
    ])

    // s-tz-before: delivery at 22:04:50Z; log line says 17:10:00-05:00 (= 22:10:00Z, AFTER delivery!).
    // Naive string comparison ("22:04:50" > "17:10:00") would wrongly say delivered-after!
    writeHistory(join(historyDir, "opencode__tz-before.jsonl"), [
      makeRecord({
        program: "opencode",
        session: "opencode:uuid-tz-before",
        seq: 1,
        at: Date.parse("2026-12-28T22:04:50.000Z"),
        deliveries: [{ id: rizzId, form: "full", reason: "activation", tokens: 15 }],
      }),
    ])

    // Also test a bare session id in history joined to bare author_session
    writeHistory(join(historyDir, "antigravity__bare.jsonl"), [
      makeRecord({
        program: "antigravity",
        session: "uuid-bare-id",
        seq: 1,
        at: Date.parse("2026-12-28T20:00:00.000Z"),
        deliveries: [{ id: rizzId, form: "full", reason: "activation", tokens: 15 }],
      }),
    ])

    writeFileSync(
      join(rizzlerLogDir, "20261228_233000_000_rizzler.log"),
      [
        textLine("2026-12-28 23:30:00.000+02:00", "INFO", `check=wording rizz_id=${rizzId} where=land-gate result=passed author_session=uuid-tz-after`),
        textLine("2026-12-28 17:10:00.000-05:00", "INFO", `check=wording rizz_id=${rizzId} where=land-gate result=passed author_session=uuid-tz-before`),
        textLine("2026-12-28 21:05:00.000+01:00", "WARN", `check=wording rizz_id=${rizzId} where=land-gate result=failed author_session=uuid-bare-id`),
      ].join("\n") + "\n",
      "utf8",
    )

    const report = await evaluateAdherence({ historyDir, configDir, env })
    assert.deepEqual(report.checks, [
      {
        check: "wording",
        rizzId,
        where: "land-gate",
        failed: { delivered: 1, notDelivered: 0 },
        passed: { delivered: 1, notDelivered: 1 },
        errors: 0,
        noAuthorSession: 0,
      },
    ])
  })
})

test("honours --since without reading archive files outside the date range and reads live cmon-logging writer output", async () => {
  await withTempEnv(async ({ configDir, historyDir, rizzlerLogDir, env }) => {
    const rizzId = "rizzplay:reqcoon:skill:req-house-style"

    // Delivery happened before midnight on 2026-12-27; check runs after midnight on 2026-12-28
    writeHistory(join(historyDir, "opencode__midnight.jsonl"), [
      makeRecord({
        session: "opencode:s-midnight",
        seq: 1,
        at: Date.parse("2026-12-27T23:55:00.000Z"),
        deliveries: [{ id: rizzId, form: "full", reason: "activation", tokens: 15 }],
      }),
    ])

    // Archive whose mtime is older than --since 2026-12-28 carries a poison line dated 2026-12-28:
    // if evaluateAdherence opened files outside the mtime range, s-poison would show up as failed.
    const oldArchive = join(rizzlerLogDir, "20261220_100000_000_rizzler.log")
    writeFileSync(
      oldArchive,
      textLine("2026-12-28 10:00:00.000+00:00", "WARN", `check=wording rizz_id=${rizzId} where=land-gate result=failed author_session=s-poison`) + "\n",
      "utf8",
    )
    const oldTime = new Date("2026-12-20T10:00:00.000Z")
    utimesSync(oldArchive, oldTime, oldTime)

    // Write a live archive through cmon-logging's own createLogger (plus an older line inside a newer file to verify line-level --since filter)
    const logger = createLogger({
      name: "rizzler",
      logDir: rizzlerLogDir,
      console: false,
      env,
    })
    logger.clog("INFO", "adherence check wording: passed", {
      event: "rizzler.adherence_check.finished",
      check: "wording",
      rizz_id: rizzId,
      where: "land-gate",
      result: "passed",
      author_session: "s-midnight",
    })
    logger.close()

    // Also add a mixed-date JSONL archive with one line before --since and one after
    writeFileSync(
      join(rizzlerLogDir, "20261228_000500_000_extra.jsonl"),
      [
        JSON.stringify({
          ts: "2026-12-27T23:59:59.000Z",
          level: "WARN",
          program: "rizzler",
          caller: "run-checks:1",
          user: "dev",
          cmon_trace: "01OLDLINE00000000000000000",
          msg: "old line",
          event: "rizzler.adherence_check.finished",
          fields: { check: "wording", rizz_id: rizzId, where: "land-gate", result: "failed", author_session: "s-midnight" },
        }),
        JSON.stringify({
          ts: "2026-12-28T00:05:00.000Z",
          level: "INFO",
          program: "rizzler",
          caller: "run-checks:1",
          user: "dev",
          cmon_trace: "01NEWLINE00000000000000000",
          msg: "new line",
          event: "rizzler.adherence_check.finished",
          fields: { check: "wording", rizz_id: rizzId, where: "land-gate", result: "passed", author_session: "s-midnight" },
        }),
      ].join("\n") + "\n",
      "utf8",
    )

    const sinceMs = parseSinceDate("2026-12-28")
    assert.ok(sinceMs !== undefined)
    const report = await evaluateAdherence({ historyDir, configDir, sinceMs, env })
    assert.deepEqual(report.checks, [
      {
        check: "wording",
        rizzId,
        where: "land-gate",
        failed: { delivered: 0, notDelivered: 0 },
        passed: { delivered: 1, notDelivered: 0 },
        errors: 0,
        noAuthorSession: 0,
      },
    ])
  })
})
