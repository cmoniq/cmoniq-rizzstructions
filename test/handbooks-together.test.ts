import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { identifyWork } from "../src/service/identification.js"
import { activateFittingSet } from "../src/targets/switch.js"
import type { TargetRegistry } from "../src/targets/types.js"

/**
 * Two project handbooks in one session.
 *
 * The handbook of the repository that is worked on joins the handbook of the project nested in
 * that repository. The two never take each other's place, and a handbook that fits the work
 * better than the other one of its kind stays out of the session.
 *
 * The tests are hermetic: a registry of the test that mirrors the registry of the machine, and
 * no model — every work of the tests is decided by the signals alone.
 */

/**
 * The registry of the test: the project handbooks of the machine, with their hints.
 *
 * `workspace-ide` names the repository, `harness` and `cmon-logging` name a project inside it,
 * `board` names a repository and a host, `maple` names a project and a host, and `portal`
 * names a repository and a project.
 */
const REGISTRY: TargetRegistry = {
  general: { description: "Global rules." },
  targets: {
    "workspace-ide": {
      description: "The dotfiles of the developer.",
      match: { repos: ["sample-app"] },
    },
    harness: {
      description: "The harness of the agent.",
      match: {
        paths: ["02_configs/opencode/agent-harness", "05_documentation/docs/harness", "07_agents_docs", "05_documentation"],
      },
    },
    "cmon-logging": {
      description: "The logging of the workbench.",
      match: { paths: ["08_devOps_projects/cmon-logging", "03_tools/lib/cmon_logging"] },
    },
    board: {
      description: "The remote server of the company.",
      match: {
        repos: ["homelab-host-docker"],
        hosts: ["192.0.2.10", "homelab-host", "git.example.invalid"],
      },
    },
    maple: {
      description: "The personal assistant.",
      match: {
        paths: ["configs/personal-assistant-stack", "05_documentation/docs/maple"],
        hosts: ["homelab-host", "personal-assistant-stack"],
      },
    },
    portal: {
      description: "The medical device software.",
      match: {
        repos: ["portal-"],
        paths: ["projects/portal-"],
        hosts: ["tracker.example.invalid", "10.13.37.5"],
      },
    },
  },
}

/** A directory of the config: the registry of the test needs one to be read from. */
function configDir(): string {
  return mkdtempSync(join(tmpdir(), "rizz-handbooks-"))
}

