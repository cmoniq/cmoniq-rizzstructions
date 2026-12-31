/**
 * Evaluation-local error reporting across and beyond the 500-entry trace ring limit
 * (t-92db2a, SRQ-RIZ-037, SRQ-RIZ-051).
 */
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  DEFAULT_MAX_TRACE,
  RizzstructionsEngine,
  startRizzstructionsService,
  type InjectionStepRecord,
  type RizzstructionsService,
  type ServiceEventAnswer,
  type ServiceEventRequest,
  type TraceEntry,
} from "../src/index.js"
import { readHistoryTrace } from "../src/service/history-trace.js"
import { machine, writeRegistry } from "./rizzplays-test-machine.js"

const COMPLETE_FORMS = { full: "Full body.", brief: "Brief body.", nudge: "Nudge." }

function readSessionRecords(historyDir: string, program: string, session: string): InjectionStepRecord[] {
  const file = join(historyDir, `${program}__${session}.jsonl`)
  return readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as InjectionStepRecord)
}

async function postEvent(service: RizzstructionsService, request: ServiceEventRequest): Promise<ServiceEventAnswer> {
  const response = await fetch(`${service.url}/event`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  })
  assert.equal(response.status, 200)
  return (await response.json()) as ServiceEventAnswer
}

function buildReminderPlaybook(
  count: number,
  extraReminders: readonly Record<string, unknown>[] = [],
): Record<string, unknown> {
  const baseReminders = Array.from({ length: count }, (_, index) => ({
    id: `pad-${index + 1}`,
    title: `Pad reminder ${index + 1}`,
    priority: "high",
    forms: {
      full: `Pad reminder ${index + 1} full.`,
      brief: `Pad reminder ${index + 1} brief.`,
      nudge: `Pad ${index + 1}.`,
    },
  }))
  return { general: { reminders: [...baseReminders, ...extraReminders] }, targets: {} }
}

