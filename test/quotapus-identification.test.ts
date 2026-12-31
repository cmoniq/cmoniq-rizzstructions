/**
 * The identification of the session asks quotapus, the one process of the machine that
 * talks to a model. Proves SRQ-RIZ-042 (the answer comes only from quotapus) and
 * SRQ-RIZ-043 (without an answer the deterministic layers decide).
 *
 * The double of quotapus stands in for the service: it answers over real HTTP, it records
 * what it was asked and it fails the way quotapus fails.
 */

import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { OpenCodeProgramContext } from "@cmoniq/cmoniq-ide-adapter"
import {
  createProjectHandbooks,
  type TargetRegistry,
} from "../src/index.js"
import { attachDelivery } from "./host-doubles.js"
import { archiveOf } from "./log-archive.js"
import { FakeQuotapus } from "./quotapus-double.js"
import { attachRizzstructionsProgram, startServiceHarness, type ServiceHarness } from "./service-harness.js"

/** The text of the transcript of the session: the rules travel with it. */
function said(transcript: Array<{ type: string; text: string }>): string {
  return transcript.map((entry) => entry.text).join("\n")
}

/**
 * A registry with a project handbook that no signal of the request names, and a domain
 * that the request names: the deterministic layers decide for the domain, the model is
 * asked for the project handbook.
 */
const REGISTRY: TargetRegistry = {
  general: {
    description: "Global rules.",
  },
  targets: {
    board: {
      description: "The remote server.",
      rules: "targets/board/AGENTS.md", rulesBrief: "Brief rules (targets/board/AGENTS.md)", rulesNudge: "Nudge rules (targets/board/AGENTS.md)",
      match: { hosts: ["192.0.2.10"] },
    },
  },
  domains: {
    "web-design": {
      description: "The craft of a web interface.",
      rules: "domains/web-design/AGENTS.md", rulesBrief: "Brief rules (domains/web-design/AGENTS.md)", rulesNudge: "Nudge rules (domains/web-design/AGENTS.md)",
      match: { keywords: ["web design", "css layout"] },
    },
  },
}

/** The files of the registry on the disk of the test. */
const FILES: Record<string, string> = {
  "targets/board/AGENTS.md": "# Board rules",
  "domains/web-design/AGENTS.md": "# Web design rules",
}

/** The request of the session: it names the domain, it names no project handbook. */
const REQUEST = "fix web design and css layout"

/** What the harness of the tests holds. */
interface Harness {
  hooks: Record<string, Array<(ev: any) => Promise<void> | void>>
  /** The transcript of the session: the rules travel with it. */
  transcript: Array<{ type: string; text: string }>
  status: Map<string, any>
  service: ServiceHarness
  dir: string
  quotapus: FakeQuotapus
  /** Run every hook of a moment of the session, in the order the plugins registered them. */
  run(name: string, event: any): Promise<void>
  /** Let go of the client of the service. */
  stop(): void
}

/**
 * Start the adapter with the double of quotapus behind it.
 *
 * The address of quotapus can be one that answers nothing: a test of a failure needs
 * a quotapus that is not there.
 */
