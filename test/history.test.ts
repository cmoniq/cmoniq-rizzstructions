import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  startRizzstructionsService,
  type InjectionStepRecord,
  type RizzstructionsService,
  type ServiceEventRequest,
  type SessionSummary,
  type TargetRegistry,
} from "../src/index.js"
import { readHistoryTrace } from "../src/service/history-trace.js"
import { installFixtureContributionDeck } from "./contribution-companion-fixture.js"
import { machine, writeRegistry } from "./rizzplays-test-machine.js"

/**
 * The history of the injections: the record of every evaluated step of a session.
 *
 * The history is what a view reads — live or historic — so the tests read it the way a view
 * does: through the two HTTP/SSE routes of the service.
 */

/** The registry of the tests: one general reminder, so that a step has something to say. */
const REGISTRY: TargetRegistry = {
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

/** A config dir with the registry of the rules. */
function makeConfigDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "rizz-history-config-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(REGISTRY, null, 2))
  return dir
}

/** A directory for the history of the tests. */
function makeHistoryDir(): string {
  return mkdtempSync(join(tmpdir(), "rizz-history-store-"))
}

/** Start a service that keeps its history in the directory of the test. */
async function startService(configDir: string, historyDir: string): Promise<RizzstructionsService> {
  return startRizzstructionsService({ configDir, port: 0, announce: false, historyDir })
}

/** Tell the service about a moment of a session. */
async function ask(service: RizzstructionsService, request: ServiceEventRequest): Promise<void> {
  const res = await fetch(`${service.url}/event`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  })
  assert.equal(res.status, 200)
}

/** The records of the events of a stream, until the count is reached or the stream ends. */
async function collectEvents(
  response: Response,
  count: number,
  timeoutMs = 3000,
): Promise<InjectionStepRecord[]> {
  const reader = response.body?.getReader()
  if (!reader) return []
  const decoder = new TextDecoder()
  const records: InjectionStepRecord[] = []
  let buffer = ""
  try {
    while (records.length < count) {
      const chunk = await reader.read()
      if (chunk.done) break
      buffer += decoder.decode(chunk.value, { stream: true })
      let boundary = buffer.indexOf("\n\n")
      while (boundary >= 0) {
        const event = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const data = event
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice("data:".length).trim())
          .join("\n")
        if (data) records.push(JSON.parse(data) as InjectionStepRecord)
        boundary = buffer.indexOf("\n\n")
      }
    }
  } catch {
    // The stream was cut short by the timeout: the records that came are the ones that count.
  }
  return records
}

test("the service writes the record of every evaluated step (WF-RIZ-09)", async () => {
  const configDir = makeConfigDir()
  const historyDir = makeHistoryDir()
  const service = await startService(configDir, historyDir)
  try {
    await ask(service, {
      program: "opencode",
      session: "s1",
      moments: ["prompt"],
      configDir,
    })
    await ask(service, {
      program: "opencode",
      session: "s1",
      moments: ["post-tool"],
      configDir,
    })

    const file = join(historyDir, "opencode__s1.jsonl")
    assert.ok(existsSync(file), "the service keeps the history of the session")
    const records = readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as InjectionStepRecord)
    assert.equal(records.length, 2)
    assert.equal(records[0].moment, "prompt")
    assert.equal(records[1].moment, "post-tool")
    assert.equal(records[0].seq, 1)
    assert.equal(records[1].seq, 2)
    assert.ok(records[0].at > 0, "the record carries the wall clock of the step")
    assert.ok(Array.isArray(records[0].scopes.usageManuals))
    assert.ok(Array.isArray(records[0].scopes.craftDomains))
    assert.ok(Array.isArray(records[0].activePrompts))
    assert.ok(Array.isArray(records[0].transitions))
    assert.ok(Array.isArray(records[0].deliveries))
    assert.ok(
      records.some((record) => record.deliveries.length > 0),
      "the instruction of the registry is recorded as a delivery",
    )
  } finally {
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
    rmSync(historyDir, { recursive: true, force: true })
  }
})

