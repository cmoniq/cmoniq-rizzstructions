import assert from "node:assert/strict"
import { test } from "node:test"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  readAbilityCatalog,
  readAbilityCatalogWithProfiles,
  readFocusProfiles,
} from "@cmoniq/cmoniq-ide-adapter"
import type { TargetRegistry } from "../src/targets/types.js"
import { validateRegistryForSave } from "../src/targets/registry-validation.js"
import { publishAbilityCatalog } from "../src/service/ability-catalog.js"
import { abilitiesOfRegistry } from "../src/service/focus.js"
import { skillEntriesOf } from "./ui-registry-double.js"

/** The state directory of a test that must not touch the state of the machine. */
function stateDir(): string {
  return mkdtempSync(join(tmpdir(), "ability-catalog-"))
}

/** Write a minimal stored rizzplay file with the given skill ids into a test config dir. */
function writeTestRizzplay(configDir: string, tool: string, skillIds: readonly string[], reminders: readonly object[] = []): void {
  const dir = join(configDir, ".generated", "rizzplays")
  mkdirSync(dir, { recursive: true })
  const stored = {
    tool,
    surface: "any",
    inputHash: "test-hash",
    compiledAt: "2026-12-17T00:00:00.000Z",
    rizzplay: {
      schemaVersion: 1,
      tool,
      version: "0.1.0",
      sourceRizzdeck: "rizzdeck/rizzdeck.json",
      inputHash: "test-hash",
      readOnly: true,
      skills: skillIds.map((id) => ({
        id,
        title: id,
        description: id,
        always: false,
        priority: "normal",
        triggers: [],
        forms: { full: id, brief: id, nudge: id },
      })),
      reminders,
      conditionalInstructions: [],
    },
  }
  writeFileSync(join(dir, `${tool}.json`), JSON.stringify(stored, null, 2), "utf8")
}

test("rizzstructions publishes the abilities of the registry", () => {
  const configDir = stateDir()
  const env = {
    CMONIQ_WORK_FOCUS_STATE_DIR: stateDir(),
    RIZZSTRUCTIONS_CONFIG_DIR: configDir,
  } as NodeJS.ProcessEnv
  const registry = {
    domains: { "general-development": { skills: ["skill-in-domain"] } },
    targets: { portal: { rules: "targets/portal/AGENTS.md" } },
    general: {
      alwaysSkills: ["skill-always"],
      skills: ["skill-general"],
      reminders: [
        { id: "reminder-always" },
        { id: "reminder-one", situation: "you start to work on a request", triggers: [{ contractPhases: ["working"] }] },
      ],
    },
    skills: { "skill-flat": {} },
  } as unknown as TargetRegistry

  const file = publishAbilityCatalog(registry, env)
  assert.ok(file)

  const abilities = readAbilityCatalog(env)
  assert.ok(abilities?.includes("domain:general-development"))
  assert.ok(abilities?.includes("skill:skill-in-domain"))
  assert.ok(abilities?.includes("skill:skill-always"))
  assert.ok(abilities?.includes("skill:skill-general"))
  assert.ok(abilities?.includes("skill:skill-flat"))
  assert.ok(abilities?.includes("reminder:reminder-one"))
  assert.equal(abilities?.includes("reminder:reminder-always"), false, "a reminder without a situation waits for no focus")
  assert.ok(abilities?.includes("target:portal"))
  assert.equal(abilities?.includes("use:portal"), false, "the portal has no usage manual")
})

