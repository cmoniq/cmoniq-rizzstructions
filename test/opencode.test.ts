import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { OpenCodeProgramContext } from "@cmoniq/cmoniq-ide-adapter"
import {
  type RizzstructionsServiceState,
  type TargetRegistry,
} from "../src/index.js"
import { archiveOf } from "./log-archive.js"
import { attachRizzstructionsProgram, startServiceHarness, type ServiceHarness } from "./service-harness.js"

/**
 * Proves TST-RIZ-007, TST-RIZ-030 — the system requirements whose proof this suite carries.
 *
 * OpenCode is a client of the service: the service says what is due, the client writes it
 * into the channels of the host, and a service that cannot be reached is told to the agent
 * and to the developer without stopping anything.
 */

const REGISTRY: TargetRegistry = {
  general: {
    description: "Global rules.",
    alwaysSkills: [],
    reminders: [
      { id: "r1", title: "RULE ONE", enabled: true, forms: { full: "The long text of the rule.", brief: "The long text of the rule.", nudge: "The short text of the rule." } },
    ],
    conditionalInstructions: [
      {
        id: "hello",
        label: "hello",
        on: "prompt",
        forms: { full: "The instruction of the registry.", brief: "The instruction of the registry.", nudge: "The instruction of the registry." },
      },
    ],
  },
  targets: {},
}

/** The host of the test: the hooks and the transcript of the sessions. */
interface Host {
  ctx: OpenCodeProgramContext
  hooks: Record<string, ((ev: any) => Promise<void> | void)[]>
  synthetics: Array<{ sessionID: string; text: string }>
  injections: Array<{ sessionID: string; source: string; id: string }>
  statuses: RizzstructionsServiceState[]
}

function makeHost(): Host {
  const hooks: Record<string, ((ev: any) => Promise<void> | void)[]> = {}
  const synthetics: Array<{ sessionID: string; text: string }> = []
  const injections: Array<{ sessionID: string; source: string; id: string }> = []
  const statuses: RizzstructionsServiceState[] = []
  const ctx = {
    session: {
      hook(name: string, cb: (ev: any) => unknown) {
        ;(hooks[`session:${name}`] ??= []).push(cb as any)
      },
      synthetic: async (input: { sessionID: string; text: string }) => {
        synthetics.push(input)
      },
    },
    tool: {
      transform: async () => {},
      hook(name: string, cb: (ev: any) => unknown) {
        ;(hooks[`tool:${name}`] ??= []).push(cb as any)
      },
    },
  } as unknown as OpenCodeProgramContext
  return { ctx, hooks, synthetics, injections, statuses }
}

let turnCounter = 0

/** Say something in a session and let the model call happen. */
async function say(host: Host, sessionID: string, text: string): Promise<string[]> {
  const before = host.synthetics.length
  const messageID = `m${++turnCounter}`
  for (const hook of host.hooks["session:prompt"] ?? []) {
    await hook({ sessionID, messageID, prompt: { text } })
  }
  return host.synthetics.slice(before).map((entry) => entry.text)
}

test("the client writes the deliveries of the service into the transcript of the host", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-client-"))
  const logDir = mkdtempSync(join(tmpdir(), "rizz-client-log-"))
  const service: ServiceHarness = await startServiceHarness(dir)
  const host = makeHost()
  writeFileSync(join(dir, "targets.json"), JSON.stringify(REGISTRY, null, 2))
  try {
    const client = await attachRizzstructionsProgram(host.ctx, {
      configDir: dir,
      serviceUrl: service.url,
      logDir,
      publishStatus: (_sessionID, status) => host.statuses.push(status),
      publishInjection: (sessionID, source, id) => host.injections.push({ sessionID, source, id }),
    })

    const context = await say(host, "s1", "the work of the session")

    // The instruction of the registry comes with the transcript of the model call.
    assert.match(context.join("\n"), /The instruction of the registry\./)
    // The reminder of the registry travels with the transcript as well.
    assert.match(context.join("\n"), /The long text of the rule\./)
    // The developer sees what was injected.
    assert.equal(host.injections.length > 0, true)
    // The call is traced with the time it took.
    const trace = archiveOf(logDir)
    assert.match(trace, /event=rizzstructions\.ask\.answered/)
    assert.match(trace, /state=reachable/)
    assert.match(trace, /duration_ms=\d+/)

    client.detach()
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
    rmSync(logDir, { recursive: true, force: true })
  }
})

test("a service that cannot be reached tells the agent and the developer, and blocks nothing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-client-"))
  const host = makeHost()
  writeFileSync(join(dir, "targets.json"), JSON.stringify(REGISTRY, null, 2))
  try {
    const client = await attachRizzstructionsProgram(host.ctx, {
      configDir: dir,
      // The port 9 is the discard port: nothing answers there.
      serviceUrl: "http://127.0.0.1:9",
      publishStatus: (_sessionID, status) => host.statuses.push(status),
    })

    const context = await say(host, "s1", "the work of the session")

    // The agent hears what is missing.
    assert.match(context.join("\n"), /missing="service-unreachable"/)
    // The developer hears it too.
    assert.equal(host.statuses.at(-1)?.state, "unreachable")
    assert.deepEqual(host.statuses.at(-1)?.missing, ["service-unreachable"])
    // Nothing blocked: the session continues.
    assert.equal(host.hooks["session:prompt"]?.length, 1)

    client.detach()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the time the model call waits for the service is measured", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-client-"))
  const service: ServiceHarness = await startServiceHarness(dir)
  const host = makeHost()
  writeFileSync(join(dir, "targets.json"), JSON.stringify(REGISTRY, null, 2))
  try {
    const client = await attachRizzstructionsProgram(host.ctx, {
      configDir: dir,
      serviceUrl: service.url,
      publishStatus: (_sessionID, status) => host.statuses.push(status),
    })

    await say(host, "s1", "the work of the session")

    const waited = host.statuses.at(-1)?.waitMs
    assert.equal(typeof waited, "number")
    assert.equal((waited ?? -1) >= 0, true)

    client.detach()
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