test("SRQ-RIZ-037 + SRQ-RIZ-051: a rule error across the 500-entry trace wrap boundary and after the ring fills is named once to the agent, appears in history, and delivers valid neighbours", async () => {
  const { env, dir } = machine()
  const historyDir = join(dir, "history")
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  // Disable quotapus and omit rattorney so post-tool evaluates strictly the reminders in targets.json.
  writeRegistry(env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    quotapus: { enabled: false },
  })

  const PAD_COUNT = 6
  writeFileSync(join(configDir, "targets.json"), JSON.stringify(buildReminderPlaybook(PAD_COUNT), null, 2))

  const service = await startRizzstructionsService({ configDir, port: 0, announce: false, historyDir, env })
  try {
    // 1. Across the 500-entry wrap boundary: 83 * 6 = 498 entries in the ring before the error event.
    //    Adding 1 critical broken reminder + 1 low valid neighbour emits 8 entries (498 + 8 = 506).
    //    After wrapping to 500, the broken rule's error lands at index 492 (< old cursor 498).
    const WRAP_PREFILL_EVENTS = 83
    assert.equal(WRAP_PREFILL_EVENTS * PAD_COUNT, DEFAULT_MAX_TRACE - 2)
    for (let i = 0; i < WRAP_PREFILL_EVENTS; i += 1) {
      const answer = await postEvent(service, {
        program: "opencode",
        session: "s-wrap",
        moments: ["post-tool"],
        overrides: { tool: "read", path: `/tmp/wrap-${i}.ts` },
      })
      assert.deepEqual(answer.missing, [])
    }

    writeFileSync(
      join(configDir, "targets.json"),
      JSON.stringify(
        buildReminderPlaybook(PAD_COUNT, [
          {
            id: "broken-wrap",
            title: "Broken wrap reminder",
            priority: "critical",
            forms: { full: "Full only.", brief: "Brief only." },
          },
          { id: "neighbour-wrap", title: "Valid wrap neighbour", priority: "low", forms: COMPLETE_FORMS },
        ]),
        null,
        2,
      ),
    )

    const wrapAnswer = await postEvent(service, {
      program: "opencode",
      session: "s-wrap",
      moments: ["post-tool"],
      overrides: { tool: "read", path: "/tmp/wrap-trigger.ts" },
    })
    assert.deepEqual(
      wrapAnswer.missing.map(({ id, reason }) => ({ id, reason })),
      [{ id: "reminder:broken-wrap", reason: "text-refused" }],
      "error across the wrap boundary must still reach missing reports",
    )
    assert.ok(
      wrapAnswer.deliveries.some((delivery) => delivery.id === "reminder:neighbour-wrap"),
      "valid neighbour must still arrive alongside the broken rule across the wrap boundary",
    )

    // Repeat event on the same session must not report the same broken rule a second time.
    const wrapRepeat = await postEvent(service, {
      program: "opencode",
      session: "s-wrap",
      moments: ["post-tool"],
      overrides: { tool: "read", path: "/tmp/wrap-repeat.ts" },
    })
    assert.deepEqual(wrapRepeat.missing, [], "failed rule across wrap boundary is named once to the agent")

    const wrapRecords = readSessionRecords(historyDir, "opencode", "s-wrap")
    const wrapFailureRecords = wrapRecords.filter((record) => (record.failures?.length ?? 0) > 0)
    assert.equal(wrapFailureRecords.length, 1, "failed rule across wrap boundary appears once in history")
    assert.equal(wrapFailureRecords[0]!.failures![0]!.id, "reminder:broken-wrap")
    assert.match(wrapFailureRecords[0]!.failures![0]!.reason, /nudge/)

    const wrapTrace = (readHistoryTrace(historyDir, { session: "s-wrap", tail: 20 }) ?? []).filter(
      (entry) => entry.action === "error",
    )
    assert.equal(wrapTrace.length, 1)
    assert.equal(wrapTrace[0]!.ruleId, "reminder:broken-wrap")

    // 2. After the 500-entry ring is completely full: 85 * 6 = 510 entries (> 500, length stays 500).
    writeFileSync(join(configDir, "targets.json"), JSON.stringify(buildReminderPlaybook(PAD_COUNT), null, 2))
    const FULL_PREFILL_EVENTS = 85
    assert.ok(FULL_PREFILL_EVENTS * PAD_COUNT > DEFAULT_MAX_TRACE)
    for (let i = 0; i < FULL_PREFILL_EVENTS; i += 1) {
      const answer = await postEvent(service, {
        program: "opencode",
        session: "s-full",
        moments: ["post-tool"],
        overrides: { tool: "read", path: `/tmp/full-${i}.ts` },
      })
      assert.deepEqual(answer.missing, [])
    }

    writeFileSync(
      join(configDir, "targets.json"),
      JSON.stringify(
        buildReminderPlaybook(PAD_COUNT, [
          {
            id: "broken-full",
            title: "Broken full-ring reminder",
            priority: "critical",
            forms: { full: "Full only.", nudge: "Nudge only." },
          },
          { id: "neighbour-full", title: "Valid full-ring neighbour", priority: "low", forms: COMPLETE_FORMS },
        ]),
        null,
        2,
      ),
    )

    const fullAnswer = await postEvent(service, {
      program: "opencode",
      session: "s-full",
      moments: ["post-tool"],
      overrides: { tool: "read", path: "/tmp/full-trigger.ts" },
    })
    assert.deepEqual(
      fullAnswer.missing.map(({ id, reason }) => ({ id, reason })),
      [{ id: "reminder:broken-full", reason: "text-refused" }],
      "error after the 500-entry ring fills must still reach missing reports",
    )
    assert.ok(
      fullAnswer.deliveries.some((delivery) => delivery.id === "reminder:neighbour-full"),
      "valid neighbour must still arrive after the ring is full",
    )

    const fullRepeat = await postEvent(service, {
      program: "opencode",
      session: "s-full",
      moments: ["post-tool"],
      overrides: { tool: "read", path: "/tmp/full-repeat.ts" },
    })
    assert.deepEqual(fullRepeat.missing, [], "failed rule after ring fill is named once to the agent")

    const fullRecords = readSessionRecords(historyDir, "opencode", "s-full")
    const fullFailureRecords = fullRecords.filter((record) => (record.failures?.length ?? 0) > 0)
    assert.equal(fullFailureRecords.length, 1, "failed rule after ring fill appears once in history")
    assert.equal(fullFailureRecords[0]!.failures![0]!.id, "reminder:broken-full")
    assert.match(fullFailureRecords[0]!.failures![0]!.reason, /brief/)

    const fullTrace = (readHistoryTrace(historyDir, { session: "s-full", tail: 20 }) ?? []).filter(
      (entry) => entry.action === "error",
    )
    assert.equal(fullTrace.length, 1)
    assert.equal(fullTrace[0]!.ruleId, "reminder:broken-full")
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("SRQ-RIZ-037: diagnostic trace ring remains bounded while evaluateEvent returns full evaluation-local traces and preserves onTrace", async () => {
  const MAX_RING = 3
  const observedListenerEntries: TraceEntry[] = []
  const engine = new RizzstructionsEngine({
    maxTrace: MAX_RING,
    onTrace: (entry) => observedListenerEntries.push(entry),
  })

  engine.register({
    id: "first-error",
    owner: "test",
    label: "First error",
    priority: "critical",
    on: "prompt",
    render: () => {
      throw new Error("render boom before eviction")
    },
  })
  for (let i = 1; i <= 4; i += 1) {
    engine.register({
      id: `ok-${i}`,
      owner: "test",
      label: `Ok ${i}`,
      priority: "normal",
      on: "prompt",
      forms: COMPLETE_FORMS,
    })
  }

  const outcome = await engine.evaluateEvent("s-bounded", "prompt", {}, { pushTranscript: () => {} })

  assert.equal(outcome.traces.length, 5)
  assert.equal(outcome.traces[0]!.ruleId, "first-error")
  assert.equal(outcome.traces[0]!.action, "error")
  assert.equal(outcome.traces[0]!.reason, "render boom before eviction")
  assert.deepEqual(
    outcome.deliveries.map((delivery) => delivery.ruleId),
    ["ok-1", "ok-2", "ok-3", "ok-4"],
  )

  assert.equal(engine.getTrace("s-bounded").length, MAX_RING)
  assert.deepEqual(
    engine.getTrace("s-bounded").map((entry) => entry.ruleId),
    ["ok-2", "ok-3", "ok-4"],
  )
  assert.equal(observedListenerEntries.length, 5)
})