test("the catalog offers a reminder of a rizzplay only when the reminder waits for its situation", () => {
  const configDir = stateDir()
  const forms = { full: "f", brief: "b", nudge: "n" }
  writeTestRizzplay(configDir, "shop-tool", [], [
    { id: "at-once", title: "At once", priority: "normal", forms },
    { id: "at-commit", title: "At commit", priority: "normal", situation: "you commit a change", triggers: [{ commandMatches: "git commit" }], forms },
  ])
  const env = { CMONIQ_WORK_FOCUS_STATE_DIR: stateDir(), RIZZSTRUCTIONS_CONFIG_DIR: configDir } as NodeJS.ProcessEnv
  const focusProfiles = { release: ["reminder:at-commit"] }
  assert.ok(publishAbilityCatalog({ focusProfiles } as unknown as TargetRegistry, env))

  assert.deepEqual(readAbilityCatalog(env)?.filter((ability) => ability.startsWith("reminder:")), ["reminder:at-commit"])
  assert.deepEqual(readFocusProfiles(env)?.["release"], ["reminder:at-commit"], "a focus profile may name it")
  const savedWith = (profile: string) => validateRegistryForSave({ focusProfiles: { release: [profile] } }, { env }).ok
  assert.ok(savedWith("reminder:at-commit"))
  assert.ok(!savedWith("reminder:at-once"), "a reminder that comes with the first message waits for no focus")
})

test("the catalog offers the name of a project only when the project has a handbook to deliver", () => {
  const withHandbook = {
    "by-rules": { scopes: { develop: { rules: "targets/by-rules/AGENTS.md" } } },
    "by-skill": { scopes: { develop: { skills: ["release-shop"] } } },
    "by-instruction": { scopes: { develop: { conditionalInstructions: [{ id: "after-edit" }] } } },
    "by-server": { scopes: { develop: { mcpServers: [{ name: "shop-db" }] } } },
    "without-scopes": { rules: "targets/without-scopes/AGENTS.md" },
  }
  const withoutHandbook = {
    "usage-manual": { scopes: { use: { rules: "targets/usage-manual/USE.md", skills: ["ask-shop"] } } },
    "match-hints": { scopes: { develop: { skills: [], match: { keywords: ["log format"] } } } },
    empty: {},
  }
  const registry = { targets: { ...withHandbook, ...withoutHandbook } } as unknown as TargetRegistry
  assert.deepEqual(
    abilitiesOfRegistry(registry).filter((ability) => ability.startsWith("target:")),
    Object.keys(withHandbook).map((id) => `target:${id}`),
  )
})

test("SRQ-RIZ-076: the catalog offers the usage manual of a project only when the manual has something to deliver", () => {
  const withManual = {
    "by-rules": { scopes: { use: { rules: "targets/by-rules/USE.md" } } },
    "by-skill": { scopes: { use: { skills: ["ask-shop"] } } },
    "by-instruction": { scopes: { use: { conditionalInstructions: [{ id: "before-call" }] } } },
    "by-server": { scopes: { use: { mcpServers: [{ name: "shop-db" }] } } },
  }
  const withoutManual = {
    "handbook-only": { scopes: { develop: { rules: "targets/handbook-only/AGENTS.md", skills: ["release-shop"] } } },
    "without-scopes": { rules: "targets/without-scopes/AGENTS.md", skills: ["release-shop"], mcpServers: [{ name: "shop-db" }] },
    "match-hints": { scopes: { use: { name: "read the log", skills: [], match: { keywords: ["log format"] } } } },
    empty: {},
  }
  const registry = { targets: { ...withManual, ...withoutManual } } as unknown as TargetRegistry
  assert.deepEqual(
    abilitiesOfRegistry(registry).filter((ability) => ability.startsWith("use:")),
    Object.keys(withManual).map((id) => `use:${id}`),
  )
})

