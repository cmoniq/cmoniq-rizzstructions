import { sortDeliveries } from "../src/service/delivery.js"
import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { installFixtureContributionDeck } from "./contribution-companion-fixture.js"
import {
  claimStartLock,
  clearServiceAddress,
  readServiceAddress,
  releaseStartLock,
  resolveNodeInterpreter,
  serviceStartLockPath,
  startRizzstructionsService,
  startServiceOnDemand,
  type RizzstructionsService,
  type ServiceEventAnswer,
  type ServiceEventRequest,
  type StatePublication,
  type TargetRegistry,
  writeServiceAddress,
} from "../src/index.js"

/**
 * The service of the machine: the state the programs publish, the moments they tell it about
 * and the instructions that are due.
 *
 * The registry holds one general reminder, so that the deterministic part of the answer has
 * something to say.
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

/** The state of the contract namespace that switches the opening instruction on. */
const CONTRACT_STATE = {
  phase: "working",
  isChatOnly: false,
  requests: [
    { meaning: "the skills in the registry", outcome: "in progress", thread: ["r1"] },
  ],
  activeRequests: [{ meaning: "the skills in the registry", phase: "working" }],
  settled: [],
}

/** The channels a program that carries everything declares. */

/** A config dir with the registry of the rules. */
function makeConfigDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "rizz-service-config-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(REGISTRY, null, 2))
  return dir
}

/** Start a service that announces nothing: the tests know its url. */
async function startService(
  configDir: string,
  options: { withRattorney?: boolean } = {},
): Promise<RizzstructionsService & { readonly fixtureCardDigest?: string }> {
  const toolsFile = join(configDir, "cmoniq-tools.json")
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    XDG_CONFIG_HOME: join(configDir, "xdg-config"),
    CMONIQ_TOOLS_FILE: toolsFile,
    RIZZSTRUCTIONS_CONFIG_DIR: join(configDir, "playbook"),
  }
  let fixtureCardDigest: string | undefined
  if (options.withRattorney !== false) {
    writeFileSync(
      toolsFile,
      JSON.stringify({ version: 1, tools: { rattorney: { package: "@cmoniq/cmoniq-rattorney" } } }),
    )
    const compiled = installFixtureContributionDeck(env, {
      tool: "beacon",
      files: { "files/card.md": "Active work: {{summary}}." },
      contributions: [
        {
          id: "session-card",
          label: "active session card",
          wireId: "accountability-card",
          on: ["prompt"],
          priority: "high",
          cadence: "per-turn",
          factKeys: ["summary"],
          forms: {
            fullFile: "files/card.md",
            brief: "Active work: {{summary}}.",
            nudge: "Active: {{summary}}.",
          },
        },
      ],
    })
    fixtureCardDigest = compiled.get("beacon/session-card")?.digest
  }
  const service = await startRizzstructionsService({ configDir, port: 0, announce: false, env })
  return Object.assign(service, { fixtureCardDigest })
}

/** Publish the state of a session. */
async function publish(service: RizzstructionsService, publication: StatePublication | Record<string, unknown>): Promise<void> {
  const res = await fetch(`${service.url}/state`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(publication),
  })
  assert.equal(res.status, 200)
}

/** Tell the service about a moment of a session and read its answer. */
async function ask(
  service: RizzstructionsService,
  request: ServiceEventRequest,
): Promise<ServiceEventAnswer> {
  const res = await fetch(`${service.url}/event`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  })
  assert.equal(res.status, 200)
  return (await res.json()) as ServiceEventAnswer
}

/** The ids of the instructions that are due. */
function idsOf(answer: ServiceEventAnswer): string[] {
  return answer.deliveries.map((delivery) => delivery.id)
}

