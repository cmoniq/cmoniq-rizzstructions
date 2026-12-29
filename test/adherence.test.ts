/**
 * Deterministic instruction-adherence evaluation and CLI tests (`SRQ-RIZ-086`, `SRQ-RIZ-071`).
 */
import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { rizzplayPath, writeStoredRizzplay, type Rizzplay } from "@cmoniq/cmoniq-rizzler"
import { AdherenceDirectoryError, evaluateAdherence, parseSinceDate } from "../src/adherence/evaluate.js"
import type { InjectionStepRecord } from "../src/service/history-protocol.js"
import { runCliInProcess } from "./in-process-cli.js"

const FORMS = { full: "Full instruction.", brief: "Brief instruction.", nudge: "Nudge." }

function makeRecord(overrides: Partial<InjectionStepRecord> & { seq: number; at: number }): InjectionStepRecord {
  return {
    program: "opencode",
    session: "s1",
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

function withTempWorkspace(run: (ctx: { root: string; configDir: string; historyDir: string; xdgConfig: string; xdgState: string }) => Promise<void> | void): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "rizz-adherence-"))
  const configDir = join(root, "playbook")
  const historyDir = join(root, "history")
  const xdgConfig = join(root, "xdg-config")
  const xdgState = join(root, "xdg-state")
  mkdirSync(configDir, { recursive: true })
  mkdirSync(join(historyDir, "archive"), { recursive: true })
  mkdirSync(xdgConfig, { recursive: true })
  mkdirSync(xdgState, { recursive: true })
  return Promise.resolve(run({ root, configDir, historyDir, xdgConfig, xdgState })).finally(() => {
    rmSync(root, { recursive: true, force: true })
  })
}

function writePlaybook(configDir: string, registry: object): void {
  writeFileSync(join(configDir, "targets.json"), JSON.stringify(registry, null, 2), "utf8")
}

function writeRizzplay(xdgConfig: string, tool: string, rizzplay: Rizzplay): void {
  writeStoredRizzplay(
    rizzplayPath({ XDG_CONFIG_HOME: xdgConfig }, tool, "cli"),
    {
      tool,
      surface: "cli",
      inputHash: rizzplay.inputHash,
      compiledAt: "2026-12-27T00:00:00.000Z",
      rizzplay,
    },
  )
}

