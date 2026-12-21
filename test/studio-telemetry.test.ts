import test from "node:test"
import assert from "node:assert/strict"
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  startRizzstructionsService,
  startRizzstructionsUiServer,
  type InjectionStepRecord,
  type RizzstructionsService,
  type SessionSummary,
  type TargetRegistry,
} from "../src/index.js"

/**
 * The telemetry of the studio: the sessions and their steps.
 *
 * The studio is a window to the service of the machine: the sessions and the steps of the
 * service are the ones of the studio. When the service is not running, the records it left
 * on the disk answer instead — the view of a session that is gone must not go dark.
 */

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
  const dir = mkdtempSync(join(tmpdir(), "rizz-telemetry-config-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(REGISTRY, null, 2))
  return dir
}

/** A state dir of the machine: the address of the service and its history live in it. */
function makeStateDir(): string {
  return mkdtempSync(join(tmpdir(), "rizz-telemetry-state-"))
}

/**
 * The environment of a machine whose state lives in the directory.
 *
 * The machine of the test has its own registry of the tools and its own store of the rizzplays:
 * the tools of the developer stay out of the sessions of the tests.
 */
function machineEnv(stateDir: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    RIZZSTRUCTIONS_STATE_DIR: stateDir,
    CMONIQ_TOOLS_FILE: join(stateDir, "cmoniq-tools.json"),
    RIZZSTRUCTIONS_CONFIG_DIR: join(stateDir, "playbook"),
  }
}

/** Tell the service about a moment of a session. */
async function ask(service: RizzstructionsService, session: string, configDir: string): Promise<void> {
  const res = await fetch(`${service.url}/event`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ program: "opencode", session, moments: ["prompt"], configDir }),
  })
  assert.equal(res.status, 200)
}

/** A record of a session, as the service wrote it. */
function recordOf(session: string, seq = 1): InjectionStepRecord {
  return {
    seq,
    // A history without a record for two days belongs to the archive, so a record of a test
    // carries the time of now.
    at: Date.now(),
    program: "opencode",
    session,
    step: 1,
    moment: "prompt",
    scopes: { projectHandbooks: [], usageManuals: [], craftDomains: [] },
    activePrompts: [],
    transitions: [],
    deliveries: [
      { id: "reminder:precise", form: "brief", reason: "activation", tokens: 12, text: "Precise changes." },
    ],
  }
}

