import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { startRizzstructionsUiServer, type TargetRegistry } from "../src/index.js"
import { skillEntriesOf } from "./ui-registry-double.js"

/**
 * The registry of the studio: a reminder, a project handbook and a domain that the developer
 * may remove.
 *
 * The removal is what the studio does when a developer removes a reminder, deletes a project
 * handbook or deletes a domain: the client takes the entry out of the registry and the studio
 * writes the registry as a whole. These tests compare that the removal reaches the file.
 */
const REGISTRY: TargetRegistry = {
  skills: skillEntriesOf("follow-project-conventions"),
  general: {
    alwaysSkills: ["follow-project-conventions"],
    reminders: [
      { id: "precise", title: "PRECISE CHANGES", enabled: true, forms: { full: "Long precise rule.", brief: "Long precise rule.", nudge: "Long precise rule." } },
      { id: "breath", title: "BREATH & ALIGN", enabled: true, forms: { full: "Long breath only.", brief: "Long breath only.", nudge: "Long breath only." } },
    ],
  },
  targets: {
    board: {
      colour: "error",
      description: "Homelab board `homelab-host` (192.0.2.10).",
      match: { hosts: ["192.0.2.10"] },
    },
  },
  domains: {
    "web-design": {
      description: "The craft of the web pages.",
      rules: "domains/web-design/rules.md", rulesBrief: "Brief rules (domains/web-design/rules.md)", rulesNudge: "Nudge rules (domains/web-design/rules.md)",
    },
  },
}

/** Start the studio on a copy of the registry and give back its url and its token. */
async function startStudio(dir: string) {
  writeFileSync(join(dir, "targets.json"), JSON.stringify(REGISTRY, null, 2))
  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
  return {
    url: ui.url,
    token: ui.token,
    close: () => ui.close(),
  }
}

/** Save a registry in the studio, the way the client does. */
async function save(url: string, token: string, registry: TargetRegistry): Promise<number> {
  const res = await fetch(`${url}/api/save`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
    body: JSON.stringify({ registry }),
  })
  return res.status
}

/** The registry as it stands on the disk of the studio. */
function onDisk(dir: string): TargetRegistry {
  return JSON.parse(readFileSync(join(dir, "targets.json"), "utf8")) as TargetRegistry
}

test("the studio saves the registry without the reminder that was removed (WF-RIZ-01)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-ui-reminder-"))
  const studio = await startStudio(dir)
  try {
    const registry: TargetRegistry = {
      ...REGISTRY,
      general: {
        ...REGISTRY.general,
        reminders: REGISTRY.general!.reminders!.filter((r) => r.id !== "precise"),
      },
    }
    assert.equal(await save(studio.url, studio.token, registry), 200)

    const saved = onDisk(dir)
    assert.deepEqual(saved.general?.reminders?.map((r) => r.id), ["breath"])
    // The rest of the registry stands as it was.
    assert.equal(saved.general?.alwaysSkills?.length, 1)
    assert.ok(saved.targets?.board)
  } finally {
    await studio.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the studio saves the registry without the project handbook that was deleted", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-ui-target-"))
  const studio = await startStudio(dir)
  try {
    const registry: TargetRegistry = { ...REGISTRY, targets: {} }
    assert.equal(await save(studio.url, studio.token, registry), 200)

    const saved = onDisk(dir)
    assert.deepEqual(Object.keys(saved.targets ?? {}), [])
    // The reminder and the domain are untouched by the removal of the project handbook.
    assert.equal(saved.general?.reminders?.length, 2)
    assert.ok(saved.domains?.["web-design"])
  } finally {
    await studio.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the studio saves the registry without the domain that was deleted", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-ui-domain-"))
  const studio = await startStudio(dir)
  try {
    const registry: TargetRegistry = { ...REGISTRY, domains: {} }
    assert.equal(await save(studio.url, studio.token, registry), 200)

    const saved = onDisk(dir)
    assert.deepEqual(Object.keys(saved.domains ?? {}), [])
    assert.ok(saved.targets?.board)
    assert.equal(saved.general?.reminders?.length, 2)
  } finally {
    await studio.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the removal of a skill leaves the scope of the skill in the registry", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-ui-skill-"))
  const studio = await startStudio(dir)
  try {
    const registry: TargetRegistry = {
      ...REGISTRY,
      general: { ...REGISTRY.general, alwaysSkills: [] },
    }
    assert.equal(await save(studio.url, studio.token, registry), 200)

    const saved = onDisk(dir)
    assert.deepEqual(saved.general?.alwaysSkills, [])
  } finally {
    await studio.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