test("evaluates followUpCheck across live and archived histories, respects commandsRunBy, window boundaries, and withdrawals", async () => {
  await withTempWorkspace(async ({ configDir, historyDir, xdgConfig }) => {
    writePlaybook(configDir, {
      general: {
        reminders: [
          {
            id: "run-tests",
            title: "Run tests",
            forms: FORMS,
            followUpCheck: { commandMatches: "\\bnpm\\s+test\\b" },
          },
          {
            id: "stay-polite",
            title: "Stay polite",
            forms: FORMS,
          },
        ],
        conditionalInstructions: [
          {
            id: "edit-tests",
            label: "Edit tests",
            on: "tool.after",
            trigger: { when: { pathContains: ["src/"] }, followUpAction: "Update a test file." },
            until: "turn-end",
            followUpCheck: { tools: ["edit"], pathContains: ["test/"] },
            forms: FORMS,
          },
          {
            id: "until-only",
            label: "Until only",
            on: "tool.after",
            trigger: { when: { commandMatches: "plan" }, followUpAction: "Run audit." },
            until: { commandMatches: "\\baudit\\b" },
            forms: FORMS,
          },
          {
            id: "both-check-and-until",
            label: "Both check and until",
            on: "tool.after",
            trigger: { when: { commandMatches: "build" }, followUpAction: "Run lint." },
            until: { commandMatches: "\\bstatus\\b" },
            followUpCheck: { commandMatches: "\\blint\\b" },
            forms: FORMS,
          },
          {
            id: "never-delivered",
            label: "Never delivered",
            on: "tool.after",
            until: "step-end",
            followUpCheck: { tools: ["bash"] },
            forms: FORMS,
          },
        ],
      },
      skills: {
        "repro-bug": {
          brief: "Write a failing test first.",
          nudge: "Reproduce first.",
          followUpCheck: { pathContains: [".test."] },
        },
      },
    })

    writeRizzplay(xdgConfig, "demo", {
      schemaVersion: 1,
      tool: "demo",
      version: "1.0.0",
      sourceRizzdeck: "demo/rizzdeck.json",
      inputHash: "abc",
      readOnly: true,
      skills: [
        {
          id: "use-demo",
          title: "Use demo",
          description: "Demo skill",
          always: false,
          priority: "normal",
          triggers: [],
          followUpCheck: { commandMatches: "\\bdemo\\s+check\\b" },
          emphasis: [],
          forms: FORMS,
        },
      ],
      reminders: [],
      conditionalInstructions: [
        {
          id: "after-plan",
          title: "After plan",
          on: "tool.after",
          priority: "normal",
          until: { commandMatches: "\\bdemo\\s+run\\b" },
          forms: FORMS,
        },
      ],
    })

    // Live session: covers self-match prevention, commandsRunBy (echo ignored), re-delivery boundary, withdrawals, skills, precedence, and history-only ids.
    writeHistory(join(historyDir, "opencode__live.jsonl"), [
      makeRecord({
        seq: 1,
        at: 1000,
        work: { tool: "bash", command: "npm test" }, // same record as delivery must NOT self-match
        deliveries: [
          { id: "reminder:run-tests", form: "full", reason: "activation", tokens: 10 },
          { id: "reminder:stay-polite", form: "full", reason: "activation", tokens: 10 },
          { id: "skill:repro-bug:full", form: "full", reason: "activation", tokens: 10 },
          { id: "general:both-check-and-until", form: "full", reason: "trigger", tokens: 10 },
          { id: "deleted:legacy-rule", form: "full", reason: "trigger", tokens: 10 },
        ],
      }),
      makeRecord({
        seq: 2,
        at: 2000,
        // Raw text inside echo must NOT match commandMatches for run-tests; withdrawal notice must NOT count as delivery or close window.
        work: { tool: "bash", command: 'echo "npm test"' },
        deliveries: [{ id: "reminder:run-tests", form: "notice", reason: "withdrawal", tokens: 5 }],
        transitions: [{ id: "general:both-check-and-until", kind: "deactivated", reason: "until" }], // must NOT satisfy because explicit followUpCheck takes precedence!
      }),
      makeRecord({
        seq: 3,
        at: 3000,
        // Re-deliver reminder:run-tests -> closes seq 1 delivery as not-followed, opens new window at 3000.
        deliveries: [
          { id: "reminder:run-tests", form: "nudge", reason: "trigger", tokens: 4 },
          { id: "general:edit-tests", form: "full", reason: "trigger", tokens: 10 },
        ],
      }),
      makeRecord({
        seq: 4,
        at: 4000,
        work: { tool: "bash", command: "npm test && true" }, // satisfies seq 3 reminder:run-tests (followed, lastFollowedAt = 3000)
      }),
      makeRecord({
        seq: 5,
        at: 5000,
        work: { tool: "edit", path: "packages/app/test/foo.test.ts" }, // satisfies both general:edit-tests and skill:repro-bug
      }),
    ])

    // Archived session: covers archive scanning, work-condition `until` fallback, and rizzplay skill + instruction.
    writeHistory(join(historyDir, "archive", "claude-code__archived.jsonl"), [
      makeRecord({
        seq: 1,
        at: 6000,
        program: "claude-code",
        session: "archived",
        deliveries: [
          { id: "general:until-only", form: "full", reason: "trigger", tokens: 10 },
          { id: "rizzplay:demo:skill:use-demo", form: "full", reason: "activation", tokens: 10 },
          { id: "rizzplay:demo:instruction:after-plan", form: "brief", reason: "trigger", tokens: 8 },
        ],
      }),
      makeRecord({
        seq: 2,
        at: 7000,
        program: "claude-code",
        session: "archived",
        work: { tool: "bash", command: "demo check --strict" },
        transitions: [
          { id: "general:until-only", kind: "deactivated", reason: "until" },
          { id: "rizzplay:demo:instruction:after-plan", kind: "deactivated", reason: "turn-end" }, // NOT reason: "until"
        ],
      }),
    ])

    const report = await evaluateAdherence({
      historyDir,
      explicitHistoryDir: true,
      configDir,
      env: { XDG_CONFIG_HOME: xdgConfig },
    })

    assert.equal(report.sessionsScanned, 2)
    const byId = new Map(report.rizzes.map((entry) => [entry.id, entry]))

    assert.deepEqual(byId.get("reminder:run-tests"), {
      id: "reminder:run-tests",
      source: "playbook",
      measurable: true,
      deliveries: 2,
      followed: 1,
      notFollowed: 1,
      notNeeded: 0,
      unmeasurable: 0,
      lastDeliveredAt: 3000,
      lastFollowedAt: 3000,
    })

    assert.deepEqual(byId.get("reminder:stay-polite"), {
      id: "reminder:stay-polite",
      source: "playbook",
      measurable: false,
      deliveries: 1,
      followed: 0,
      notFollowed: 0,
      notNeeded: 0,
      unmeasurable: 1,
      lastDeliveredAt: 1000,
      lastFollowedAt: null,
    })

    assert.deepEqual(byId.get("skill:repro-bug"), {
      id: "skill:repro-bug",
      source: "playbook",
      measurable: true,
      deliveries: 1,
      followed: 1,
      notFollowed: 0,
      notNeeded: 0,
      unmeasurable: 0,
      lastDeliveredAt: 1000,
      lastFollowedAt: 1000,
    })

    assert.deepEqual(byId.get("general:edit-tests"), {
      id: "general:edit-tests",
      source: "playbook",
      measurable: true,
      deliveries: 1,
      followed: 1,
      notFollowed: 0,
      notNeeded: 0,
      unmeasurable: 0,
      lastDeliveredAt: 3000,
      lastFollowedAt: 3000,
    })

    assert.deepEqual(byId.get("general:until-only"), {
      id: "general:until-only",
      source: "playbook",
      measurable: true,
      deliveries: 1,
      followed: 1,
      notFollowed: 0,
      notNeeded: 0,
      unmeasurable: 0,
      lastDeliveredAt: 6000,
      lastFollowedAt: 6000,
    })

    assert.deepEqual(byId.get("general:both-check-and-until"), {
      id: "general:both-check-and-until",
      source: "playbook",
      measurable: true,
      deliveries: 1,
      followed: 0,
      notFollowed: 1,
      notNeeded: 0,
      unmeasurable: 0,
      lastDeliveredAt: 1000,
      lastFollowedAt: null,
    })

    assert.deepEqual(byId.get("general:never-delivered"), {
      id: "general:never-delivered",
      source: "playbook",
      measurable: true,
      deliveries: 0,
      followed: 0,
      notFollowed: 0,
      notNeeded: 0,
      unmeasurable: 0,
      lastDeliveredAt: null,
      lastFollowedAt: null,
    })

    assert.deepEqual(byId.get("rizzplay:demo:skill:use-demo"), {
      id: "rizzplay:demo:skill:use-demo",
      source: "rizzplay",
      measurable: true,
      deliveries: 1,
      followed: 1,
      notFollowed: 0,
      notNeeded: 0,
      unmeasurable: 0,
      lastDeliveredAt: 6000,
      lastFollowedAt: 6000,
    })

    assert.deepEqual(byId.get("rizzplay:demo:instruction:after-plan"), {
      id: "rizzplay:demo:instruction:after-plan",
      source: "rizzplay",
      measurable: true,
      deliveries: 1,
      followed: 0,
      notFollowed: 1,
      notNeeded: 0,
      unmeasurable: 0,
      lastDeliveredAt: 6000,
      lastFollowedAt: null,
    })

    assert.deepEqual(byId.get("deleted:legacy-rule"), {
      id: "deleted:legacy-rule",
      source: "history-only",
      measurable: false,
      deliveries: 1,
      followed: 0,
      notFollowed: 0,
      notNeeded: 0,
      unmeasurable: 1,
      lastDeliveredAt: 1000,
      lastFollowedAt: null,
    })

    assert.deepEqual(report.totals, {
      deliveries: 10,
      followed: 5,
      notFollowed: 3,
      notNeeded: 0,
      unmeasurable: 2,
    })
  })
})