/** The handbooks that join the session for the work of the test. */
async function handbooksOf(work: {
  text: string
  paths?: readonly string[]
  repo?: string
}): Promise<{ handbooks: readonly string[]; competitors: readonly { id: string; why: string }[] }> {
  const dir = configDir()
  try {
    const outcome = await identifyWork(
      {
        workText: work.text,
        ...(work.paths ? { paths: work.paths } : {}),
        ...(work.repo ? { repo: work.repo } : {}),
      },
      { registry: REGISTRY, configDir: dir },
    )
    assert.equal(outcome.ok, true, "the work of the test is decided by the signals")
    if (!outcome.ok) throw new Error("unreachable")
    return {
      handbooks: outcome.identification.handbooks ?? [],
      competitors: outcome.identification.competitors ?? [],
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test("the handbook of the repository joins the handbook of the project inside it", async () => {
  const joined = await handbooksOf({
    text: "work on the plugin of the harness",
    paths: ["02_configs/opencode/agent-harness/plugin.ts"],
    repo: "sample-app",
  })

  assert.deepEqual(joined.handbooks, ["workspace-ide", "harness"])
  assert.deepEqual(joined.competitors, [])
})

test("the handbook of the repository joins the handbook of the other project inside it", async () => {
  const joined = await handbooksOf({
    text: "work on the logger of the workbench",
    paths: ["08_devOps_projects/cmon-logging/logger.ts"],
    repo: "sample-app",
  })

  assert.deepEqual(joined.handbooks, ["workspace-ide", "cmon-logging"])
})

test("the switch to the other project withdraws its handbook and keeps the one of the repository", async () => {
  const before = await handbooksOf({
    text: "work on the plugin of the harness",
    paths: ["02_configs/opencode/agent-harness/plugin.ts"],
    repo: "sample-app",
  })
  const after = await handbooksOf({
    text: "work on the logger of the workbench",
    paths: ["08_devOps_projects/cmon-logging/logger.ts"],
    repo: "sample-app",
  })

  assert.deepEqual(before.handbooks, ["workspace-ide", "harness"])
  assert.deepEqual(after.handbooks, ["workspace-ide", "cmon-logging"])

  // The switch loads the handbooks that fit now: the handbook of the project that was left
  // is withdrawn, the handbook of the repository stays.
  let loaded: readonly string[] = []
  await activateFittingSet(
    "s1",
    { handbooks: before.handbooks },
    after.handbooks,
    {
      loadSet: async (_sessionID, handbooks) => {
        loaded = handbooks
      },
      log: { info: () => {}, warn: () => {} },
    },
  )

  assert.deepEqual(loaded, ["workspace-ide", "cmon-logging"])
})

test("the handbook of the repository and the handbook of the project on the machine join the session", async () => {
  const joined = await handbooksOf({
    text: "check the stack of the machine",
    paths: ["homelab-host-docker/docker-compose.yml", "configs/personal-assistant-stack/SOUL.md"],
    repo: "homelab-host-docker",
  })

  assert.deepEqual(joined.handbooks, ["board", "maple"])
})

test("the handbook of the project of a medical device keeps the handbook of the repository out", async () => {
  const joined = await handbooksOf({
    text: "look at the notes of the work",
    paths: ["projects/portal-abc/notes.md"],
    repo: "sample-app",
  })

  assert.deepEqual(joined.handbooks, ["portal"])
  assert.deepEqual(joined.competitors.map((competitor) => competitor.id), ["workspace-ide"])
})

test("the handbook of the machine keeps the handbook of the repository out", async () => {
  const joined = await handbooksOf({
    text: "ssh into homelab-host and check the docker daemon",
    repo: "sample-app",
  })

  assert.equal(joined.handbooks.includes("workspace-ide"), false)
  assert.equal(joined.handbooks.includes("board"), true)
})

test("SRQ-RIZ-003: a changed file claimed by two nested projects selects both and the handbook of the repository", async () => {
  const dir = configDir()
  const overlapping: TargetRegistry = {
    general: { description: "Global rules." },
    targets: {
      "workspace-ide": {
        description: "The dotfiles of the developer.",
        match: { repos: ["sample-app"] },
      },
      harness: {
        description: "The harness of the agent.",
        match: {
          paths: ["05_documentation"],
          hosts: ["shared-edge.example"],
          keywords: ["opencode", "rizzstructions"],
        },
      },
      "umbrella-site": {
        description: "The umbrella website.",
        match: {
          paths: ["05_documentation/00_site/static/design-system/umbrella"],
          hosts: ["shared-edge.example"],
          keywords: ["umbrella", "arcade"],
        },
      },
    },
  }
  try {
    const byPath = await identifyWork(
      {
        workText: "",
        paths: ["05_documentation/00_site/static/design-system/umbrella/tokens.css"],
        repo: "sample-app",
      },
      { registry: overlapping, configDir: dir },
    )
    assert.equal(byPath.ok, true)
    if (!byPath.ok) throw new Error("unreachable")
    assert.deepEqual(byPath.identification.handbooks, ["workspace-ide", "harness", "umbrella-site"])
    assert.deepEqual(byPath.identification.competitors ?? [], [])

    // A tie of words between nested handbooks never takes the handbook of the repository away
    // when no model is available...
    const wordTieNoModel = await identifyWork(
      {
        workText: "update opencode rizzstructions and umbrella arcade",
        repo: "sample-app",
      },
      { registry: overlapping, configDir: dir },
    )
    assert.equal(wordTieNoModel.ok, true)
    if (!wordTieNoModel.ok) throw new Error("unreachable")
    assert.deepEqual(wordTieNoModel.identification.handbooks, ["workspace-ide"])

    // ...and still asks the model when a model is available, joining its choice with the repository.
    let modelCalls = 0
    const wordTieWithModel = await identifyWork(
      {
        workText: "update opencode rizzstructions and umbrella arcade",
        repo: "sample-app",
      },
      {
        registry: overlapping,
        configDir: dir,
        model: {
          ask: async () => {
            modelCalls += 1
            return {
              ok: true as const,
              content: JSON.stringify({ target: "umbrella-site", confidence: 0.92, phrase: "umbrella site" }),
            }
          },
        },
      },
    )
    assert.equal(modelCalls, 1)
    assert.equal(wordTieWithModel.ok, true)
    if (!wordTieWithModel.ok) throw new Error("unreachable")
    assert.deepEqual(wordTieWithModel.identification.handbooks, ["umbrella-site", "workspace-ide"])

    // A tie of hosts between nested handbooks also keeps the repository handbook and asks the model.
    const hostTieNoModel = await identifyWork(
      { workText: "inspect shared-edge.example", repo: "sample-app" },
      { registry: overlapping, configDir: dir },
    )
    assert.equal(hostTieNoModel.ok, true)
    if (!hostTieNoModel.ok) throw new Error("unreachable")
    assert.deepEqual(hostTieNoModel.identification.handbooks, ["workspace-ide"])

    let hostModelCalls = 0
    const hostTieWithModel = await identifyWork(
      { workText: "inspect shared-edge.example", repo: "sample-app" },
      {
        registry: overlapping,
        configDir: dir,
        model: {
          ask: async () => {
            hostModelCalls += 1
            return {
              ok: true as const,
              content: JSON.stringify({ target: "harness", confidence: 0.9, phrase: "harness host" }),
            }
          },
        },
      },
    )
    assert.equal(hostModelCalls, 1)
    assert.equal(hostTieWithModel.ok, true)
    if (!hostTieWithModel.ok) throw new Error("unreachable")
    assert.deepEqual(hostTieWithModel.identification.handbooks, ["harness", "workspace-ide"])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
