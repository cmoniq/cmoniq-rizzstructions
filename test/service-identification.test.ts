import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  startRizzstructionsService,
  type IdentificationOutcome,
  type RizzstructionsService,
  type ServiceEventAnswer,
  type ServiceEventRequest,
  type TargetRegistry,
} from "../src/index.js"
import { FakeQuotapus } from "./quotapus-double.js"

/**
 * The identification of the work belongs to the service: the layers that decide are the ones
 * of the registry, and the model is asked only when the deterministic signals do not decide.
 *
 * The tests are hermetic: a registry of the test, a double of quotapus that answers over
 * real HTTP and records what it was asked. No real model is called and no key is used.
 * Proves TST-RIZ-039 — the system requirement whose proof this suite carries.
 */

/**
 * A registry with one project handbook that a host signal and a keyword name, and one
 * conditional instruction of that project handbook.
 *
 * The keyword alone does not decide: one keyword scores below the threshold of the
 * deterministic layer, so the work of the test is the work that only the model can place.
 */
const REGISTRY: TargetRegistry = {
  general: { description: "Global rules." },
  targets: {
    board: {
      description: "The remote server of the company.",
      scopes: {
        develop: {
          match: { hosts: ["192.0.2.10"], keywords: ["targets.json"] },
          conditionalInstructions: [
            {
              id: "board-reminder",
              label: "board reminder",
              on: "prompt",
              priority: "normal",
              trigger: { when: { promptMatches: "remote server" }, followUpAction: "Work the way of working of the remote server." },
              forms: { full: "The remote server has its own way of working.", brief: "The remote server has its own way of working.", nudge: "The remote server has its own way of working." },
            },
          ],
        },
      },
    },
  },
}

/** The work that no signal of the registry names: only the model can name its target. */
const WORK = "please change the targets.json of the machine"

/** The channels a program that carries everything declares. */

/** A config dir with the registry of the test. */
function makeConfigDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "rizz-identification-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(REGISTRY, null, 2))
  return dir
}

/**
 * Start a service that announces nothing: the tests know its url.
 *
 * A service that names no address of the gateway has no model at all: the tests that want a
 * model name the double of quotapus, and the tests that want none get an environment in
 * which the gateway is not configured — the machine of the test is not the machine of the developer.
 */
async function startService(
  configDir: string,
  modelEndpoint?: string,
): Promise<RizzstructionsService> {
  return startRizzstructionsService({
    configDir,
    port: 0,
    announce: false,
    ...(modelEndpoint ? { modelEndpoint } : {}),
    env: {
      ...process.env,
      SQUIRRELEVANT_ENDPOINT: "",
    },
  })
}