test("the sessions route answers the summaries of the live and the historic sessions", async () => {
  const configDir = makeConfigDir()
  const historyDir = makeHistoryDir()
  const service = await startService(configDir, historyDir)
  try {
    await ask(service, { program: "opencode", session: "s1", moments: ["prompt"], configDir })
    await ask(service, { program: "opencode", session: "s2", moments: ["prompt"], configDir })

    const res = await fetch(`${service.url}/api/sessions`)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get("access-control-allow-origin"), "*")
    const summaries = (await res.json()) as SessionSummary[]
    assert.equal(summaries.length, 2)
    assert.ok(summaries.every((summary) => summary.live), "both sessions are live in the service")
    assert.ok(summaries.every((summary) => summary.steps === 1))
    assert.ok(summaries.every((summary) => summary.startedAt > 0))
    assert.ok(summaries.every((summary) => summary.totalDeliveries >= 0))
    assert.ok(summaries.every((summary) => Array.isArray(summary.scopes.usageManuals)))
  } finally {
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
    rmSync(historyDir, { recursive: true, force: true })
  }
})

test("the steps route answers the history of the sessions", async () => {
  const configDir = makeConfigDir()
  const historyDir = makeHistoryDir()
  const service = await startService(configDir, historyDir)
  try {
    await ask(service, { program: "opencode", session: "s1", moments: ["prompt"], configDir })
    await ask(service, { program: "opencode", session: "s1", moments: ["post-tool"], configDir })
    await ask(service, { program: "opencode", session: "s2", moments: ["prompt"], configDir })

    const all = await fetch(`${service.url}/api/steps`)
    const allRecords = (await all.json()) as InjectionStepRecord[]
    assert.equal(allRecords.length, 3)

    const one = await fetch(`${service.url}/api/steps?program=opencode&session=s1`)
    const oneRecords = (await one.json()) as InjectionStepRecord[]
    assert.equal(oneRecords.length, 2)
    assert.ok(oneRecords.every((record) => record.session === "s1"))

    // The sequence number counts the steps of a session, so the reader of a session asks for
    // the steps of that session.
    const after = await fetch(`${service.url}/api/steps?program=opencode&session=s1&after=1`)
    const afterRecords = (await after.json()) as InjectionStepRecord[]
    assert.equal(afterRecords.length, 1)
    assert.equal(afterRecords[0].seq, 2)
  } finally {
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
    rmSync(historyDir, { recursive: true, force: true })
  }
})

test("the steps route leaves the text of the instructions out when it is asked", async () => {
  const configDir = makeConfigDir()
  const historyDir = makeHistoryDir()
  const service = await startService(configDir, historyDir)
  try {
    await ask(service, { program: "opencode", session: "s1", moments: ["prompt"], configDir })

    const res = await fetch(`${service.url}/api/steps?program=opencode&includeText=false`)
    const records = (await res.json()) as InjectionStepRecord[]
    assert.ok(records.length > 0)
    assert.ok(
      records.every((record) => record.deliveries.every((delivery) => delivery.text === undefined)),
      "the text is left out",
    )
    assert.ok(
      records.some((record) => record.deliveries.some((delivery) => delivery.tokens > 0)),
      "the size of the instruction stays",
    )
  } finally {
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
    rmSync(historyDir, { recursive: true, force: true })
  }
})

test("the steps route streams the records of a session as they come", async () => {
  const configDir = makeConfigDir()
  const historyDir = makeHistoryDir()
  const service = await startService(configDir, historyDir)
  try {
    await ask(service, { program: "opencode", session: "s1", moments: ["prompt"], configDir })

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 3000)
    const res = await fetch(`${service.url}/api/steps?program=opencode&session=s1&follow=true`, {
      headers: { accept: "text/event-stream" },
      signal: controller.signal,
    })
    assert.equal(res.status, 200)
    assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/)
    assert.equal(res.headers.get("access-control-allow-origin"), "*")

    // The record that came before the stream is replayed, and the record that comes while the
    // stream is open is written into it.
    const live = ask(service, { program: "opencode", session: "s1", moments: ["post-tool"], configDir })
    const records = await collectEvents(res, 2)
    await live
    clearTimeout(timer)
    controller.abort()
    assert.equal(records.length, 2)
    assert.equal(records[0].seq, 1)
    assert.equal(records[1].seq, 2)
  } finally {
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
    rmSync(historyDir, { recursive: true, force: true })
  }
})

test("the stream of the steps begins after the last event id of the reader", async () => {
  const configDir = makeConfigDir()
  const historyDir = makeHistoryDir()
  const service = await startService(configDir, historyDir)
  try {
    await ask(service, { program: "opencode", session: "s1", moments: ["prompt"], configDir })
    await ask(service, { program: "opencode", session: "s1", moments: ["post-tool"], configDir })

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 2000)
    const res = await fetch(`${service.url}/api/steps?program=opencode&session=s1`, {
      headers: { accept: "text/event-stream", "last-event-id": "1" },
      signal: controller.signal,
    })
    const records = await collectEvents(res, 1, 1500)
    clearTimeout(timer)
    controller.abort()
    assert.equal(records.length, 1)
    assert.equal(records[0].seq, 2)
  } finally {
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
    rmSync(historyDir, { recursive: true, force: true })
  }
})