test("rizzstructions publishes compiled rizzplay skills and valid focusProfiles in the ability catalog", () => {
  const configDir = stateDir()
  writeTestRizzplay(configDir, "reqcoon", ["req-house-style"])
  writeTestRizzplay(configDir, "cmon-logging", ["use-cmon-logging"])
  const env = {
    CMONIQ_WORK_FOCUS_STATE_DIR: stateDir(),
    RIZZSTRUCTIONS_CONFIG_DIR: configDir,
  } as NodeJS.ProcessEnv
  const registry = {
    domains: { "general-development": { skills: ["implement-features"] } },
    general: {
      reminders: [
        {
          id: "simplicity-first",
          title: "SIMPLICITY",
          situation: "you start to work on a request",
          triggers: [{ contractPhases: ["working"] }],
          forms: { full: "f", brief: "b", nudge: "n" },
        },
      ],
    },
    skills: {
      "req-authoring-and-audit": { brief: "b", nudge: "n" },
    },
    focusProfiles: {
      "audit-srq": ["skill:req-house-style", "skill:req-authoring-and-audit"],
      "audit-code": ["domain:general-development", "reminder:simplicity-first", "skill:use-cmon-logging"],
      "broken-empty": [],
      "broken-unknown": ["skill:does-not-exist"],
    },
  } as unknown as TargetRegistry

  publishAbilityCatalog(registry, env)

  const catalog = readAbilityCatalogWithProfiles(env)
  assert.ok(catalog)
  assert.ok(catalog.abilities.includes("skill:req-house-style"))
  assert.ok(catalog.abilities.includes("skill:use-cmon-logging"))
  assert.deepEqual(readFocusProfiles(env), {
    "audit-srq": ["skill:req-house-style", "skill:req-authoring-and-audit"],
    "audit-code": ["domain:general-development", "reminder:simplicity-first", "skill:use-cmon-logging"],
  })
})

test("validateRegistryForSave accepts valid focusProfiles referencing registry and compiled rizzplay skills", () => {
  const configDir = stateDir()
  writeTestRizzplay(configDir, "reqcoon", ["req-house-style"])
  const env = { RIZZSTRUCTIONS_CONFIG_DIR: configDir } as NodeJS.ProcessEnv
  const registry = {
    domains: { "general-development": { skills: ["implement-features"] } },
    general: {
      reminders: [
        {
          id: "simplicity-first",
          title: "SIMPLICITY",
          situation: "you start to work on a request",
          triggers: [{ contractPhases: ["working"] }],
          forms: { full: "f", brief: "b", nudge: "n" },
        },
      ],
    },
    skills: skillEntriesOf("req-authoring-and-audit", "implement-features"),
    focusProfiles: {
      "audit-srq": ["skill:req-house-style", "skill:req-authoring-and-audit"],
      implement: ["domain:general-development", "reminder:simplicity-first", "skill:implement-features"],
    },
  }

  const checked = validateRegistryForSave(registry, { env })
  assert.equal(checked.ok, true)

  const alwaysOnInProfile = validateRegistryForSave(
    {
      general: {
        reminders: [
          {
            id: "always-on",
            title: "ALWAYS ON",
            forms: { full: "f", brief: "b", nudge: "n" },
          },
        ],
      },
      focusProfiles: { focus: ["reminder:always-on"] },
    },
    { env },
  )
  assert.equal(alwaysOnInProfile.ok, false, "a situation-less general reminder waits for no focus")
})

test("validateRegistryForSave refuses empty focusProfiles and unknown abilities", () => {
  const base = {
    domains: { "general-development": { skills: ["implement-features"] } },
    skills: skillEntriesOf("implement-features"),
  }

  const emptyProfile = validateRegistryForSave(
    { ...base, focusProfiles: { explore: [] } },
    { rizzplaySkills: [] },
  )
  assert.equal(emptyProfile.ok, false)
  if (!emptyProfile.ok) assert.match(emptyProfile.error, /must not be empty/i)

  const unknownAbility = validateRegistryForSave(
    { ...base, focusProfiles: { explore: ["skill:nonexistent"] } },
    { rizzplaySkills: [] },
  )
  assert.equal(unknownAbility.ok, false)
  if (!unknownAbility.ok) assert.match(unknownAbility.error, /unknown ability "skill:nonexistent"/i)

  const badType = validateRegistryForSave(
    { ...base, focusProfiles: [] },
    { rizzplaySkills: [] },
  )
  assert.equal(badType.ok, false)
  if (!badType.ok) assert.match(badType.error, /focusProfiles must be an object map/i)
})

test("a machine without a registry has no catalog", () => {
  const env = { CMONIQ_WORK_FOCUS_STATE_DIR: stateDir() } as NodeJS.ProcessEnv
  assert.equal(publishAbilityCatalog(undefined, env), undefined)
  assert.equal(readAbilityCatalog(env), undefined)
})
