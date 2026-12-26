import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ConditionalInstruction } from "../src/core/types.js"
import { compileServiceRules } from "../src/service/rules.js"
import { readToolConfig } from "../src/service/tool-config.js"

/**
 * Write the registry of the tools with a rattorney entry that names the given config files.
 *
 * The path of the registry is the answer: the tests read the toggles of rattorney through it.
 * The entry of reqcoon carries the state of the registry: absent, registered and disabled, or
 * registered and enabled.
 */
function writeRegistry(
  dir: string,
  configFiles?: readonly string[],
  reqcoon: "absent" | "disabled" | "enabled" = "enabled",
): string {
  const registryPath = join(dir, "cmoniq-tools.json")
  writeFileSync(
    registryPath,
    JSON.stringify({
      version: 1,
      tools: {
        rattorney: {
          package: "@cmoniq/cmoniq-rattorney",
          ...(configFiles ? { configFiles } : {}),
        },
        ...(reqcoon === "absent"
          ? {}
          : { reqcoon: { package: "@cmoniq/cmoniq-reqcoon", enabled: reqcoon === "enabled" } }),
      },
    }),
  )
  return registryPath
}

/** The instructions of rattorney that the service compiles for the environment. */
async function contractRules(
  dir: string,
  env: NodeJS.ProcessEnv,
): Promise<readonly ConditionalInstruction[]> {
  // The machine of the test: its own store of the rizzplays.
  const machine = { ...env, RIZZSTRUCTIONS_CONFIG_DIR: join(dir, "playbook") }
  const rules = await compileServiceRules(undefined, dir, [], machine)
  return rules.byOwner.get("request-contract") ?? []
}

/** The ids of the instructions of rattorney that the service compiles for the environment. */
async function contractIds(dir: string, env: NodeJS.ProcessEnv): Promise<string[]> {
  return (await contractRules(dir, env)).map((rule) => rule.id)
}

test("a rattorney without a config file keeps every instruction but the offline mode", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-rattorney-toggles-"))
  try {
    const registry = writeRegistry(dir)
    const ids = await contractIds(dir, { CMONIQ_TOOLS_FILE: registry })
    assert.ok(ids.includes("request-reading"), "the four-ears reading cue stays")
    assert.ok(ids.includes("response-opening"), "the response opening stays")
    assert.ok(ids.includes("requirement-identification"), "the requirement identification stays")
    assert.ok(ids.includes("accountability-card"), "the accountability stays")
    assert.ok(!ids.includes("offline-mode"), "the offline cache is off by default")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the requests of rattorney off holds every instruction of the request contract", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-rattorney-toggles-"))
  try {
    const configPath = join(dir, "config.json")
    writeFileSync(configPath, JSON.stringify({ features: { requests: false } }))
    const registry = writeRegistry(dir, [configPath])
    const rules = await contractRules(dir, { CMONIQ_TOOLS_FILE: registry })
    assert.equal(rules.length, 0, "a session without requests is not told to open a reply with them")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the reqcoon of the registry disabled holds the requirement identification alone", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-rattorney-toggles-"))
  try {
    const registry = writeRegistry(dir, undefined, "disabled")
    const ids = await contractIds(dir, { CMONIQ_TOOLS_FILE: registry })
    assert.ok(!ids.includes("requirement-identification"), "the requirements are not searched")
    assert.ok(ids.includes("request-reading"), "the four-ears reading cue stays")
    assert.ok(ids.includes("response-opening"), "the response opening stays")
    assert.ok(ids.includes("accountability-card"), "the accountability stays")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the reqcoon lookup of rattorney off holds the requirement identification alone", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-rattorney-toggles-"))
  try {
    const configPath = join(dir, "config.json")
    writeFileSync(configPath, JSON.stringify({ features: { reqcoonLookup: false } }))
    const registry = writeRegistry(dir, [configPath])
    const ids = await contractIds(dir, { CMONIQ_TOOLS_FILE: registry })
    assert.ok(!ids.includes("requirement-identification"), "the requirements are not searched")
    assert.ok(ids.includes("request-reading"), "the four-ears reading cue stays")
    assert.ok(ids.includes("response-opening"), "the response opening stays")
    assert.ok(ids.includes("accountability-card"), "the accountability stays")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the offline cache of rattorney holds the offline mode", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-rattorney-toggles-"))
  try {
    const configPath = join(dir, "config.json")
    writeFileSync(configPath, JSON.stringify({ store: { offline_cache: true } }))
    const registry = writeRegistry(dir, [configPath])
    const ids = await contractIds(dir, { CMONIQ_TOOLS_FILE: registry })
    assert.ok(ids.includes("offline-mode"), "the offline mode comes with the cache")
    assert.ok(ids.includes("response-opening"), "the response opening stays")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a config file of rattorney that cannot be read holds every instruction but the offline mode", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-rattorney-toggles-"))
  try {
    const configPath = join(dir, "config.json")
    writeFileSync(configPath, "{ not json")
    const registry = writeRegistry(dir, [configPath])
    const ids = await contractIds(dir, { CMONIQ_TOOLS_FILE: registry })
    assert.ok(ids.includes("response-opening"), "a broken file changes nothing")
    assert.ok(ids.includes("requirement-identification"), "a broken file changes nothing")
    assert.ok(!ids.includes("offline-mode"), "a broken file names no cache")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the config of a tool is read from the files its registry entry names", () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-rattorney-toggles-"))
  try {
    const first = join(dir, "first.json")
    const second = join(dir, "second.json")
    writeFileSync(first, JSON.stringify({ features: { requests: false } }))
    writeFileSync(second, JSON.stringify({ store: { offline_cache: true } }))
    const registry = writeRegistry(dir, [first, second], "absent")
    const env = { CMONIQ_TOOLS_FILE: registry }

    assert.deepEqual(readToolConfig("rattorney", env), {
      features: { requests: false },
      store: { offline_cache: true },
    })
    assert.deepEqual(readToolConfig("reqcoon", env), {}, "a tool without an entry holds no config")
    assert.deepEqual(readToolConfig("rattorney", { CMONIQ_TOOLS_FILE: join(dir, "missing.json") }), {})

    const brokenRegistry = join(dir, "broken.json")
    writeFileSync(brokenRegistry, "{ not json")
    assert.deepEqual(readToolConfig("rattorney", { CMONIQ_TOOLS_FILE: brokenRegistry }), {}, "a broken registry holds no config")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