test("the history says why a skill came: with its start or after a compaction", async () => {
  const configDir = mkdtempSync(join(tmpdir(), "rizz-history-skill-reason-"))
  const historyDir = makeHistoryDir()
  const skillDir = join(configDir, "general", "skills", "demo-skill")
  mkdirSync(skillDir, { recursive: true })
  writeFileSync(
    join(skillDir, "SKILL.md"),
    "---\nname: demo-skill\ndescription: Demo skill\n---\nFull demo skill body.",
  )
  const registry: TargetRegistry = {
    general: {
      alwaysSkills: ["demo-skill"],
      reminders: [],
    },
    skills: {
      "demo-skill": {
        brief: "Brief demo.",
        nudge: "Nudge demo.",
      },
    },
    targets: {},
  }
  writeFileSync(join(configDir, "targets.json"), JSON.stringify(registry, null, 2))
  const service = await startService(configDir, historyDir)
  try {
    await ask(service, { program: "opencode", session: "s-skill", moments: ["prompt"], configDir })
    await ask(service, { program: "opencode", session: "s-skill", moments: ["post-tool"], configDir })
    await ask(service, { program: "opencode", session: "s-skill", moments: ["compaction"], configDir })

    const records = readFileSync(join(historyDir, "opencode__s-skill.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as InjectionStepRecord)
    const reasons = records.map(({ deliveries }) =>
      deliveries.filter(({ id }) => id.startsWith("skill:demo-skill:")).map(({ form, reason }) => `${form}: ${reason}`))
    assert.deepEqual(reasons, [["full: activation"], [], ["full: compaction"]])
  } finally {
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
    rmSync(historyDir, { recursive: true, force: true })
  }
})

/** Publish per-session state to the running service. */
async function publishState(
  service: RizzstructionsService,
  program: string,
  session: string,
  namespace: string,
  value: unknown,
): Promise<void> {
  const res = await fetch(`${service.url}/state`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ program, session, namespace, value }),
  })
  assert.equal(res.status, 200)
}

test("a when=false deactivation of an until=turn-end rule records reason when-false, not turn-end", async () => {
  const { env, dir } = machine()
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  const historyDir = makeHistoryDir()
  writeRegistry(env, { rattorney: { enabled: true } })
  const compiled = installFixtureContributionDeck(env, {
    tool: "beacon",
    files: { "files/card.md": "Active work: {{summary}}." },
    contributions: [
      {
        id: "turn-card",
        label: "active work card",
        wireId: "accountability-card",
        on: ["prompt", "compaction.after"],
        priority: "high",
        cadence: "per-turn",
        factKeys: ["summary"],
        forms: { fullFile: "files/card.md", brief: "Active: {{summary}}.", nudge: "Active: {{summary}}." },
      },
    ],
  })
  const entry = compiled.get("beacon/turn-card")!
  writeFileSync(join(configDir, "targets.json"), JSON.stringify({ general: { reminders: [] }, targets: {} }, null, 2))
  const service = await startRizzstructionsService({ configDir, port: 0, announce: false, env, historyDir })
  try {
    await fetch(`${service.url}/state`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        program: "opencode",
        session: "s-when-false",
        contribute: {
          owner: "beacon",
          id: "turn-card",
          revision: 1,
          contract: 1,
          content: { ref: entry.ref, digest: entry.digest },
          facts: { summary: "Fix bug" },
          observedAt: new Date().toISOString(),
        },
      }),
    })
    await ask(service, { program: "opencode", session: "s-when-false", moments: ["prompt"], configDir })

    // Withdraw before compaction so the per-turn rule (until: "turn-end") closes via when=false.
    await fetch(`${service.url}/state`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        program: "opencode",
        session: "s-when-false",
        contribute: { owner: "beacon", id: "turn-card", revision: 2, contract: 1, withdraw: true },
      }),
    })
    await ask(service, { program: "opencode", session: "s-when-false", moments: ["compaction"], configDir })

    const records = readFileSync(join(historyDir, "opencode__s-when-false.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as InjectionStepRecord)
    const compactionRecord = records.find((record) => record.moment === "compaction")
    assert.ok(compactionRecord, "compaction step is recorded")
    const deactivation = compactionRecord.transitions.find(
      (entry) => entry.id === "accountability-card" && entry.kind === "deactivated",
    )
    assert.deepEqual(deactivation, {
      id: "accountability-card",
      kind: "deactivated",
      reason: "when-false",
    })

    const trace = readHistoryTrace(historyDir, { session: "s-when-false", tail: 20 }) ?? []
    assert.ok(
      trace.some(
        (entry) =>
          entry.ruleId === "accountability-card" &&
          entry.event === "compaction" &&
          entry.action === "deactivated" &&
          entry.reason === "when-false",
      ),
      "readHistoryTrace surfaces the when-false deactivation reason",
    )
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
    rmSync(historyDir, { recursive: true, force: true })
  }
})