test("the state a program publishes switches its instruction on", async () => {
  const configDir = makeConfigDir()
  const service = await startService(configDir)
  try {
    const request: ServiceEventRequest = {
      program: "claude-code",
      session: "s1",
      moments: ["prompt"],
      configDir,
    }

    // Without the state the card has nothing to say.
    const before = await ask(service, request)
    assert.ok(!idsOf(before).includes("accountability-card"))

    await publish(service, {
      program: "claude-code",
      session: "s1",
      contribute: {
        owner: "beacon",
        id: "session-card",
        revision: 1,
        contract: 1,
        content: { ref: "beacon/session-card", digest: service.fixtureCardDigest! },
        facts: { summary: "the skills in the registry" },
        observedAt: new Date().toISOString(),
      },
    })

    const after = await ask(service, request)
    const card = after.deliveries.find((delivery) => delivery.id === "accountability-card")
    assert.ok(card, "the card is due")
    assert.match(card.text, /the skills in the registry/)
    assert.equal(card.owner, "beacon")
  } finally {
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("the service keeps the sessions of the programs apart", async () => {
  const configDir = makeConfigDir()
  const service = await startService(configDir)
  try {
    await publish(service, {
      program: "claude-code",
      session: "s1",
      namespace: "contract",
      value: CONTRACT_STATE,
    })

    const other = await ask(service, {
      program: "antigravity",
      session: "s1",
      moments: ["prompt"],
      configDir,
    })
    assert.ok(!idsOf(other).includes("accountability-card"))

    const otherSession = await ask(service, {
      program: "claude-code",
      session: "s2",
      moments: ["prompt"],
      configDir,
    })
    assert.ok(!idsOf(otherSession).includes("accountability-card"))
  } finally {
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("nothing is registered across the processes: the state is the only switch", async () => {
  const configDir = makeConfigDir()
  const first = await startService(configDir)
  const second = await startService(configDir)
  try {
    await publish(first, {
      program: "claude-code",
      session: "s1",
      namespace: "contract",
      value: CONTRACT_STATE,
    })

    const answer = await ask(second, {
      program: "claude-code",
      session: "s1",
      moments: ["prompt"],
      configDir,
    })
    // The other service knows nothing of the publication: the instruction stays off until the
    // program publishes its state again.
    assert.ok(!idsOf(answer).includes("accountability-card"))
  } finally {
    await first.close()
    await second.close()
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("a failure a publisher reports is kept as an error", async () => {
  const configDir = makeConfigDir()
  const service = await startService(configDir)
  try {
    await publish(service, {
      program: "claude-code",
      session: "s1",
      namespace: "contract",
      value: { error: "the remote server is unreachable" },
    })

    const answer = await ask(service, {
      program: "claude-code",
      session: "s1",
      moments: ["prompt"],
      configDir,
    })
    const failure = answer.missing.find((report) => report.reason === "published-error")
    assert.ok(failure, "the failure is reported")
    assert.match(failure.detail, /the remote server is unreachable/)
  } finally {
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("the deterministic instructions of the registry are due as well", async () => {
  const configDir = makeConfigDir()
  const service = await startService(configDir)
  try {
    const answer = await ask(service, {
      program: "claude-code",
      session: "s1",
      moments: ["prompt"],
      configDir,
    })
    const reminder = answer.deliveries.find((delivery) => delivery.id === "reminder:precise")
    assert.ok(reminder, "the general reminder is due")
    assert.equal(reminder.form, "full")
    assert.match(reminder.text, /PRECISE CHANGES/)
  } finally {
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("the service carries every prompt into the transcript of the session", async () => {
  const configDir = makeConfigDir()
  const service = await startService(configDir)
  try {
    const answer = await ask(service, {
      program: "claude-code",
      session: "s1",
      moments: ["prompt"],
      configDir,
    })
    // One way out, one way in: the transcript of the session. Nothing is missing.
    assert.deepEqual(answer.missing, [])
    const reminder = answer.deliveries.find((delivery) => delivery.id === "reminder:precise")
    assert.ok(reminder, "the general reminder travels into the transcript")
    assert.match(reminder.text, /PRECISE CHANGES/)
  } finally {
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("the service answers its health and refuses what it cannot read", async () => {
  const configDir = makeConfigDir()
  const service = await startService(configDir)
  try {
    const health = await fetch(`${service.url}/healthz`)
    assert.equal(health.status, 200)
    const body = (await health.json()) as { ok: boolean; pid: number; sessions: number }
    assert.equal(body.ok, true)
    assert.equal(body.pid, process.pid)

    const broken = await fetch(`${service.url}/state`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "not JSON",
    })
    assert.equal(broken.status, 400)

    const unknown = await fetch(`${service.url}/nowhere`, { method: "POST", body: "{}" })
    assert.equal(unknown.status, 404)
  } finally {
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("a service that is displaced leaves the address of the newer service alone", () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-address-"))
  const env = { ...process.env, RIZZSTRUCTIONS_STATE_DIR: dir }
  try {
    writeServiceAddress({ url: "http://127.0.0.1:4711", pid: 4711, startedAt: "now" }, env)

    // A service that a newer one displaced stops: it must not take the address away.
    clearServiceAddress(env, 4712)
    assert.equal(readServiceAddress(env)?.pid, 4711)

    // The service that owns the address may remove it.
    clearServiceAddress(env, 4711)
    assert.equal(readServiceAddress(env), undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("only one client takes the turn to start the service", () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-lock-"))
  const lock = serviceStartLockPath({ RIZZSTRUCTIONS_STATE_DIR: dir })
  try {
    assert.equal(claimStartLock(lock), true)
    assert.equal(claimStartLock(lock), false)

    releaseStartLock(lock)
    assert.equal(claimStartLock(lock), true)

    // A lock that a client left behind is taken over when it is older than a start takes.
    releaseStartLock(lock)
    const old = new Date(Date.now() - 60_000)
    writeFileSync(lock, "4711")
    utimesSync(lock, old, old)
    assert.equal(claimStartLock(lock), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("resolveNodeInterpreter looks up node on PATH when the host binary is not node", () => {
  assert.equal(resolveNodeInterpreter({ PATH: "" }, "/custom/bin/node"), "/custom/bin/node")
  assert.equal(resolveNodeInterpreter({ PATH: "" }, "/workspace/.opencode/bin/opencode"), undefined)

  const resolved = resolveNodeInterpreter(process.env, "/workspace/.opencode/bin/opencode")
  assert.ok(resolved, "node is found on PATH")
  assert.match(resolved, /(?:^|[/\\])node(?:js|\.exe)?$/i)
})

test("startServiceOnDemand starts the service with node even when execPath is a non-node host binary", async () => {
  const configDir = makeConfigDir()
  const stateDir = mkdtempSync(join(tmpdir(), "rizz-autostart-"))
  const env = {
    ...process.env,
    RIZZSTRUCTIONS_CONFIG_DIR: configDir,
    RIZZSTRUCTIONS_STATE_DIR: stateDir,
  }
  try {
    const url = await startServiceOnDemand(env, "/workspace/.opencode/bin/opencode")
    assert.ok(url, "the service started and announced its url")
    const health = await fetch(`${url}/healthz`)
    assert.equal(health.status, 200)
  } finally {
    const address = readServiceAddress(env)
    if (address?.pid) {
      try {
        process.kill(address.pid, "SIGTERM")
      } catch {
        // Already stopped.
      }
    }
    rmSync(stateDir, { recursive: true, force: true })
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("a registry migration replaces old reminders in both warm and fresh sessions", async () => {
  const configDir = makeConfigDir()
  const service = await startService(configDir)
  try {
    const prompt = (session: string) => ask(service, { program: "codex", session, moments: ["prompt"], configDir })
    assert.ok((await prompt("warm")).deliveries.some(item => item.id === "reminder:precise"))
    writeFileSync(join(configDir, "targets.json"), JSON.stringify(REGISTRY).replace('"precise"', '"replacement"'))
    for (const session of ["warm", "fresh"]) {
      const ids = (await prompt(session)).deliveries.map(item => item.id)
      assert.ok(ids.includes("reminder:replacement"))
      assert.ok(!ids.includes("reminder:precise"))
    }
  } finally {
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("equal priority puts obligations before background and keeps the strongest duplicate", () => {
  const ids = ["reminder:general", "skill:write", "rule:target:a", "action"]
  const items = ids.map(id => ({ id, owner: "test", label: id, text: id, form: "brief" as const }))
  const result = sortDeliveries([...items, { ...items[3]!, form: "full" }])
  assert.deepEqual(result.map(item => item.id), ids.reverse())
  assert.equal(result[0]?.form, "full")
})