test("evaluateAdherence throws AdherenceDirectoryError for missing or non-directory explicit --history path", async () => {
  await withTempWorkspace(async ({ root, configDir }) => {
    const missing = join(root, "does-not-exist")
    await assert.rejects(
      () => evaluateAdherence({ historyDir: missing, explicitHistoryDir: true, configDir }),
      (error: unknown) => error instanceof AdherenceDirectoryError && error.dir === missing,
    )

    const regularFile = join(root, "not-a-dir.txt")
    writeFileSync(regularFile, "hello", "utf8")
    await assert.rejects(
      () => evaluateAdherence({ historyDir: regularFile, explicitHistoryDir: true, configDir }),
      (error: unknown) => error instanceof AdherenceDirectoryError && error.dir === regularFile,
    )
  })
})

test("CLI adherence supports --json, --rizz, --history, missing default history, and exit-2 refusals", async () => {
  await withTempWorkspace(async ({ root, configDir, historyDir, xdgConfig, xdgState }) => {
    writePlaybook(configDir, {
      general: {
        reminders: [
          { id: "run-tests", title: "Run tests", forms: FORMS, followUpCheck: { commandMatches: "\\bnpm\\s+test\\b" } },
          { id: "other", title: "Other", forms: FORMS },
        ],
      },
    })
    writeHistory(join(historyDir, "opencode__s1.jsonl"), [
      makeRecord({ seq: 1, at: 1000, deliveries: [{ id: "reminder:run-tests", form: "full", reason: "activation", tokens: 10 }] }),
      makeRecord({ seq: 2, at: 2000, work: { tool: "bash", command: "npm test" } }),
    ])

    const env = { ...process.env, XDG_CONFIG_HOME: xdgConfig, XDG_STATE_HOME: xdgState }

    const jsonRun = await runCliInProcess(["adherence", "--history", historyDir, "--config", configDir, "--json"], { env })
    assert.equal(jsonRun.status, 0, jsonRun.stderr)
    const parsed = JSON.parse(jsonRun.stdout) as { command: string; sessionsScanned: number; rizzes: { id: string; source: string; followed: number }[]; totals: { followed: number } }
    assert.equal(parsed.command, "adherence")
    assert.equal(parsed.sessionsScanned, 1)
    assert.equal(parsed.totals.followed, 1)
    assert.equal(parsed.rizzes.filter((r) => r.source === "playbook").length, 2)
    assert.equal(parsed.rizzes.filter((r) => r.source === "builtin").length, 9)

    const filtered = await runCliInProcess(["adherence", "--history", historyDir, "--config", configDir, "--rizz", "reminder:run-tests", "--json"], { env })
    assert.equal(filtered.status, 0, filtered.stderr)
    const filteredJson = JSON.parse(filtered.stdout) as { rizzes: { id: string }[] }
    assert.deepEqual(filteredJson.rizzes.map((r) => r.id), ["reminder:run-tests"])

    const human = await runCliInProcess(["adherence", "--history", historyDir, "--config", configDir], { env })
    assert.equal(human.status, 0, human.stderr)
    assert.match(human.stdout, /reminder:run-tests/)
    assert.match(human.stdout, /followed=1/)

    // Default missing history directory returns exit 0 with loaded rizzes at zero deliveries.
    const emptyDefault = await runCliInProcess(["adherence", "--config", configDir, "--json"], { env })
    assert.equal(emptyDefault.status, 0, emptyDefault.stderr)
    const emptyJson = JSON.parse(emptyDefault.stdout) as { sessionsScanned: number; totals: { deliveries: number } }
    assert.equal(emptyJson.sessionsScanned, 0)
    assert.equal(emptyJson.totals.deliveries, 0)

    // Invalid explicit --history directory refuses with exit code 2, naming the invalid path and usage.
    const missingDir = join(root, "missing-history")
    const refused = await runCliInProcess(["adherence", "--history", missingDir, "--config", configDir], { env })
    assert.equal(refused.status, 2)
    assert.match(refused.stderr, /missing-history/)
    assert.match(refused.stderr, /rizzstructions adherence/)

    // Missing flag value refuses with exit code 2.
    const missingFlagValue = await runCliInProcess(["adherence", "--history"], { env })
    assert.equal(missingFlagValue.status, 2)
    assert.match(missingFlagValue.stderr, /rizzstructions adherence/)

    // Invalid --since date refuses with exit code 2, naming the invalid value and usage.
    const badSince = await runCliInProcess(["adherence", "--since", "2026-02-30", "--history", historyDir, "--config", configDir], { env })
    assert.equal(badSince.status, 2)
    assert.match(badSince.stderr, /2026-02-30/)
    assert.match(badSince.stderr, /YYYY-MM-DD/)
    assert.match(badSince.stderr, /rizzstructions adherence/)

    const missingSinceValue = await runCliInProcess(["adherence", "--since"], { env })
    assert.equal(missingSinceValue.status, 2)
    assert.match(missingSinceValue.stderr, /rizzstructions adherence/)
  })
})

