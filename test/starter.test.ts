import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import {
  buildStarterRegistry,
  defaultConfigDir,
  listStarterPacks,
  materializeStarterPlaybook,
  validateRegistryForSave,
} from "../src/index.js"

test("default starter playbook enables only breath-and-align and passes validation", () => {
  const { registry, domainFiles, unknownPacks } = buildStarterRegistry()
  assert.deepEqual(unknownPacks, [])
  assert.deepEqual(Object.keys(domainFiles), [])
  assert.deepEqual(
    (registry.general?.reminders ?? []).map((r) => r.id),
    ["breath-and-align"],
  )
  assert.equal(registry.domains, undefined)
  assert.equal(validateRegistryForSave(registry).ok, true)
})

test("opt-in neutral reminders and craft domains materialize cleanly and contain zero personal terms", () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-starter-"))
  try {
    const packs = [
      "simplicity-first",
      "delete-superseded-code",
      "general-development",
      "testing-and-reliability",
      "requirements-engineering",
      "technical-writing",
      "web-design",
      "nonexistent-pack",
    ]
    const result = materializeStarterPlaybook(dir, { packs })
    assert.deepEqual(result.unknownPacks, ["nonexistent-pack"])
    assert.ok(existsSync(result.targetsPath))

    const rawTargets = readFileSync(result.targetsPath, "utf8")
    const parsed = JSON.parse(rawTargets)
    assert.equal(validateRegistryForSave(parsed).ok, true)
    assert.deepEqual(
      parsed.general.reminders.map((r: { id: string }) => r.id),
      ["breath-and-align", "simplicity-first", "delete-superseded-code"],
    )
    assert.deepEqual(Object.keys(parsed.domains).sort(), [
      "general-development",
      "requirements-engineering",
      "technical-writing",
      "testing-and-reliability",
      "web-design",
    ])

    for (const file of result.writtenFiles) {
      const text = readFileSync(file, "utf8")
      assert.doesNotMatch(text, /simon|portal|marvin|ligne claire|redmine/i)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("listStarterPacks exposes default breath-and-align plus 7 opt-in packs", () => {
  const packs = listStarterPacks()
  assert.equal(packs.filter((p) => p.defaultEnabled).length, 1)
  assert.equal(packs.find((p) => p.defaultEnabled)?.id, "breath-and-align")
  assert.equal(packs.length, 8)
})

test("defaultConfigDir reads tools.rizzstructions.playbook from cmoniq-tools.json", () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-playbook-dir-"))
  try {
    const playbookDir = join(dir, "my-playbook")
    const toolsFile = join(dir, "cmoniq-tools.json")
    writeFileSync(
      toolsFile,
      JSON.stringify({
        version: 1,
        tools: { rizzstructions: { playbook: playbookDir } },
      }),
    )

    assert.equal(defaultConfigDir({ CMONIQ_TOOLS_FILE: toolsFile }), playbookDir)
    assert.equal(
      defaultConfigDir({ CMONIQ_TOOLS_FILE: toolsFile, RIZZSTRUCTIONS_CONFIG_DIR: "/explicit" }),
      "/explicit",
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