test("a genuine turn-end expiry of an until=turn-end rule still records reason turn-end", async () => {
  const configDir = mkdtempSync(join(tmpdir(), "rizz-history-turn-end-"))
  const historyDir = makeHistoryDir()
  const registry: TargetRegistry = {
    general: {
      reminders: [],
      conditionalInstructions: [
        {
          id: "turn-rule",
          label: "TURN RULE",
          on: ["tool.before", "prompt"],
          trigger: {
            when: { tools: ["edit"] },
            followUpAction: "Verify edits.",
          },
          until: "turn-end",
          forms: { full: "Turn rule full.", brief: "Turn rule brief.", nudge: "Turn rule nudge." },
        },
      ],
    },
    targets: {},
  }
  writeFileSync(join(configDir, "targets.json"), JSON.stringify(registry, null, 2))
  const service = await startService(configDir, historyDir)
  try {
    await ask(service, { program: "opencode", session: "s-turn-end", moments: ["prompt"], configDir })
    await ask(service, {
      program: "opencode",
      session: "s-turn-end",
      moments: ["pre-tool"],
      overrides: { tool: "edit" },
      configDir,
    })
    await ask(service, { program: "opencode", session: "s-turn-end", moments: ["prompt"], configDir })

    const records = readFileSync(join(historyDir, "opencode__s-turn-end.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as InjectionStepRecord)
    const secondPrompt = records.filter((record) => record.moment === "prompt")[1]
    assert.ok(secondPrompt, "second prompt step is recorded")
    const deactivation = secondPrompt.transitions.find(
      (entry) => entry.id === "general:turn-rule" && entry.kind === "deactivated",
    )
    assert.deepEqual(deactivation, {
      id: "general:turn-rule",
      kind: "deactivated",
      reason: "turn-end",
    })
  } finally {
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
    rmSync(historyDir, { recursive: true, force: true })
  }
})

test("a focus-dropped prompt records reason focus", async () => {
  const configDir = mkdtempSync(join(tmpdir(), "rizz-history-focus-"))
  const historyDir = makeHistoryDir()
  const registry: TargetRegistry = {
    general: {
      reminders: [
        {
          id: "deploy-check",
          title: "DEPLOY CHECK",
          enabled: true,
          situation: "deploying a service",
          triggers: [{ tools: ["deploy"] }],
          forms: { full: "Deploy full.", brief: "Deploy brief.", nudge: "Deploy nudge." },
        },
      ],
    },
    targets: {},
  }
  writeFileSync(join(configDir, "targets.json"), JSON.stringify(registry, null, 2))
  const service = await startService(configDir, historyDir)
  try {
    await publishState(service, "opencode", "s-focus", "contract", {
      focus: { abilities: ["reminder:deploy-check"] },
    })
    await ask(service, { program: "opencode", session: "s-focus", moments: ["prompt"], configDir })

    await publishState(service, "opencode", "s-focus", "contract", {
      focus: { abilities: [] },
    })
    await ask(service, { program: "opencode", session: "s-focus", moments: ["post-tool"], configDir })

    const records = readFileSync(join(historyDir, "opencode__s-focus.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as InjectionStepRecord)
    const postTool = records.find((record) => record.moment === "post-tool")
    assert.ok(postTool, "post-tool step is recorded")
    const deactivation = postTool.transitions.find(
      (entry) => entry.id === "reminder:deploy-check" && entry.kind === "deactivated",
    )
    assert.deepEqual(deactivation, {
      id: "reminder:deploy-check",
      kind: "deactivated",
      reason: "focus",
    })
  } finally {
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
    rmSync(historyDir, { recursive: true, force: true })
  }
})
