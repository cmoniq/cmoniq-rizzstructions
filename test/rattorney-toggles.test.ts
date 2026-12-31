import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ConditionalInstruction } from "../src/core/types.js"
import { compileServiceRules } from "../src/service/rules.js"
import { readToolConfig } from "../src/service/tool-config.js"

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

async function contractRules(
  dir: string,
  env: NodeJS.ProcessEnv,
): Promise<readonly ConditionalInstruction[]> {
  const machine = { ...env, RIZZSTRUCTIONS_CONFIG_DIR: join(dir, "playbook") }
  const rules = await compileServiceRules(undefined, dir, [], machine)
  return rules.byOwner.get("request-contract") ?? []
}

test("all retired rattorney and reqcoon built-ins stay absent from generic rizzstructions rules", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-rattorney-toggles-"))
  try {
    const registry = writeRegistry(dir)
    const rules = await contractRules(dir, { CMONIQ_TOOLS_FILE: registry })
    assert.equal(rules.length, 0, "request-contract built-ins are now owned by rattorney and reqcoon contributions")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a broken rattorney config file never breaks generic rule compilation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-rattorney-toggles-"))
  try {
    const configPath = join(dir, "config.json")
    writeFileSync(configPath, "{ not json")
    const registry = writeRegistry(dir, [configPath])
    const rules = await contractRules(dir, { CMONIQ_TOOLS_FILE: registry })
    assert.equal(rules.length, 0)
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
