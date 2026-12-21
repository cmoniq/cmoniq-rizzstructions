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
 * `simon-ide` names the repository, `harness` and `cmon-logging` name a project inside it,
 * `board` names a repository and a host, `marvin` names a project and a host, and `portal`
 * names a repository and a project.
 */
const REGISTRY: TargetRegistry = {
  general: { description: "Global rules." },
  targets: {
    "simon-ide": {
      description: "The dotfiles of Simon.",
      match: { repos: ["sample-app"] },
    },
    harness: {
      description: "The harness of the agent.",
      match: {
        paths: ["02_configs/opencode/simon-harness", "05_documentation/docs/harness", "07_agents_docs", "05_documentation"],
      },
    },
    "cmon-logging": {
      description: "The logging of the workbench.",
      match: { paths: ["08_devOps_projects/cmon-logging", "03_tools/lib/cmon_logging"] },
    },
    board: {
      description: "The board of the company.",
      match: {
        repos: ["homelab-host-docker"],
        hosts: ["192.0.2.10", "homelab-host", "git.example.invalid"],
      },
    },
    marvin: {
      description: "The personal assistant.",
      match: {
        paths: ["configs/personal-hermes-stack", "05_documentation/docs/marvin"],
        hosts: ["homelab-host", "personal-hermes-stack"],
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
    paths: ["02_configs/opencode/simon-harness/plugin.ts"],
    repo: "sample-app",
  })

  assert.deepEqual(joined.handbooks, ["simon-ide", "harness"])
  assert.deepEqual(joined.competitors, [])
})

test("the handbook of the repository joins the handbook of the other project inside it", async () => {
  const joined = await handbooksOf({
    text: "work on the logger of the workbench",
    paths: ["08_devOps_projects/cmon-logging/logger.ts"],
    repo: "sample-app",
  })

  assert.deepEqual(joined.handbooks, ["simon-ide", "cmon-logging"])
})

test("the switch to the other project withdraws its handbook and keeps the one of the repository", async () => {
  const before = await handbooksOf({
    text: "work on the plugin of the harness",
    paths: ["02_configs/opencode/simon-harness/plugin.ts"],
    repo: "sample-app",
  })
  const after = await handbooksOf({
    text: "work on the logger of the workbench",
    paths: ["08_devOps_projects/cmon-logging/logger.ts"],
    repo: "sample-app",
  })

  assert.deepEqual(before.handbooks, ["simon-ide", "harness"])
  assert.deepEqual(after.handbooks, ["simon-ide", "cmon-logging"])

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

  assert.deepEqual(loaded, ["simon-ide", "cmon-logging"])
})

test("the handbook of the repository and the handbook of the project on the machine join the session", async () => {
  const joined = await handbooksOf({
    text: "check the stack of the machine",
    paths: ["homelab-host-docker/docker-compose.yml", "configs/personal-hermes-stack/SOUL.md"],
    repo: "homelab-host-docker",
  })

  assert.deepEqual(joined.handbooks, ["board", "marvin"])
})

test("the handbook of the project of a medical device keeps the handbook of the repository out", async () => {
  const joined = await handbooksOf({
    text: "look at the notes of the work",
    paths: ["projects/portal-abc/notes.md"],
    repo: "sample-app",
  })

  assert.deepEqual(joined.handbooks, ["portal"])
  assert.deepEqual(joined.competitors.map((competitor) => competitor.id), ["simon-ide"])
})

test("the handbook of the machine keeps the handbook of the repository out", async () => {
  const joined = await handbooksOf({
    text: "ssh into homelab-host and check the docker daemon",
    repo: "sample-app",
  })

  assert.equal(joined.handbooks.includes("simon-ide"), false)
  assert.equal(joined.handbooks.includes("board"), true)
})