test("parseSinceDate partitions valid calendar dates from malformed or impossible dates", () => {
  assert.equal(parseSinceDate("2026-12-26"), Date.UTC(2026, 11, 26))
  assert.equal(parseSinceDate("2024-02-29"), Date.UTC(2024, 1, 29))
  assert.equal(parseSinceDate("2026-02-29"), undefined)
  assert.equal(parseSinceDate("2026-02-30"), undefined)
  assert.equal(parseSinceDate("2026-13-01"), undefined)
  assert.equal(parseSinceDate("2026-12-00"), undefined)
  assert.equal(parseSinceDate("2026-12-26T00:00:00Z"), undefined)
  assert.equal(parseSinceDate("yesterday"), undefined)
  assert.equal(parseSinceDate(""), undefined)
})

test("--since filters records strictly at the inclusive UTC midnight boundary and counts only matching sessions", async () => {
  await withTempWorkspace(async ({ configDir, historyDir, xdgConfig, xdgState }) => {
    writePlaybook(configDir, {
      general: {
        reminders: [
          { id: "run-tests", title: "Run tests", forms: FORMS, followUpCheck: { commandMatches: "\\bnpm\\s+test\\b" } },
        ],
      },
    })
    const cutoff = Date.UTC(2026, 11, 26) // 2026-12-26T00:00:00.000Z

    // Session 1: entirely before cutoff (must not count in sessionsScanned or deliveries).
    writeHistory(join(historyDir, "opencode__old.jsonl"), [
      makeRecord({ seq: 1, at: cutoff - 5000, deliveries: [{ id: "reminder:run-tests", form: "full", reason: "activation", tokens: 10 }] }),
    ])

    // Session 2: spans the exact midnight boundary (cutoff - 1 excluded; cutoff and cutoff + 1 included).
    writeHistory(join(historyDir, "opencode__boundary.jsonl"), [
      makeRecord({ seq: 1, at: cutoff - 1, deliveries: [{ id: "reminder:run-tests", form: "full", reason: "activation", tokens: 10 }] }),
      makeRecord({ seq: 2, at: cutoff, deliveries: [{ id: "reminder:run-tests", form: "brief", reason: "trigger", tokens: 10 }] }),
      makeRecord({ seq: 3, at: cutoff + 1, work: { tool: "bash", command: "npm test" } }),
    ])

    const env = { ...process.env, XDG_CONFIG_HOME: xdgConfig, XDG_STATE_HOME: xdgState }

    const report = await evaluateAdherence({ historyDir, configDir, sinceMs: cutoff, env })
    assert.equal(report.since, "2026-12-26")
    assert.equal(report.sessionsScanned, 1)
    assert.deepEqual(report.totals, { deliveries: 1, followed: 1, notFollowed: 0, notNeeded: 0, unmeasurable: 0 })
    const runTests = report.rizzes.find((r) => r.id === "reminder:run-tests")
    assert.equal(runTests?.lastDeliveredAt, cutoff)
    assert.equal(runTests?.lastFollowedAt, cutoff)

    // CLI JSON and human outputs carry the active --since window cleanly.
    const cliJson = await runCliInProcess(["adherence", "--since", "2026-12-26", "--history", historyDir, "--config", configDir, "--json"], { env })
    assert.equal(cliJson.status, 0, cliJson.stderr)
    const parsed = JSON.parse(cliJson.stdout) as { since?: string; sessionsScanned: number; totals: { deliveries: number; followed: number } }
    assert.equal(parsed.since, "2026-12-26")
    assert.equal(parsed.sessionsScanned, 1)
    assert.equal(parsed.totals.deliveries, 1)
    assert.equal(parsed.totals.followed, 1)

    const cliHuman = await runCliInProcess(["adherence", "--since", "2026-12-26", "--history", historyDir, "--config", configDir], { env })
    assert.equal(cliHuman.status, 0, cliHuman.stderr)
    assert.match(cliHuman.stdout, /since 2026-12-26/)
  })
})