/** Ask the service which project handbook fits a piece of work. */
async function identify(
  service: RizzstructionsService,
  body: Record<string, unknown>,
): Promise<IdentificationOutcome> {
  const res = await fetch(`${service.url}/identify`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  assert.equal(res.status, 200)
  return (await res.json()) as IdentificationOutcome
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

/** Publish the state of a session — the reading of the request contract among it. */
async function publish(service: RizzstructionsService, publication: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${service.url}/state`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(publication),
  })
  assert.equal(res.status, 200)
}

test("the deterministic signals decide the project handbook without a model", async () => {
  const configDir = makeConfigDir()
  const service = await startService(configDir)
  try {
    const answer = await identify(service, {
      program: "claude-code",
      session: "s1",
      workText: "check the machine on 192.0.2.10",
    })

    assert.equal(answer.ok, true)
    if (!answer.ok) return
    assert.equal(answer.identification.target, "board")
    assert.equal(answer.identification.layer, "deterministic")
  } finally {
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("the model is asked when the signals do not decide, and its answer names the target", async () => {
  const configDir = makeConfigDir()
  const quotapus = await FakeQuotapus.start('{"target":"board","confidence":0.9}')
  const service = await startService(configDir, quotapus.address)
  try {
    const answer = await identify(service, {
      program: "claude-code",
      session: "s1",
      workText: WORK,
    })

    assert.equal(answer.ok, true)
    if (!answer.ok) return
    assert.equal(answer.identification.target, "board")
    assert.equal(answer.identification.layer, "llm")

    // The model of the machine is the one that is asked: the tool and the purpose of the
    // rizzstructions, and the work itself in the prompt.
    assert.equal(quotapus.requests.length, 1)
    const request = quotapus.requests[0]
    assert.equal(request.caller, "rizzstructions")
    assert.equal(request.model, "minimax-m3.1-flash")
    assert.ok(request.prompt?.includes(WORK))
  } finally {
    await quotapus.stop()
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("the model is asked once per prompt and its answer is kept for the session", async () => {
  const configDir = makeConfigDir()
  const quotapus = await FakeQuotapus.start('{"target":"board","confidence":0.9}')
  const service = await startService(configDir, quotapus.address)
  try {
    const first = await identify(service, { program: "claude-code", session: "s1", workText: WORK })
    const second = await identify(service, { program: "claude-code", session: "s1", workText: WORK })

    assert.deepEqual(second, first)
    assert.equal(quotapus.requests.length, 1)

    // The moment of the prompt asks the same question of the same session.
    await ask(service, {
      program: "claude-code",
      session: "s1",
      moments: ["prompt"],
      configDir,
      overrides: { prompt: WORK },
    })
    assert.equal(quotapus.requests.length, 1)
  } finally {
    await quotapus.stop()
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("without a model the signals decide alone, and the service says that the model is missing", async () => {
  const configDir = makeConfigDir()
  const service = await startService(configDir)
  try {
    const answer = await identify(service, {
      program: "claude-code",
      session: "s1",
      workText: WORK,
    })

    assert.equal(answer.ok, false)
    if (answer.ok) return
    assert.equal(answer.error.kind, "model-unavailable")
    assert.ok(answer.error.message.length > 0)

    // The agent and the developer hear which instruction is missing and why.
    const event = await ask(service, {
      program: "claude-code",
      session: "s2",
      moments: ["prompt"],
      configDir,
      overrides: { prompt: WORK },
    })
    const missing = event.missing.find((entry) => entry.reason === "model-unavailable")
    assert.ok(missing)
    assert.equal(missing?.owner, "rizzstructions")
  } finally {
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("the reading of the request contract is an input of the question", async () => {
  const configDir = makeConfigDir()
  const quotapus = await FakeQuotapus.start('{"target":"board","confidence":0.9}')
  const service = await startService(configDir, quotapus.address)
  try {
    await publish(service, {
      program: "claude-code",
      session: "s1",
      namespace: "contract",
      value: {
        phase: "validated",
        isChatOnly: false,
        requests: [{ meaning: "the skills of the registry", outcome: "completed", thread: ["r1"] }],
        settled: [],
      },
    })

    await identify(service, { program: "claude-code", session: "s1", workText: WORK })

    assert.equal(quotapus.requests.length, 1)
    assert.ok(quotapus.requests[0]?.prompt?.includes("the skills of the registry"))
  } finally {
    await quotapus.stop()
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("a program that publishes nothing gets the instructions of the identified project handbook", async () => {
  const configDir = makeConfigDir()
  const quotapus = await FakeQuotapus.start('{"target":"board","confidence":0.9}')
  const service = await startService(configDir, quotapus.address)
  try {
    const answer = await ask(service, {
      program: "claude-code",
      session: "s1",
      moments: ["prompt"],
      configDir,
      overrides: { prompt: "the remote server of the company is down" },
    })

    // The instruction of the project handbook speaks, although the program published nothing.
    const delivery = answer.deliveries.find((entry) => entry.id === "board:board-reminder")
    assert.ok(delivery)
    assert.equal(delivery?.form, "full")
    assert.equal(delivery?.scope, "target:board")
    assert.ok(delivery?.text.includes("The remote server has its own way of working."))
  } finally {
    await quotapus.stop()
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("a tool event never asks the model", async () => {
  const configDir = makeConfigDir()
  const quotapus = await FakeQuotapus.start('{"target":"board","confidence":0.9}')
  const service = await startService(configDir, quotapus.address)
  try {
    const answer = await ask(service, {
      program: "claude-code",
      session: "s1",
      moments: ["pre-tool"],
      configDir,
      overrides: { tool: "edit", path: "src/core.ts" },
    })

    assert.equal(quotapus.requests.length, 0)
    assert.equal(answer.missing.filter((entry) => entry.reason === "model-unavailable").length, 0)
  } finally {
    await quotapus.stop()
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("identifyForMoments accumulates prior prompts and written paths while excluding read-only paths", async () => {
  const configDir = makeConfigDir()
  const quotapus = await FakeQuotapus.start('{"target":"board","confidence":0.9}')
  const service = await startService(configDir, quotapus.address)
  try {
    // First prompt fails open so the session stays undecided, while recording the prompt in the rolling digest.
    quotapus.fail({ kind: "upstream_unreachable" })
    await ask(service, {
      program: "claude-code",
      session: "s-digest",
      moments: ["prompt"],
      configDir,
      overrides: { prompt: "first prompt about the service" },
    })
    await ask(service, {
      program: "claude-code",
      session: "s-digest",
      moments: ["post-tool"],
      configDir,
      overrides: { tool: "read_file", path: "other-repo/ignored-read.ts" },
    })
    await ask(service, {
      program: "claude-code",
      session: "s-digest",
      moments: ["post-tool"],
      configDir,
      overrides: { tool: "edit_file", path: "src/written-target.ts" },
    })
    quotapus.answer('{"target":"board","confidence":0.9}')
    await ask(service, {
      program: "claude-code",
      session: "s-digest",
      moments: ["prompt"],
      configDir,
      overrides: { prompt: "follow-up question without naming any project" },
    })

    assert.equal(quotapus.requests.length, 2)
    const secondPrompt = quotapus.requests[1]?.prompt ?? ""
    assert.ok(secondPrompt.includes("first prompt about the service"), secondPrompt)
    assert.ok(secondPrompt.includes("follow-up question without naming any project"), secondPrompt)
    assert.ok(secondPrompt.includes("src/written-target.ts"), secondPrompt)
    assert.equal(secondPrompt.includes("other-repo/ignored-read.ts"), false)
  } finally {
    await quotapus.stop()
    await service.close()
    rmSync(configDir, { recursive: true, force: true })
  }
})
