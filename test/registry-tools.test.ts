import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createProjectHandbooksTool, createRizzstructionsTool } from "../src/index.js"
import { FakeQuotapus } from "./quotapus-double.js"
import { startServiceHarness } from "./service-harness.js"

/**
 * The registry of the tools of the machine loads a tool without options: it names a factory,
 * not a configuration. These tests prove that both tools of rizzstructions work that way -
 * the playbook of the machine, the directory of the session and the file the badge of the host
 * reads are the defaults of the tools themselves.
 */

/** The registry of the targets: the remote server is found by the host of its machine. */
const REGISTRY = {
  general: { description: "Global rules." },
  targets: {
    board: {
      description: "Homelab board `homelab-host` (192.0.2.10).",
      rules: "targets/board/AGENTS.md",
      match: { hosts: ["192.0.2.10", "homelab-host"] },
    },
  },
}

/** The registry of the targets: the handbook of a repository is found by the repository. */
const REGISTRY_OF_REPOSITORIES = {
  general: { description: "Global rules." },
  targets: {
    specs: {
      description: "The specifications of Portal.",
      rules: "targets/specs/AGENTS.md",
      match: { repos: ["portal-specs"] },
    },
  },
}

/** Runs a piece of work with the environment of the machine set to a sandbox of the test. */
async function withEnv<T>(values: Record<string, string | undefined>, run: () => Promise<T>): Promise<T> {
  const before = new Map<string, string | undefined>()
  for (const [key, value] of Object.entries(values)) {
    before.set(key, process.env[key])
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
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

/** The file the badge of the host reads for a session. */
function statusFile(stateHome: string, sessionId: string): string {
  return join(stateHome, "opencode", "harness", `${sessionId}.json`)
}

test("the tool of rizzstructions works without an option and writes the state of the service where the badge reads it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-registry-rizzstructions-"))
  try {
    const stateHome = join(dir, "state")
    const playbook = join(dir, "playbook")
    mkdirSync(playbook, { recursive: true })
    writeFileSync(join(playbook, "targets.json"), JSON.stringify(REGISTRY, null, 2))

    const sessionId = "session-of-the-badge"
    // Another owner of the file wrote its part of it first.
    mkdirSync(join(stateHome, "opencode", "harness"), { recursive: true })
    writeFileSync(
      statusFile(stateHome, sessionId),
      `${JSON.stringify({ prompts: [], target: { id: "general" }, updated: 0 }, null, 2)}\n`,
      "utf8",
    )

    await withEnv(
      {
        XDG_STATE_HOME: stateHome,
        RIZZSTRUCTIONS_STATE_DIR: join(dir, "tool-state"),
        RIZZSTRUCTIONS_CONFIG_DIR: playbook,
        RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
        RIZZSTRUCTIONS_SERVICE_URL: undefined,
      },
      async () => {
        // Not one option: the tool takes the machine as it finds it.
        const tool = createRizzstructionsTool()
        await tool.handle({ kind: "prompt", ide: "opencode", sessionId, prompt: "what is due?", origin: "user", marks: [], ideDetails: {}, sources: {} })
      },
    )

    const raw = readFileSync(statusFile(stateHome, sessionId), "utf8")
    const status = JSON.parse(raw) as {
      service?: { state?: string; waitMs?: number; missing?: string[] }
      target?: { id?: string }
      updated?: number
    }
    // The state of the service is in the field the badge reads: the service is not there.
    assert.equal(status.service?.state, "unreachable")
    assert.equal(typeof status.service?.waitMs, "number")
    assert.deepEqual(status.service?.missing, ["service-unreachable"])
    // The part of the other owner of the file is still there.
    assert.equal(status.target?.id, "general")
    assert.equal(typeof status.updated, "number")
    // The format is the one of the harness: a JSON file, indented with two spaces.
    assert.match(raw, /^\{\n {2}"prompts": \[\]/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the tool of the project handbooks works without an option: it writes the handbook where the badge reads it and takes it back after a reload", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-registry-handbooks-"))
  const quotapus = await FakeQuotapus.start()
  try {
    const stateHome = join(dir, "state")
    const playbook = join(dir, "playbook")
    mkdirSync(join(playbook, "targets", "board"), { recursive: true })
    writeFileSync(join(playbook, "targets.json"), JSON.stringify(REGISTRY, null, 2))
    writeFileSync(join(playbook, "targets", "board", "AGENTS.md"), "# Board rules")

    const service = await startServiceHarness(playbook, "opencode", { modelEndpoint: quotapus.address })
    try {
      const sessionId = "session-of-the-handbook"
      await withEnv(
        {
          XDG_STATE_HOME: stateHome,
          RIZZSTRUCTIONS_STATE_DIR: join(dir, "tool-state"),
          RIZZSTRUCTIONS_CONFIG_DIR: playbook,
          RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
          RIZZSTRUCTIONS_SERVICE_URL: service.url,
        },
        async () => {
          // Not one option: the tool takes the machine as it finds it.
          const tool = createProjectHandbooksTool()
          const actions = await tool.handle({
            kind: "prompt",
            origin: "user",
            marks: [],
            ideDetails: {},
            sources: {},
            ide: "opencode",
            sessionId,
            prompt: "check ssh on 192.0.2.10",
          })

          // The tool speaks the handbook it found.
          const said = actions.find((action) => action.kind === "say")
          assert.match(String(said && "text" in said ? said.text : ""), /Project handbook loaded: board\./)
        },
      )

      // The handbook is in the file the badge reads, in the field the badge reads.
      const raw = readFileSync(statusFile(stateHome, sessionId), "utf8")
      const status = JSON.parse(raw) as {
        target?: { id?: string; handbooks?: string[]; derived?: boolean }
        injections?: Record<string, { source?: string; text?: string }>
      }
      assert.equal(status.target?.id, "board")
      assert.deepEqual(status.target?.handbooks, ["board"])
      assert.equal(status.target?.derived, true)
      // What the tool injected is in the file too: the sidebar reads it there.
      assert.equal(status.injections?.["loaded"]?.source, "project-handbooks")
      assert.match(status.injections?.["loaded"]?.text ?? "", /Project handbook loaded: board\./)
      // The format is the one of the harness: a JSON file, indented with two spaces.
      assert.match(raw, /^\{\n {2}"prompts": \[\]/)
    } finally {
      await service.close()
    }

    // The session starts again and the service is gone: the handbook is taken from the file,
    // and the unchanged status line does not repeat.
    await withEnv(
      {
        XDG_STATE_HOME: stateHome,
        RIZZSTRUCTIONS_STATE_DIR: join(dir, "tool-state"),
        RIZZSTRUCTIONS_CONFIG_DIR: playbook,
        RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
        RIZZSTRUCTIONS_SERVICE_URL: undefined,
      },
      async () => {
        const tool = createProjectHandbooksTool()
        const actions = await tool.handle({
          kind: "prompt",
          origin: "user",
          marks: [],
          ideDetails: {},
          sources: {},
          ide: "opencode",
          sessionId: "session-of-the-handbook",
          prompt: "check ssh on 192.0.2.10",
        })

        assert.deepEqual(actions, [])
        const afterReload = JSON.parse(readFileSync(statusFile(stateHome, "session-of-the-handbook"), "utf8")) as {
          target?: { id?: string; handbooks?: string[] }
          injections?: Record<string, { detail?: string; text?: string }>
        }
        assert.deepEqual(afterReload.target?.handbooks, ["board"])
        assert.equal(afterReload.injections?.["loaded"]?.detail, "board")
        assert.equal(afterReload.injections?.["loaded"]?.text, "Project handbook loaded: board.")
      },
    )
  } finally {
    await quotapus.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the tool of the project handbooks takes the directory of the session from the events", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-registry-directory-"))
  const quotapus = await FakeQuotapus.start()
  try {
    const stateHome = join(dir, "state")
    const playbook = join(dir, "playbook")
    const work = join(dir, "work")
    mkdirSync(join(playbook, "targets", "specs"), { recursive: true })
    mkdirSync(join(work, ".git"), { recursive: true })
    writeFileSync(join(playbook, "targets.json"), JSON.stringify(REGISTRY_OF_REPOSITORIES, null, 2))
    writeFileSync(join(playbook, "targets", "specs", "AGENTS.md"), "# The specifications")
    // The work of the session happens in a repository: the handbook of the repository is the
    // one that fits it.
    writeFileSync(
      join(work, ".git", "config"),
      '[remote "origin"]\n\turl = https://github.com/example/portal-specs.git\n',
      "utf8",
    )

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
          // Not one option: the tool takes the machine as it finds it.
          const tool = createProjectHandbooksTool()
          // The session starts in the directory of the work: the events of the interface name
          // it, and the tool takes it.
          await tool.handle({ kind: "session.start", ide: "opencode", sessionId: "s", cwd: work })
          const actions = await tool.handle({
            kind: "prompt",
            origin: "user",
            marks: [],
            ideDetails: {},
            sources: {},
            ide: "opencode",
            sessionId: "s",
            prompt: "what does the specification say?",
          })

          const said = actions.find((action) => action.kind === "say")
          assert.match(String(said && "text" in said ? said.text : ""), /Project handbook loaded: specs\./)
        },
      )
    } finally {
      await service.close()
    }
  } finally {
    await quotapus.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})
