import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { translateOpenCodePayload, type Action, type Event, type Tool } from "@cmoniq/cmoniq-ide-adapter"
import { createProjectHandbooksTool } from "../src/index.js"
import { FakeQuotapus } from "./quotapus-double.js"
import { startServiceHarness } from "./service-harness.js"

/**
 * The origin of the prompt decides what the delivery of the project handbooks hears
 * (SRQ-AIA-016): the work of the developer is the prompt whose origin is `user`, a prompt a
 * program sent and a prompt whose marks name no origin say nothing about that work. These
 * tests drive the route the machine installs and read the file the badge of the host reads.
 */

/** The registry of the targets: every handbook is found by the host of its machine. */
const REGISTRY = {
  general: { description: "Global rules." },
  targets: {
    board: {
      description: "Homelab board `homelab-host` (192.0.2.10).",
      rules: "targets/board/AGENTS.md",
      match: { hosts: ["192.0.2.10"] },
    },
    specs: {
      description: "The machine of the specifications (192.0.2.11).",
      rules: "targets/specs/AGENTS.md",
      match: { hosts: ["192.0.2.11"] },
    },
  },
}

/** The session of the tests, the prompt of the developer and the prompt of a program. */
const SESSION_ID = "session-of-the-origin"
const PROMPT_OF_THE_DEVELOPER = "check ssh on 192.0.2.10"
const PROMPT_OF_A_PROGRAM = "check ssh on 192.0.2.11"

/** The payload of the prompt hook of OpenCode, with the metadata the marks come from. */
function promptPayload(metadata: Record<string, unknown>, text: string): unknown {
  const payload = { sessionID: SESSION_ID, messageID: "msg-of-the-origin", prompt: { text }, metadata }
  return { kind: "prompt", payload }
}

/** The event of the interface for the payload of a prompt of OpenCode. */
function eventOf(payload: unknown): Event {
  const translation = translateOpenCodePayload(payload)
  if (!translation.ok) throw new Error(`the payload gives no event: ${translation.missingField}`)
  if (!translation.event) throw new Error("the payload gives no event")
  return translation.event
}

/** The origin the interface names for the payload of a prompt. */
function originOf(event: Event): string | undefined {
  return event.kind === "prompt" ? event.origin : undefined
}