test("classifies built-in engine prompts as source builtin and evaluates request-reading and requirement-identification across MCP and CLI spellings", async () => {
  await withTempWorkspace(async ({ configDir, historyDir, xdgConfig }) => {
    writePlaybook(configDir, { general: {} })
    writeHistory(join(historyDir, "claude-code__builtins.jsonl"), [
      // request-reading followed by Antigravity/Claude MCP tool, OpenCode tool, CLI command, and missed once.
      makeRecord({ seq: 1, at: 1000, deliveries: [{ id: "request-reading", form: "full", reason: "activation", tokens: 20 }] }),
      makeRecord({ seq: 2, at: 1100, work: { tool: "mcp__rattorney__read_request" } }),
      makeRecord({ seq: 3, at: 2000, deliveries: [{ id: "request-reading", form: "brief", reason: "activation", tokens: 10 }] }),
      makeRecord({ seq: 4, at: 2100, work: { tool: "rattorney_read_request" } }),
      makeRecord({ seq: 5, at: 3000, deliveries: [{ id: "request-reading", form: "nudge", reason: "activation", tokens: 5 }] }),
      makeRecord({ seq: 6, at: 3100, work: { tool: "Bash", command: "rattorney request reading --session s1 --stdin" } }),
      makeRecord({ seq: 7, at: 4000, deliveries: [{ id: "request-reading", form: "nudge", reason: "activation", tokens: 5 }] }),
      makeRecord({ seq: 8, at: 4100, work: { tool: "Bash", command: "echo \"rattorney request reading\"" } }),

      // requirement-identification followed by MCP search, MCP show, CLI search, and missed on quoted prose.
      makeRecord({ seq: 9, at: 5000, deliveries: [{ id: "requirement-identification", form: "full", reason: "activation", tokens: 20 }] }),
      makeRecord({ seq: 10, at: 5100, work: { tool: "mcp__reqcoon__reqcoon_search" } }),
      makeRecord({ seq: 11, at: 6000, deliveries: [{ id: "requirement-identification", form: "brief", reason: "activation", tokens: 10 }] }),
      makeRecord({ seq: 12, at: 6100, work: { tool: "reqcoon_show" } }),
      makeRecord({ seq: 13, at: 7000, deliveries: [{ id: "requirement-identification", form: "nudge", reason: "activation", tokens: 5 }] }),
      makeRecord({ seq: 14, at: 7100, work: { tool: "Bash", command: "reqcoon search --project rattorney worktree" } }),
      makeRecord({ seq: 15, at: 8000, deliveries: [{ id: "requirement-identification", form: "nudge", reason: "activation", tokens: 5 }] }),
      makeRecord({ seq: 16, at: 8100, work: { tool: "Bash", command: "echo \"reqcoon show SRQ-RIZ-086\"" } }),

      // Non-measurable built-in engine prompts remain source: "builtin" and unmeasurable.
      makeRecord({
        seq: 17,
        at: 9000,
        deliveries: [
          { id: "accountability-card", form: "full", reason: "activation", tokens: 15 },
          { id: "post-edit-mirror", form: "brief", reason: "activation", tokens: 10 },
          { id: "quota-advice", form: "nudge", reason: "activation", tokens: 8 },
        ],
      }),
    ])

    const report = await evaluateAdherence({ historyDir, configDir, env: { XDG_CONFIG_HOME: xdgConfig } })
    const byId = new Map(report.rizzes.map((r) => [r.id, r]))

    assert.deepEqual(byId.get("request-reading"), {
      id: "request-reading",
      source: "builtin",
      measurable: true,
      deliveries: 4,
      followed: 3,
      notFollowed: 1,
      notNeeded: 0,
      unmeasurable: 0,
      lastDeliveredAt: 4000,
      lastFollowedAt: 3000,
    })

    assert.deepEqual(byId.get("requirement-identification"), {
      id: "requirement-identification",
      source: "builtin",
      measurable: true,
      deliveries: 4,
      followed: 3,
      notFollowed: 1,
      notNeeded: 0,
      unmeasurable: 0,
      lastDeliveredAt: 8000,
      lastFollowedAt: 7000,
    })

    for (const id of ["accountability-card", "post-edit-mirror", "quota-advice"]) {
      assert.equal(byId.get(id)?.source, "builtin")
      assert.equal(byId.get(id)?.measurable, false)
      assert.equal(byId.get(id)?.unmeasurable, 1)
    }

    for (const id of ["response-opening", "chain-propagation-instruction", "stale-mcp-server", "offline-mode"]) {
      assert.equal(byId.get(id)?.source, "builtin")
      assert.equal(byId.get(id)?.measurable, false)
      assert.equal(byId.get(id)?.deliveries, 0)
    }
  })
})