test("the studio answers the sessions and the steps of the service", async () => {
  const configDir = makeConfigDir()
  const stateDir = makeStateDir()
  const env = machineEnv(stateDir)
  const service = await startRizzstructionsService({ configDir, port: 0, announce: true, env })
  const ui = await startRizzstructionsUiServer({ configDir, port: 0, env })
  try {
    await ask(service, "s1", configDir)

    const sessionsRes = await fetch(`${ui.url}/api/sessions`)
    assert.equal(sessionsRes.status, 200)
    const summaries = (await sessionsRes.json()) as SessionSummary[]
    assert.equal(summaries.length, 1)
    assert.equal(summaries[0]?.session, "s1")
    assert.equal(summaries[0]?.live, true, "the service knows the session is live")

    const stepsRes = await fetch(`${ui.url}/api/steps?program=opencode&session=s1`)
    assert.equal(stepsRes.status, 200)
    const records = (await stepsRes.json()) as InjectionStepRecord[]
    assert.equal(records.length, 1)
    assert.equal(
      records[0]?.deliveries[0]?.text,
      undefined,
      "the text of the instructions is not sent unless it is asked for",
    )

    const withTextRes = await fetch(`${ui.url}/api/steps?program=opencode&session=s1&includeText=true`)
    const withText = (await withTextRes.json()) as InjectionStepRecord[]
    // The service delivers the rule of the reminder with its title around it.
    assert.match(withText[0]?.deliveries[0]?.text ?? "", /Long precise rule\./)
  } finally {
    await ui.close()
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test("the studio streams the steps of a session as they come", async () => {
  const configDir = makeConfigDir()
  const stateDir = makeStateDir()
  const env = machineEnv(stateDir)
  const service = await startRizzstructionsService({ configDir, port: 0, announce: true, env })
  const ui = await startRizzstructionsUiServer({ configDir, port: 0, env })
  const controller = new AbortController()
  try {
    await ask(service, "s1", configDir)

    const res = await fetch(`${ui.url}/api/steps?program=opencode&session=s1&follow=true`, {
      signal: controller.signal,
    })
    assert.equal(res.status, 200)
    assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/)

    const reader = res.body?.getReader()
    assert.ok(reader, "the stream of the steps has a body")
    const decoder = new TextDecoder()
    let text = ""
    while (!text.includes("data:")) {
      const chunk = await reader.read()
      if (chunk.done) break
      text += decoder.decode(chunk.value, { stream: true })
    }
    const data = text.split("\n").find((line) => line.startsWith("data:"))
    assert.ok(data, "the stream carries the record of the step")
    const record = JSON.parse(data!.slice("data:".length).trim()) as InjectionStepRecord
    assert.equal(record.session, "s1")
  } finally {
    controller.abort()
    await ui.close()
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test("the studio reads the history of the sessions when the service is not there", async () => {
  const configDir = makeConfigDir()
  const stateDir = makeStateDir()
  const historyDir = join(stateDir, "history")
  mkdirSync(historyDir, { recursive: true })
  writeFileSync(join(historyDir, "opencode__s1.jsonl"), `${JSON.stringify(recordOf("s1"))}\n`, "utf8")

  const ui = await startRizzstructionsUiServer({ configDir, port: 0, env: machineEnv(stateDir) })
  try {
    const sessionsRes = await fetch(`${ui.url}/api/sessions`)
    assert.equal(sessionsRes.status, 200)
    const summaries = (await sessionsRes.json()) as SessionSummary[]
    assert.equal(summaries.length, 1)
    assert.equal(summaries[0]?.session, "s1")
    assert.equal(summaries[0]?.live, false, "a session of a service that is gone is not live")
    assert.equal(summaries[0]?.totalTokens, 12)

    const stepsRes = await fetch(`${ui.url}/api/steps?program=opencode&session=s1`)
    const records = (await stepsRes.json()) as InjectionStepRecord[]
    assert.equal(records.length, 1)
    assert.equal(
      records[0]?.deliveries[0]?.text,
      undefined,
      "the history of a session is served without the text of the instructions",
    )

    const withTextRes = await fetch(`${ui.url}/api/steps?program=opencode&session=s1&includeText=true`)
    const withText = (await withTextRes.json()) as InjectionStepRecord[]
    assert.equal(withText[0]?.deliveries[0]?.text, "Precise changes.", "the text comes when it is asked for")
  } finally {
    await ui.close()
    rmSync(configDir, { recursive: true, force: true })
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test("the studio answers a browser that follows a session without a service", async () => {
  const configDir = makeConfigDir()
  const stateDir = makeStateDir()
  const historyDir = join(stateDir, "history")
  mkdirSync(historyDir, { recursive: true })
  writeFileSync(join(historyDir, "opencode__s1.jsonl"), `${JSON.stringify(recordOf("s1"))}\n`, "utf8")

  const ui = await startRizzstructionsUiServer({ configDir, port: 0, env: machineEnv(stateDir) })
  const controller = new AbortController()
  try {
    const res = await fetch(`${ui.url}/api/steps?program=opencode&session=s1&follow=true`, {
      signal: controller.signal,
    })
    assert.equal(res.status, 200)
    assert.match(
      res.headers.get("content-type") ?? "",
      /text\/event-stream/,
      "the studio that answers for the service speaks the stream of events",
    )

    const reader = res.body?.getReader()
    assert.ok(reader, "the stream of the steps has a body")
    const decoder = new TextDecoder()
    let text = ""
    while (!text.includes("data:")) {
      const chunk = await reader.read()
      if (chunk.done) break
      text += decoder.decode(chunk.value, { stream: true })
    }
    const data = text.split("\n").find((line) => line.startsWith("data:"))
    assert.ok(data, "the stream carries the record of the step")
    const record = JSON.parse(data!.slice("data:".length).trim()) as InjectionStepRecord
    assert.equal(record.session, "s1")
  } finally {
    controller.abort()
    await ui.close()
    rmSync(configDir, { recursive: true, force: true })
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test("the studio that answers for the service sends the record that appears on the disk", async () => {
  const configDir = makeConfigDir()
  const stateDir = makeStateDir()
  const historyDir = join(stateDir, "history")
  mkdirSync(historyDir, { recursive: true })
  const file = join(historyDir, "opencode__s1.jsonl")
  writeFileSync(file, `${JSON.stringify(recordOf("s1", 1))}\n`, "utf8")

  const ui = await startRizzstructionsUiServer({ configDir, port: 0, env: machineEnv(stateDir) })
  const controller = new AbortController()
  try {
    const res = await fetch(`${ui.url}/api/steps?program=opencode&session=s1&follow=true`, {
      signal: controller.signal,
    })
    assert.equal(res.status, 200)
    const reader = res.body?.getReader()
    assert.ok(reader, "the stream of the steps has a body")
    const decoder = new TextDecoder()
    let text = ""
    const readUntil = async (match: RegExp): Promise<void> => {
      while (!match.test(text)) {
        const chunk = await reader.read()
        if (chunk.done) return
        text += decoder.decode(chunk.value, { stream: true })
      }
    }

    await readUntil(/"seq":1/)
    // The record of the next step appears on the disk while the browser waits.
    appendFileSync(file, `${JSON.stringify(recordOf("s1", 2))}\n`, "utf8")
    await readUntil(/"seq":2/)

    const data = text.split("\n").filter((line) => line.startsWith("data:")).pop()
    assert.ok(data, "the stream carries the record that appeared on the disk")
    const record = JSON.parse(data!.slice("data:".length).trim()) as InjectionStepRecord
    assert.equal(record.seq, 2, "the record that appeared on the disk reaches the browser")
  } finally {
    controller.abort()
    await ui.close()
    rmSync(configDir, { recursive: true, force: true })
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test("the studio exits while a browser holds a stream of the steps open", async () => {
  const configDir = makeConfigDir()
  const stateDir = makeStateDir()
  const historyDir = join(stateDir, "history")
  mkdirSync(historyDir, { recursive: true })
  writeFileSync(join(historyDir, "opencode__s1.jsonl"), `${JSON.stringify(recordOf("s1", 1))}\n`, "utf8")

  const ui = await startRizzstructionsUiServer({ configDir, port: 0, env: machineEnv(stateDir) })
  const controller = new AbortController()
  try {
    const res = await fetch(`${ui.url}/api/steps?program=opencode&session=s1&follow=true`, {
      signal: controller.signal,
    })
    assert.equal(res.status, 200)
    const reader = res.body?.getReader()
    assert.ok(reader, "the stream of the steps has a body")
    await reader.read()

    // The studio is asked to stop while the browser holds the stream open.
    const ended = await Promise.race([
      ui.close().then(() => "closed"),
      new Promise((resolve) => setTimeout(() => resolve("still running"), 2000)),
    ])
    assert.equal(ended, "closed", "the studio exits even while a stream is open")
    await reader.read().catch(() => undefined)
  } finally {
    controller.abort()
    await ui.close()
    rmSync(configDir, { recursive: true, force: true })
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test("the view-only studio shows the telemetry and changes nothing", async () => {
  const configDir = makeConfigDir()
  const stateDir = makeStateDir()
  const historyDir = join(stateDir, "history")
  mkdirSync(historyDir, { recursive: true })
  writeFileSync(join(historyDir, "opencode__s1.jsonl"), `${JSON.stringify(recordOf("s1"))}\n`, "utf8")

  const ui = await startRizzstructionsUiServer({
    configDir,
    port: 0,
    viewOnly: true,
    env: machineEnv(stateDir),
  })
  try {
    const sessionsRes = await fetch(`${ui.url}/api/sessions`)
    assert.equal(sessionsRes.status, 200, "the telemetry is read-only and answers in the view-only mode")
    const summaries = (await sessionsRes.json()) as SessionSummary[]
    assert.equal(summaries.length, 1)

    const saveRes = await fetch(`${ui.url}/api/save`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": ui.token },
      body: JSON.stringify({ registry: REGISTRY }),
    })
    assert.equal(saveRes.status, 403, "the view-only studio changes nothing")
  } finally {
    await ui.close()
    rmSync(configDir, { recursive: true, force: true })
    rmSync(stateDir, { recursive: true, force: true })
  }
})
