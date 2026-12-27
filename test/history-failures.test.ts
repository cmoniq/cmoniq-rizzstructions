/**
 * Prompt failures recorded in the history of the service and surfaced by `rizzstructions trace`
 * (SRQ-RIZ-037, SRQ-RIZ-071).
 *
 * A prompt whose `when` or `render` throws, or a prompt refused by rizzstructions, is written
 * once per (prompt, reason) per session into the history file, and `rizzstructions trace` turns
 * each recorded failure into an entry with `action: "error"`, `ruleId`, and `reason`. Steps
 * without a new failure write the exact same record shape as before.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Rizzplay } from "@cmoniq/cmoniq-rizzler"
import {
  HistoryStore,
  RizzstructionsEngine,
  startRizzstructionsService,
  type InjectionStepRecord,
  type RizzstructionsService,
  type ServiceEventRequest,
  type TargetRegistry,
} from "../src/index.js"
import { rizzplayPath, writeStoredRizzplay } from "../src/rizzplays/store.js"
import { readHistoryTrace } from "../src/service/history-trace.js"
import { writeHistory } from "../src/service/history-writer.js"
import { registryDeliveries } from "../src/service/registry-deliveries.js"
import { runCliInProcess, type CliRunResult } from "./in-process-cli.js"
import { machine, writeRegistry } from "./rizzplays-test-machine.js"

const FORMS = { full: "Read the failure.", brief: "Read it.", nudge: "Read." }

interface TraceJsonOutput {
  readonly command: string
  readonly entries: readonly {
    readonly at: number
    readonly sessionID: string
    readonly program: string
    readonly ruleId: string
    readonly event: string
    readonly action: string
    readonly form?: string
    readonly reason?: string
    readonly governedBy?: string
  }[]
}

function runTrace(args: readonly string[], env?: NodeJS.ProcessEnv): Promise<CliRunResult> {
  return runCliInProcess(["trace", ...args], env ? { env } : {})
}

function readRecords(historyDir: string, program: string, session: string): InjectionStepRecord[] {
  const file = join(historyDir, `${program}__${session}.jsonl`)
  return readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as InjectionStepRecord)
}

async function postEvent(service: RizzstructionsService, request: ServiceEventRequest): Promise<void> {
  const res = await fetch(`${service.url}/event`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  })
  assert.equal(res.status, 200)
}

test("SRQ-RIZ-037 + SRQ-RIZ-071: throwing when and render write failures once per (prompt, reason) per session and surface in trace --json", async () => {
  const historyDir = mkdtempSync(join(tmpdir(), "rizz-history-failures-"))
  try {
    const history = new HistoryStore({ dir: historyDir })
    const engine = new RizzstructionsEngine()
    let whenReason = "when exploded"

    engine.register({
      id: "broken-when",
      owner: "test",
      label: "Broken when",
      on: "tool.after",
      forms: FORMS,
      when: () => {
        throw new Error(whenReason)
      },
    })
    engine.register({
      id: "broken-render",
      owner: "test",
      label: "Broken render",
      on: "tool.after",
      render: () => {
        throw new Error("render exploded")
      },
    })
    engine.register({
      id: "healthy",
      owner: "test",
      label: "Healthy rule",
      on: "tool.after",
      forms: FORMS,
    })

    const recordedBySession = new Map<string, Set<string>>()
    const step = async (session: string, at: number) => {
      const key = `opencode/${session}`
      const request: ServiceEventRequest = {
        program: "opencode",
        session,
        moments: ["post-tool"],
        overrides: { tool: "bash", command: "npm test", output: "ok" },
      }
      const due = await registryDeliveries(engine, key, request, { tool: "bash", command: "npm test", output: "ok" })
      const recordedFailures = recordedBySession.get(key) ?? new Set<string>()
      recordedBySession.set(key, recordedFailures)
      writeHistory({
        engine,
        key,
        request,
        scopes: { handbooks: [], useTargets: [], domains: [] },
        groups: due.groups,
        skillDeliveries: [],
        recordedFailures,
        history,
        now: () => at,
      })
    }

    // Step 1: both throwing rules are recorded once alongside the healthy delivery.
    await step("s1", 1000)
    // Step 2: identical failures on the same session are not repeated; record has no failures field.
    await step("s1", 2000)
    // Step 3: a different failure reason for the same prompt IS recorded.
    whenReason = "when exploded differently"
    await step("s1", 3000)
    // Step 4: a different session records its own first occurrence of each failure.
    await step("s2", 4000)

    const s1Records = readRecords(historyDir, "opencode", "s1")
    assert.equal(s1Records.length, 3)
    assert.deepEqual(s1Records[0]!.failures, [
      { id: "broken-when", reason: "when exploded" },
      { id: "broken-render", reason: "render exploded" },
    ])
    assert.equal(Object.hasOwn(s1Records[1]!, "failures"), false, "duplicate failures leave no failures field on the step record")
    assert.deepEqual(s1Records[2]!.failures, [{ id: "broken-when", reason: "when exploded differently" }])

    const s2Records = readRecords(historyDir, "opencode", "s2")
    assert.equal(s2Records.length, 1)
    assert.deepEqual(s2Records[0]!.failures, [
      { id: "broken-when", reason: "when exploded differently" },
      { id: "broken-render", reason: "render exploded" },
    ])

    const traced = readHistoryTrace(historyDir, { session: "s1", tail: 20 })
    const traceErrors = (traced ?? []).filter((entry) => entry.action === "error")
    assert.deepEqual(
      traceErrors.map(({ at, ruleId, event, action, reason }) => ({ at, ruleId, event, action, reason })),
      [
        { at: 1000, ruleId: "broken-when", event: "post-tool", action: "error", reason: "when exploded" },
        { at: 1000, ruleId: "broken-render", event: "post-tool", action: "error", reason: "render exploded" },
        { at: 3000, ruleId: "broken-when", event: "post-tool", action: "error", reason: "when exploded differently" },
      ],
    )

    const cliJson = await runTrace(["--history", historyDir, "--session", "s1", "--json"])
    assert.equal(cliJson.status, 0, cliJson.stderr)
    const parsed = JSON.parse(cliJson.stdout) as TraceJsonOutput
    assert.equal(parsed.command, "trace")
    const cliErrors = parsed.entries.filter((entry) => entry.action === "error")
    assert.deepEqual(
      cliErrors.map(({ ruleId, action, reason }) => ({ ruleId, action, reason })),
      [
        { ruleId: "broken-when", action: "error", reason: "when exploded" },
        { ruleId: "broken-render", action: "error", reason: "render exploded" },
        { ruleId: "broken-when", action: "error", reason: "when exploded differently" },
      ],
    )

    const cliText = await runTrace(["--history", historyDir, "--session", "s1"])
    assert.equal(cliText.status, 0, cliText.stderr)
    assert.match(cliText.stdout, /\[error\] broken-when on=post-tool ses=opencode\/s1 reason=when exploded/)
  } finally {
    rmSync(historyDir, { recursive: true, force: true })
  }
})

test("SRQ-RIZ-037 + SRQ-RIZ-071: a refused rizzplay prompt is written once per session into the service history and shown by trace --json", async () => {
  const { env, dir } = machine()
  const historyDir = join(dir, "history")
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  writeFileSync(join(configDir, "targets.json"), JSON.stringify({ general: { reminders: [] }, targets: {} }, null, 2))

  const rizzplay: Rizzplay = {
    schemaVersion: 1,
    tool: "shop",
    version: "1.0.0",
    sourceRizzdeck: "rizzdeck/rizzdeck.json",
    inputHash: "0".repeat(64),
    readOnly: true,
    skills: [],
    reminders: [],
    conditionalInstructions: [
      {
        id: "broken",
        title: "Broken instruction",
        on: ["tool.after"],
        priority: "normal",
        forms: FORMS,
        trigger: { when: { commandMatches: "npm test(" }, followUpAction: "Read the failure." },
      },
      {
        id: "known",
        title: "Known instruction",
        on: ["tool.after"],
        priority: "normal",
        forms: FORMS,
        trigger: { when: { commandMatches: "npm test" }, followUpAction: "Read the failure." },
      },
    ],
  }
  writeStoredRizzplay(rizzplayPath(env, "shop", "any"), {
    tool: "shop",
    surface: "any",
    inputHash: rizzplay.inputHash,
    compiledAt: "2026-12-26T00:00:00Z",
    rizzplay,
  })
  writeRegistry(env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    shop: { rizzdeck: join(dir, "missing-deck"), governedBy: "rizzstructions" },
  })

  const service = await startRizzstructionsService({ configDir, port: 0, announce: false, historyDir, env })
  try {
    await postEvent(service, {
      program: "claude-code",
      session: "s1",
      moments: ["post-tool"],
      overrides: { tool: "bash", command: "npm test", output: "ok" },
    })
    await postEvent(service, {
      program: "claude-code",
      session: "s1",
      moments: ["post-tool"],
      overrides: { tool: "bash", command: "npm test", output: "ok" },
    })
    await postEvent(service, {
      program: "claude-code",
      session: "s2",
      moments: ["post-tool"],
      overrides: { tool: "bash", command: "npm test", output: "ok" },
    })

    const s1Records = readRecords(historyDir, "claude-code", "s1")
    assert.equal(s1Records.length, 2)
    assert.equal(s1Records[0]!.failures?.length, 1)
    assert.equal(s1Records[0]!.failures![0]!.id, "rizzplay:shop:instruction:broken")
    assert.match(s1Records[0]!.failures![0]!.reason, /no regular expression/)
    assert.equal(Object.hasOwn(s1Records[1]!, "failures"), false, "second event in the same session does not rewrite the same refusal")

    const s2Records = readRecords(historyDir, "claude-code", "s2")
    assert.equal(s2Records.length, 1)
    assert.equal(s2Records[0]!.failures?.length, 1)
    assert.equal(s2Records[0]!.failures![0]!.id, "rizzplay:shop:instruction:broken")

    const cliJson = await runTrace(["--history", historyDir, "--session", "s1", "--json"], env)
    assert.equal(cliJson.status, 0, cliJson.stderr)
    const parsed = JSON.parse(cliJson.stdout) as TraceJsonOutput
    const errors = parsed.entries.filter((entry) => entry.action === "error")
    assert.equal(errors.length, 1)
    assert.equal(errors[0]!.ruleId, "rizzplay:shop:instruction:broken")
    assert.equal(errors[0]!.action, "error")
    assert.match(errors[0]!.reason ?? "", /no regular expression/)
    assert.ok(
      parsed.entries.some((entry) => entry.action === "delivered" && entry.ruleId === "rizzplay:shop:instruction:known"),
      "the healthy rizzplay instruction still delivered and appears in the trace",
    )
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("SRQ-RIZ-037 + SRQ-RIZ-071: refused playbook prompts (including skills) survive restart dedup without duplicating history entries", async () => {
  const { env, dir } = machine()
  const historyDir = join(dir, "history")
  const memoryDir = join(dir, "session-memory")
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  const skillDir = join(configDir, "general", "skills", "incomplete-skill")
  mkdirSync(skillDir, { recursive: true })
  writeFileSync(join(skillDir, "SKILL.md"), "---\nname: incomplete-skill\ndescription: Incomplete\n---\nFull body.\n")

  const registry = {
    general: {
      alwaysSkills: ["incomplete-skill"],
      reminders: [
        { id: "missing-form", title: "Missing form", forms: { full: "Full.", brief: "Brief." } },
      ],
    },
    skills: {
      "incomplete-skill": { brief: "Brief only." },
    },
    targets: {},
  }
  writeFileSync(join(configDir, "targets.json"), JSON.stringify(registry, null, 2))
  writeRegistry(env, { rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" } })

  const first = await startRizzstructionsService({ configDir, port: 0, announce: false, historyDir, memoryDir, env })
  try {
    await postEvent(first, { program: "opencode", session: "s-restart", moments: ["prompt"], overrides: { prompt: "hello" } })
  } finally {
    await first.close()
  }

  const second = await startRizzstructionsService({ configDir, port: 0, announce: false, historyDir, memoryDir, env })
  try {
    await postEvent(second, { program: "opencode", session: "s-restart", moments: ["prompt"], overrides: { prompt: "again" } })
  } finally {
    await second.close()
  }

  try {
    const records = readRecords(historyDir, "opencode", "s-restart")
    assert.equal(records.length, 2)
    assert.deepEqual(
      (records[0]!.failures ?? []).map(({ id }) => id).sort(),
      ["reminder:missing-form", "skill:incomplete-skill"],
    )
    assert.equal(Object.hasOwn(records[1]!, "failures"), false, "failures already recorded before restart are not repeated after restart")

    const cliJson = await runTrace(["--history", historyDir, "--session", "s-restart", "--json"], env)
    assert.equal(cliJson.status, 0, cliJson.stderr)
    const parsed = JSON.parse(cliJson.stdout) as TraceJsonOutput
    const errorIds = parsed.entries.filter((entry) => entry.action === "error").map((entry) => entry.ruleId).sort()
    assert.deepEqual(errorIds, ["reminder:missing-form", "skill:incomplete-skill"])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a step without a failure writes the same record shape as before (no failures field)", async () => {
  const { env, dir } = machine()
  const historyDir = join(dir, "history")
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  const registry: TargetRegistry = {
    general: {
      reminders: [
        {
          id: "precise",
          title: "PRECISE CHANGES",
          enabled: true,
          forms: { full: "Long precise rule.", brief: "Long precise rule.", nudge: "Short precise." },
        },
      ],
    },
    targets: {},
  }
  writeFileSync(join(configDir, "targets.json"), JSON.stringify(registry, null, 2))
  writeRegistry(env, { rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" } })

  const service = await startRizzstructionsService({ configDir, port: 0, announce: false, historyDir, env })
  try {
    await postEvent(service, { program: "opencode", session: "s-clean", moments: ["prompt"] })

    const records = readRecords(historyDir, "opencode", "s-clean")
    assert.equal(records.length, 1)
    assert.equal(Object.hasOwn(records[0]!, "failures"), false, "clean step record must not carry a failures key")
    assert.deepEqual(Object.keys(records[0]!), [
      "seq",
      "at",
      "program",
      "session",
      "step",
      "moment",
      "scopes",
      "activePrompts",
      "transitions",
      "deliveries",
    ])
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
