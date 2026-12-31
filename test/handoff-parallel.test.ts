/**
 * Parallel tool calls of one session in `commitMode: "handoff"` (SRQ-RIZ-047, SRQ-RIZ-051).
 *
 * An agentic IDE runs one hook process per tool call. The hooks of parallel calls ask at the same
 * time, and each one reports its handoff on its own, so the event of the second call reaches the
 * service before the report of the first.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  startRizzstructionsService,
  type InjectionStepRecord,
  type RizzstructionsService,
  type ServiceEventAnswer,
  type ServiceHandoffAnswer,
} from "../src/index.js"
import { machine, writeRegistry } from "./rizzplays-test-machine.js"

const PROGRAM = "claude-code"
/** The client of the service gives up on `POST /event` after this time. */
const EVENT_CALLER_TIMEOUT_MS = 1500
/** Calls whose reports arrive finish far below this time; sitting out the wait for two texts takes 500 ms. */
const REPORTED_CALLS_LIMIT_MS = 400
const PARALLEL_CALLS = ["call-1", "call-2", "call-3", "call-4"]

async function post<T>(service: RizzstructionsService, route: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(`${service.url}${route}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  assert.equal(response.status, 200)
  return (await response.json()) as T
}

function askAfterTool(service: RizzstructionsService, session: string, eventId: string): Promise<ServiceEventAnswer> {
  return post<ServiceEventAnswer>(service, "/event", {
    program: PROGRAM,
    session,
    moments: ["post-tool"],
    commitMode: "handoff",
    eventId,
    eventKind: "tool.after",
    overrides: { tool: "Bash", command: `echo ${eventId}` },
  })
}

/** Act as the hook process of one tool call: ask, hand the text over, report the handoff. */
async function runHook(service: RizzstructionsService, session: string, eventId: string): Promise<ServiceEventAnswer> {
  const answer = await askAfterTool(service, session, eventId)
  if (answer.handoff?.awaitsConfirmation) {
    const report = await post<ServiceHandoffAnswer>(service, "/handoff", {
      program: PROGRAM,
      session,
      eventId,
      epoch: answer.handoff.epoch,
      sayStatus: "emitted",
      sayBoundary: "stdout-write",
    })
    assert.deepEqual(report, { ok: true, applied: true, reason: "committed" }, `the report of ${eventId} must count`)
  }
  return answer
}

function placedIds(answers: readonly ServiceEventAnswer[]): string[] {
  return answers.flatMap((answer) => answer.handoff?.placedPrompts.map((prompt) => prompt.id) ?? []).sort()
}

/** Run `check` against a service whose playbook holds one craft domain per entry of `domains`. */
async function withDomains(
  domains: Readonly<Record<string, string>>,
  check: (service: RizzstructionsService, session: string, historyDir: string) => Promise<void>,
): Promise<void> {
  const { env, dir } = machine()
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  const historyDir = join(dir, "history")
  writeRegistry(env, { rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" }, quotapus: { enabled: false } })
  mkdirSync(join(configDir, "domains"), { recursive: true })
  const entries = Object.entries(domains).map(([id, text]) => {
    writeFileSync(join(configDir, "domains", `${id}.md`), text)
    return [id, { description: id, rules: `domains/${id}.md`, rulesBrief: `${id} brief.`, rulesNudge: `${id}.` }]
  })
  writeFileSync(join(configDir, "targets.json"), JSON.stringify({ domains: Object.fromEntries(entries), targets: {} }))

  const service = await startRizzstructionsService({
    configDir,
    port: 0,
    announce: false,
    historyDir,
    memoryDir: join(dir, "memory"),
    env,
  })
  try {
    const session = "parallel-session"
    await post(service, "/state", {
      program: PROGRAM,
      session,
      namespace: "contract",
      value: { focus: { abilities: Object.keys(domains).map((id) => `domain:${id}`) } },
    })
    await check(service, session, historyDir)
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

test("SRQ-RIZ-047: parallel tool calls receive a text once, and every report counts", async () => {
  await withDomains({ alpha: "ALPHA RULES." }, async (service, session, historyDir) => {
    const answers = await Promise.all(PARALLEL_CALLS.map((eventId) => runHook(service, session, eventId)))
    assert.deepEqual(placedIds(answers), ["rule:domain:alpha"])

    const records = readFileSync(join(historyDir, `${PROGRAM}__${session}.jsonl`), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as InjectionStepRecord)
    assert.deepEqual(
      records.map((record) => record.evidence),
      PARALLEL_CALLS.map(() => "confirmed"),
    )
  })
})

test("SRQ-RIZ-047: a text without room at the first of two parallel calls comes once with the second", async () => {
  const domains = { alpha: `ALPHA ${"a".repeat(6000)}`, beta: `BETA ${"b".repeat(6000)}` }
  await withDomains(domains, async (service, session) => {
    const startedAt = Date.now()
    const answers = await Promise.all(PARALLEL_CALLS.map((eventId) => runHook(service, session, eventId)))
    const elapsedMs = Date.now() - startedAt
    assert.deepEqual(placedIds(answers), ["rule:domain:alpha", "rule:domain:beta"])
    assert.ok(elapsedMs < REPORTED_CALLS_LIMIT_MS, `a report ends the wait at once, but the calls took ${elapsedMs} ms`)
  })
})

test("SRQ-RIZ-051: a hook that never reports does not keep the text from a parallel call", async () => {
  await withDomains({ alpha: "ALPHA RULES." }, async (service, session) => {
    const answers = await Promise.all(["lost-1", "lost-2"].map((eventId) => askAfterTool(service, session, eventId)))
    assert.deepEqual(placedIds(answers), ["rule:domain:alpha", "rule:domain:alpha"])
  })
})

test("SRQ-RIZ-051: many parallel hooks that never report are all answered before their caller gives up", async () => {
  await withDomains({ alpha: "ALPHA RULES." }, async (service, session) => {
    const lostCalls = Array.from({ length: 12 }, (_, index) => `lost-${index}`)
    const startedAt = Date.now()
    const answers = await Promise.all(lostCalls.map((eventId) => askAfterTool(service, session, eventId)))
    const elapsedMs = Date.now() - startedAt
    assert.ok(elapsedMs < EVENT_CALLER_TIMEOUT_MS, `the last answer took ${elapsedMs} ms`)
    assert.deepEqual(placedIds(answers), lostCalls.map(() => "rule:domain:alpha"))

    const [reported, next] = await Promise.all(["back-1", "back-2"].map((eventId) => runHook(service, session, eventId)))
    assert.deepEqual(placedIds([reported!, next!]), ["rule:domain:alpha"], "a report ends the silence")
  })
})