async function startHarness(
  options: { answer?: string; endpoint?: string } = {},
): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), "rizz-quotapus-"))
  for (const [name, content] of Object.entries(FILES)) {
    const path = join(dir, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  writeFileSync(join(dir, "targets.json"), JSON.stringify(REGISTRY, null, 2))

  const hooks: Record<string, Array<(ev: any) => Promise<void> | void>> = {}
  const status = new Map<string, any>()
  const transcript: Array<{ type: string; text: string }> = []

  const ctx = {
    session: {
      synthetic: async ({ text }: { sessionID: string; text: string }) => {
        transcript.push({ type: "synthetic", text })
      },
      hook(name: string, cb: (ev: any) => unknown) {
        ;(hooks[`session:${name}`] ??= []).push(cb as any)
      },
    },
    tool: {
      transform: async () => {},
      hook(name: string, cb: (ev: any) => unknown) {
        ;(hooks[`tool:${name}`] ??= []).push(cb as any)
      },
    },
  } as unknown as OpenCodeProgramContext

  const quotapus = await FakeQuotapus.start(options.answer ?? '{"target":"board","confidence":0.9}')
  // The model access belongs to the service: the adapter asks the service, the service asks
  // quotapus.
  const service = await startServiceHarness(dir, "opencode", {
    modelEndpoint: options.endpoint ?? quotapus.address,
  })
  const delivery = createProjectHandbooks({
    configDir: dir,
    serviceUrl: service.url,
    logDir: dir,
    publishStatus: (sid, patch) => {
      status.set(sid, { ...(status.get(sid) ?? {}), ...patch })
    },
    readStatus: (sid) => status.get(sid) ?? {},
  })
  attachDelivery(ctx, delivery)

  // The tool of the interface writes the prompts of the session into the transcript.
  const client = await attachRizzstructionsProgram(ctx, {
    configDir: dir,
    serviceUrl: service.url,
    logDir: dir,
  })

  return {
    hooks,
    transcript,
    status,
    service,
    dir,
    quotapus,
    async run(name, event) {
      for (const hook of hooks[name] ?? []) await hook(event)
    },
    stop: () => client.detach(),
  }
}

/** The log of the adapter: the evidence of what it did and why. */
function readLog(dir: string): string {
  return archiveOf(dir)
}

test("the identification of the session asks quotapus with the name of the tool and the alias", async () => {
  const h = await startHarness()
  try {
    await h.run("session:prompt", { sessionID: "s1", prompt: { text: REQUEST } })
    await h.run("session:context", { sessionID: "s1", system: [] })

    assert.equal(h.quotapus.requests.length, 1)
    const request = h.quotapus.requests[0]
    assert.equal(request.path, "/v1/chat/completions")
    assert.equal(request.caller, "rizzstructions")
    assert.equal(request.model, "minimax-m3.1-flash")
    // The tool names itself and no key travels with the call: quotapus holds the key.
    assert.equal(request.authorization, undefined)
    assert.ok((request.prompt ?? "").length > 0)
  } finally {
    await h.quotapus.stop()
    await h.service.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})

test("WF-RIZ-05: the answer of quotapus decides the project handbook of the session", async () => {
  const h = await startHarness({ answer: '{"target":"board","confidence":0.9}' })
  try {
    await h.run("session:prompt", { sessionID: "s1", prompt: { text: REQUEST } })
    await h.run("session:context", { sessionID: "s1", system: [] })

    assert.equal(h.status.get("s1").target.id, "board")
    assert.equal(h.status.get("s1").target.derived, true)
    assert.match(said(h.transcript), /# Board rules/)
    const log = readLog(h.dir)
    assert.match(log, /event=rizzstructions\.derive\.answered session_id=s1 layer=llm target=board/)
    assert.match(log, /event=rizzstructions\.set\.derived layer=llm session_id=s1 target=board/)
  } finally {
    await h.quotapus.stop()
    await h.service.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})

test("a reached limit of the subscription fails open and the deterministic layers decide", async () => {
  const h = await startHarness()
  try {
    h.quotapus.fail({ kind: "limit_reached", resetAt: "2026-12-05T19:00:00.000Z" })
    await h.run("session:prompt", { sessionID: "s1", prompt: { text: REQUEST } })
    await h.run("session:context", { sessionID: "s1", system: [] })

    // The reason of the missing answer is named.
    const log = readLog(h.dir)
    assert.match(
      log,
      /event=rizzstructions\.derive\.failed session_id=s1 reason="the model access of this machine answered no: the subscription limit is reached \(it resets at 2026-12-05T19:00:00\.000Z\)"/,
    )

    // The model decides nothing, and the session waits on the layer that can decide.
    assert.equal(h.status.get("s1").target.id, "general")
    assert.equal(h.status.get("s1").target.derived, false)
    assert.deepEqual(h.status.get("s1").target.domains, [{ id: "web-design", source: "match" }])
    // The deterministic layer puts the craft of the domain on: its rules travel with the
    // transcript of the turn that follows.
    await h.run("session:prompt", { sessionID: "s1", prompt: { text: REQUEST } })
    assert.match(said(h.transcript), /# Web design rules/)
  } finally {
    await h.quotapus.stop()
    await h.service.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})

test("a gateway that cannot be reached fails open and the deterministic layers decide", async () => {
  const h = await startHarness({ endpoint: "http://127.0.0.1:1" })
  try {
    await h.run("session:prompt", { sessionID: "s1", prompt: { text: REQUEST } })
    await h.run("session:context", { sessionID: "s1", system: [] })

    const log = readLog(h.dir)
    assert.match(
      log,
      /event=rizzstructions\.derive\.failed session_id=s1 reason="the model access of this machine answered no: the model gateway cannot be reached"/,
    )

    assert.equal(h.status.get("s1").target.id, "general")
    assert.equal(h.status.get("s1").target.derived, false)
    assert.deepEqual(h.status.get("s1").target.domains, [{ id: "web-design", source: "match" }])
    // The deterministic layer puts the craft of the domain on: its rules travel with the
    // transcript of the turn that follows.
    await h.run("session:prompt", { sessionID: "s1", prompt: { text: REQUEST } })
    assert.match(said(h.transcript), /# Web design rules/)
  } finally {
    await h.quotapus.stop()
    await h.service.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})

test("a bad answer of the model provider fails open and the deterministic layers decide", async () => {
  const h = await startHarness()
  try {
    h.quotapus.fail({ kind: "bad_upstream_answer" })
    await h.run("session:prompt", { sessionID: "s1", prompt: { text: REQUEST } })
    await h.run("session:context", { sessionID: "s1", system: [] })

    const log = readLog(h.dir)
    assert.match(
      log,
      /event=rizzstructions\.derive\.failed session_id=s1 reason="the model access of this machine answered no: the answer of the model provider follows no protocol"/,
    )

    assert.equal(h.status.get("s1").target.id, "general")
    assert.equal(h.status.get("s1").target.derived, false)
    assert.deepEqual(h.status.get("s1").target.domains, [{ id: "web-design", source: "match" }])
    // The deterministic layer puts the craft of the domain on: its rules travel with the
    // transcript of the turn that follows.
    await h.run("session:prompt", { sessionID: "s1", prompt: { text: REQUEST } })
    assert.match(said(h.transcript), /# Web design rules/)
  } finally {
    await h.quotapus.stop()
    await h.service.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})