test("evaluates situationCheck into not-needed, not-followed, and followed (even when situationCheck never matched)", async () => {
  await withTempWorkspace(async ({ configDir, historyDir, xdgConfig, xdgState }) => {
    writePlaybook(configDir, {
      skills: {
        "validate-harness-config": {
          brief: "Run validate_config.py.",
          nudge: "Run validate_config.py.",
          followUpCheck: { commandMatches: "validate_config\\.py\\b" },
          situationCheck: { pathContains: ["02_configs/opencode/"] },
        },
        "no-check-skill": {
          brief: "No check.",
          nudge: "No check.",
        },
      },
    })
    writeRizzplay(xdgConfig, "demo", {
      schemaVersion: 1,
      tool: "demo",
      version: "1.0.0",
      sourceRizzdeck: "demo/rizzdeck.json",
      inputHash: "sit-hash",
      readOnly: true,
      skills: [
        {
          id: "demo-sit",
          title: "Demo situation",
          description: "Demo",
          always: false,
          priority: "normal",
          triggers: [],
          followUpCheck: { commandMatches: "\\bdemo\\s+validate\\b" },
          situationCheck: { pathContains: ["demo-config/"] },
          emphasis: [],
          forms: FORMS,
        },
      ],
      reminders: [],
      conditionalInstructions: [],
    })

    // Session 1:
    // - Delivery 1 (at 1000): unrelated file edit, then redelivered at 3000 -> NOT-NEEDED (situation never occurred).
    // - Delivery 2 (at 3000): edit inside 02_configs/opencode/, never validated, redelivered at 6000 -> NOT-FOLLOWED.
    // - Delivery 3 (at 6000): validate_config.py runs WITHOUT any 02_configs/opencode/ edit -> FOLLOWED!
    // - Delivery 4 (at 8000): unmeasurable skill -> UNMEASURABLE.
    // - Rizzplay skill (at 8000): no demo-config/ edit before EOF -> NOT-NEEDED.
    writeHistory(join(historyDir, "opencode__sit.jsonl"), [
      makeRecord({ seq: 1, at: 1000, deliveries: [{ id: "skill:validate-harness-config:full", form: "full", reason: "activation", tokens: 10 }] }),
      makeRecord({ seq: 2, at: 2000, work: { tool: "edit", path: "README.md" } }),
      makeRecord({ seq: 3, at: 3000, deliveries: [{ id: "skill:validate-harness-config:brief", form: "brief", reason: "trigger", tokens: 8 }] }),
      makeRecord({ seq: 4, at: 4000, work: { tool: "edit", path: "02_configs/opencode/simon-harness/opencode.json" } }),
      makeRecord({ seq: 5, at: 5000, work: { tool: "bash", command: "npm test" } }),
      makeRecord({ seq: 6, at: 6000, deliveries: [{ id: "skill:validate-harness-config:nudge", form: "nudge", reason: "trigger", tokens: 4 }] }),
      makeRecord({ seq: 7, at: 7000, work: { tool: "bash", command: "python3 02_configs/opencode/simon-harness/validate_config.py" } }),
      makeRecord({
        seq: 8,
        at: 8000,
        deliveries: [
          { id: "skill:no-check-skill:full", form: "full", reason: "activation", tokens: 10 },
          { id: "rizzplay:demo:skill:demo-sit", form: "full", reason: "activation", tokens: 10 },
        ],
      }),
    ])

    const { CMONIQ_TOOLS_FILE: _toolsFile, RIZZSTRUCTIONS_CONFIG_DIR: _cfgDir, ...baseEnv } = process.env
    const env = { ...baseEnv, XDG_CONFIG_HOME: xdgConfig, XDG_STATE_HOME: xdgState }
    const report = await evaluateAdherence({ historyDir, configDir, env })
    const byId = new Map(report.rizzes.map((r) => [r.id, r]))

    assert.deepEqual(byId.get("skill:validate-harness-config"), {
      id: "skill:validate-harness-config",
      source: "playbook",
      measurable: true,
      deliveries: 3,
      followed: 1,
      notFollowed: 1,
      notNeeded: 1,
      unmeasurable: 0,
      lastDeliveredAt: 6000,
      lastFollowedAt: 6000,
    })

    assert.deepEqual(byId.get("skill:no-check-skill"), {
      id: "skill:no-check-skill",
      source: "playbook",
      measurable: false,
      deliveries: 1,
      followed: 0,
      notFollowed: 0,
      notNeeded: 0,
      unmeasurable: 1,
      lastDeliveredAt: 8000,
      lastFollowedAt: null,
    })

    assert.deepEqual(byId.get("rizzplay:demo:skill:demo-sit"), {
      id: "rizzplay:demo:skill:demo-sit",
      source: "rizzplay",
      measurable: true,
      deliveries: 1,
      followed: 0,
      notFollowed: 0,
      notNeeded: 1,
      unmeasurable: 0,
      lastDeliveredAt: 8000,
      lastFollowedAt: null,
    })

    assert.deepEqual(report.totals, {
      deliveries: 5,
      followed: 1,
      notFollowed: 1,
      notNeeded: 2,
      unmeasurable: 1,
    })

    const cliHuman = await runCliInProcess(["adherence", "--history", historyDir, "--config", configDir], { env })
    assert.equal(cliHuman.status, 0, cliHuman.stderr)
    assert.match(cliHuman.stdout, /not-needed=2/)
    assert.match(cliHuman.stdout, /skill:validate-harness-config.*followed=1 not-followed=1 not-needed=1 unmeasurable=0/)

    const cliJson = await runCliInProcess(["adherence", "--history", historyDir, "--config", configDir, "--json"], { env })
    assert.equal(cliJson.status, 0, cliJson.stderr)
    const parsed = JSON.parse(cliJson.stdout) as { totals: { notNeeded: number } }
    assert.equal(parsed.totals.notNeeded, 2)
  })
})