/** Runs a piece of work with the environment of the machine set to a sandbox of the test. */
async function withEnv<T>(values: Record<string, string>, run: () => Promise<T>): Promise<T> {
  const before = new Map<string, string | undefined>()
  for (const [key, value] of Object.entries(values)) {
    before.set(key, process.env[key])
    process.env[key] = value
  }
  try {
    return await run()
  } finally {
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

/** The state of the session in the file the badge of the host reads. */
function readTargetState(stateHome: string): { id?: string; lastPrompt?: string } {
  const status = JSON.parse(
    readFileSync(join(stateHome, "opencode", "harness", `${SESSION_ID}.json`), "utf8"),
  ) as { target?: { id?: string; lastPrompt?: string } }
  return status.target ?? {}
}

/** The text the tool says about the handbook it found. */
function saidText(actions: readonly Action[]): string {
  const said = actions.find((action) => action.kind === "say")
  return said?.kind === "say" ? said.text : ""
}

/**
 * Runs a piece of work with the machine of the test: the playbook of the targets, the service
 * that identifies the work and the tool of the project handbooks.
 */
async function withHandbooks(run: (tool: Tool, stateHome: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "rizz-handbooks-origin-"))
  const quotapus = await FakeQuotapus.start()
  try {
    const stateHome = join(dir, "state")
    const playbook = join(dir, "playbook")
    for (const set of ["board", "specs"]) {
      mkdirSync(join(playbook, "targets", set), { recursive: true })
      writeFileSync(join(playbook, "targets", set, "AGENTS.md"), `# The rules of ${set}`)
    }
    writeFileSync(join(playbook, "targets.json"), JSON.stringify(REGISTRY, null, 2))

    const service = await startServiceHarness(playbook, "opencode", { modelEndpoint: quotapus.address })
    try {
      await withEnv(
        {
          XDG_STATE_HOME: stateHome,
          RIZZSTRUCTIONS_STATE_DIR: join(dir, "tool-state"),
          RIZZSTRUCTIONS_CONFIG_DIR: playbook,
          RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
          RIZZSTRUCTIONS_SERVICE_URL: service.url,
        },
        async () => {
          await run(createProjectHandbooksTool(), stateHome)
        },
      )
    } finally {
      await service.close()
    }
  } finally {
    await quotapus.stop()
    rmSync(dir, { recursive: true, force: true })
  }
}

test("a prompt of the developer loads the project handbook of the work", async () => {
  await withHandbooks(async (tool, stateHome) => {
    const event = eventOf(promptPayload({ origin: "user" }, PROMPT_OF_THE_DEVELOPER))
    // The interface names the origin of the prompt of the developer.
    assert.equal(originOf(event), "user")

    const actions = await tool.handle(event)

    // The tool speaks the handbook it found, and the handbook is in the file the badge reads.
    assert.match(saidText(actions), /Project handbook loaded: board\./)
    assert.equal(readTargetState(stateHome).id, "board")
  })
})

test("a prompt of a program keeps the project handbook of the session where it is", async () => {
  await withHandbooks(async (tool, stateHome) => {
    await tool.handle(eventOf(promptPayload({ origin: "user" }, PROMPT_OF_THE_DEVELOPER)))
    assert.equal(readTargetState(stateHome).id, "board")

    // The program sends the prompt of its own work, and the interface names the origin: the
    // mark of the origin and the mark of the harness are the two ways of saying it.
    for (const metadata of [{ origin: "program" }, { harness: "spec-mirror-freshness" }]) {
      const event = eventOf(promptPayload(metadata, PROMPT_OF_A_PROGRAM))
      assert.equal(originOf(event), "program")
      const actions = await tool.handle(event)

      // The tool says nothing: the prompt of a program is not the work of the developer.
      assert.deepEqual(actions, [])
      // The handbook of the session is where it was, and the request of the session is the one
      // of the developer.
      const target = readTargetState(stateHome)
      assert.equal(target.id, "board")
      assert.equal(target.lastPrompt, PROMPT_OF_THE_DEVELOPER)
    }
  })
})

test("a prompt whose marks name no origin keeps the project handbook of the session where it is", async () => {
  await withHandbooks(async (tool, stateHome) => {
    await tool.handle(eventOf(promptPayload({ origin: "user" }, PROMPT_OF_THE_DEVELOPER)))
    assert.equal(readTargetState(stateHome).id, "board")

    // No mark names the developer, or the mark of a program and the mark of the developer are
    // on one prompt: the interface names no origin, and the prompt may be the one of a program.
    for (const metadata of [{}, { origin: "user", harness: "spec-mirror-freshness" }]) {
      const event = eventOf(promptPayload(metadata, PROMPT_OF_A_PROGRAM))
      assert.equal(originOf(event), "unknown")
      const actions = await tool.handle(event)

      // The tool says nothing, and the session keeps the handbook and the request it has.
      assert.deepEqual(actions, [])
      const target = readTargetState(stateHome)
      assert.equal(target.id, "board")
      assert.equal(target.lastPrompt, PROMPT_OF_THE_DEVELOPER)
    }
  })
})

test("the request of the session is the prompt of the developer, not the prompt whose marks disagree", async () => {
  await withHandbooks(async (tool, stateHome) => {
    // The prompt whose marks disagree comes first: it does not classify the work.
    await tool.handle(
      eventOf(promptPayload({ origin: "user", harness: "spec-mirror-freshness" }, PROMPT_OF_A_PROGRAM)),
    )

    // The prompt of the developer classifies the work.
    const actions = await tool.handle(eventOf(promptPayload({ origin: "user" }, PROMPT_OF_THE_DEVELOPER)))
    assert.match(saidText(actions), /Project handbook loaded: board\./)
    assert.equal(readTargetState(stateHome).id, "board")
  })
})
