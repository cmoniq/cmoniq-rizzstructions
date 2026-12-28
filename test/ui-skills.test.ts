import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import vm from "node:vm"
import {
  startRizzstructionsUiServer,
  validateRegistryForSave,
  type TargetRegistry,
} from "../src/index.js"
import { SKILLS_VIEW } from "../src/ui/skills-view.js"

/**
 * The registry the studio of the tests works on.
 *
 * It names four skills in four different places: the general layer, the project handbook
 * that is worked on, the usage manual of that project handbook and a domain.
 */
const REGISTRY: TargetRegistry = {
  general: { alwaysSkills: ["follow-simons-conventions"], reminders: [] },
  skills: {
    "follow-simons-conventions": {
      priority: "high",
      brief: "the short form of the conventions",
      nudge: "the one-line nudge of the conventions",
      triggers: [{ tools: ["edit"] }],
    },
    "talk-to-marvin": {
      brief: "the short form of Marvin",
      nudge: "the one-line nudge of Marvin",
    },
  },
  targets: {
    marvin: {
      colour: "accent",
      description: "Marvin — the personal assistant.",
      match: { hosts: ["192.0.2.10"] },
      scopes: {
        develop: { skills: ["talk-to-marvin"] },
        use: { name: "redmine", skills: ["redmine-writer"] },
      },
    },
  },
  domains: {
    "web-design": { skills: ["web-craft"] },
  },
}

/** A skill body on disk: the front matter and the body. */
function writeSkill(dir: string, path: string, name: string, description: string, body: string): void {
  const file = join(dir, path)
  mkdirSync(join(file, ".."), { recursive: true })
  writeFileSync(file, `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`)
}

/** A config dir with the registry and the bodies of the skills. */
function makeConfigDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "rizz-ui-skills-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(REGISTRY, null, 2))
  writeSkill(dir, join("general", "skills", "follow-simons-conventions", "SKILL.md"), "follow-simons-conventions", "the conventions of Simon", "the body of the conventions")
  writeSkill(dir, join("targets", "marvin", "skills", "talk-to-marvin", "SKILL.md"), "talk-to-marvin", "how to talk to Marvin", "the body of Marvin")
  return dir
}

/** The skills the studio lists, read from its own answer. */
async function listSkills(url: string): Promise<Array<Record<string, any>>> {
  const res = await fetch(`${url}/api/skills`)
  assert.equal(res.status, 200)
  const body = (await res.json()) as { skills: Array<Record<string, any>> }
  return body.skills
}

test("the studio lists the skills of the registry and the files on disk with their place", async () => {
  const dir = makeConfigDir()
  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
  try {
    const skills = await listSkills(ui.url)
    const byId = new Map(skills.map((skill) => [skill.id, skill]))

    // Every skill of the registry is listed, with the place it belongs to.
    assert.deepEqual([...byId.keys()].sort(), [
      "follow-simons-conventions",
      "redmine-writer",
      "talk-to-marvin",
      "web-craft",
    ])
    assert.deepEqual(byId.get("follow-simons-conventions")!.scope, { kind: "general" })
    assert.deepEqual(byId.get("talk-to-marvin")!.scope, { kind: "target", owner: "marvin", role: "develop" })
    assert.deepEqual(byId.get("redmine-writer")!.scope, { kind: "target", owner: "marvin", role: "use" })
    assert.deepEqual(byId.get("web-craft")!.scope, { kind: "domain", owner: "web-design" })

    // The registry says what the skill is worth and when it is needed now.
    assert.equal(byId.get("follow-simons-conventions")!.priority, "high")
    assert.deepEqual(byId.get("follow-simons-conventions")!.triggers, [{ tools: ["edit"] }])
    // A skill the registry does not describe is of the normal priority.
    assert.equal(byId.get("talk-to-marvin")!.priority, "normal")

    // The body of the skill is read from the file it lives in.
    assert.equal(byId.get("follow-simons-conventions")!.path, join("general", "skills", "follow-simons-conventions", "SKILL.md"))
    assert.equal(byId.get("follow-simons-conventions")!.forms.full.text.trim(), "the body of the conventions")
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the studio reports explicitly written and missing forms of each skill with no silent fallback", async () => {
  const dir = makeConfigDir()
  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
  try {
    const skills = await listSkills(ui.url)
    const byId = new Map(skills.map((skill) => [skill.id, skill]))

    // All three forms are explicitly written for follow-simons-conventions.
    const conventions = byId.get("follow-simons-conventions")!
    assert.equal(conventions.forms.full.source, "body")
    assert.equal(conventions.forms.brief.source, "registry")
    assert.equal(conventions.forms.brief.text, "the short form of the conventions")
    assert.equal(conventions.forms.nudge.source, "registry")
    assert.equal(conventions.forms.nudge.text, "the one-line nudge of the conventions")
    assert.deepEqual(conventions.missingForms, [])

    // A skill without a file or registry forms reports all three forms as missing (none).
    const craft = byId.get("web-craft")!
    assert.equal(craft.forms.full.source, "none")
    assert.equal(craft.forms.brief.source, "none")
    assert.equal(craft.forms.nudge.source, "none")
    assert.deepEqual(craft.missingForms, ["full", "brief", "nudge"])

    // A skill with a file and registry brief/nudge reports body + registry without fallbacks.
    const marvin = byId.get("talk-to-marvin")!
    assert.equal(marvin.forms.full.source, "body")
    assert.equal(marvin.forms.brief.source, "registry")
    assert.equal(marvin.forms.nudge.source, "registry")
    assert.deepEqual(marvin.missingForms, [])
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the studio writes the body of a skill as a whole and moves it when the place changes", async () => {
  const dir = makeConfigDir()
  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
  try {
    const res = await fetch(`${ui.url}/api/skill-files`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: JSON.stringify({
        files: [
          {
            id: "web-craft",
            scope: { kind: "domain", owner: "web-design" },
            description: "the craft of the web",
            content: "the body of the craft",
          },
        ],
      }),
    })
    assert.equal(res.status, 200)
    const out = (await res.json()) as { ok: boolean; written: string[] }
    assert.equal(out.ok, true)

    // The file holds the front matter and the body, and no temporary file is left behind.
    const written = join(dir, "domains", "web-design", "skills", "web-craft", "SKILL.md")
    assert.equal(existsSync(written), true)
    const text = readFileSync(written, "utf8")
    assert.match(text, /name: web-craft/)
    assert.match(text, /description: the craft of the web/)
    assert.match(text, /the body of the craft/)
    assert.equal(existsSync(`${written}.${process.pid}.tmp`), false)

    // A skill that changes its place leaves the old file behind no more.
    const moveRes = await fetch(`${ui.url}/api/skill-files`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: JSON.stringify({
        files: [
          {
            id: "web-craft",
            scope: { kind: "general" },
            description: "the craft of the web",
            content: "the body of the craft",
          },
        ],
      }),
    })
    assert.equal(moveRes.status, 200)
    assert.equal(existsSync(written), false)
    assert.equal(
      existsSync(join(dir, "general", "skills", "web-craft", "SKILL.md")),
      true,
    )
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the view-only studio refuses to write the bodies of the skills and offers no way to", async () => {
  const dir = makeConfigDir()
  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0, viewOnly: true })
  try {
    const res = await fetch(`${ui.url}/api/skill-files`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: JSON.stringify({ files: [{ id: "web-craft", scope: { kind: "general" }, description: "x", content: "y" }] }),
    })
    assert.equal(res.status, 403)
    assert.equal(existsSync(join(dir, "general", "skills", "web-craft", "SKILL.md")), false)

    // The page offers no way to change anything: the tab of the skills is there, the
    // button that writes is not.
    const html = await (await fetch(`${ui.url}/`)).text()
    assert.match(html, /id="tabSkills"/)
    assert.doesNotMatch(html, /id="saveBtn"/)
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the preview names a skill that waits for its situation, and does not count it as loaded", async () => {
  const dir = makeConfigDir()
  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
  try {
    const waiting = { ...REGISTRY.skills?.["talk-to-marvin"], situation: "you write to Marvin", triggers: [{ commandMatches: "marvin" }] }
    const registry = { ...REGISTRY, skills: { ...REGISTRY.skills, "talk-to-marvin": waiting } }
    const res = await fetch(`${ui.url}/api/skills/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: JSON.stringify({ registry, text: "check 192.0.2.10" }),
    })
    assert.equal(res.status, 200)
    const preview = (await res.json()) as { handbooks: string[]; skills: { id: string }[]; waiting: unknown[] }
    assert.deepEqual(preview.handbooks, ["marvin"])
    assert.equal(preview.skills.some((skill) => skill.id === "talk-to-marvin"), false)
    assert.deepEqual(preview.waiting, [{ id: "talk-to-marvin", situation: "you write to Marvin" }])
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the preview names the skills that come with the first message, and the length of each", async () => {
  const dir = makeConfigDir()
  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
  try {
    const res = await fetch(`${ui.url}/api/skills/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: JSON.stringify({ registry: REGISTRY, text: "check 192.0.2.10" }),
    })
    assert.equal(res.status, 200)
    const preview = (await res.json()) as {
      handbooks: string[]
      skills: Array<{ id: string; tokens: number }>
    }

    // The example leads to the project handbook, and its skills would be loaded.
    assert.deepEqual(preview.handbooks, ["marvin"])
    assert.deepEqual(preview.skills.map((s) => s.id).sort(), [
      "follow-simons-conventions",
      "talk-to-marvin",
    ])
    // The length is the one of the full form, so that nobody pays for a long skill unseen.
    for (const { id, tokens } of preview.skills) assert.ok(tokens > 0, `${id}: ${tokens} tokens`)
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the registry of the skills is checked before it is saved", () => {
  const broken = (skills: unknown): string | undefined => {
    const checked = validateRegistryForSave({ general: { alwaysSkills: [], reminders: [] }, skills })
    return checked.ok ? undefined : checked.error
  }

  assert.match(broken({ "a-skill": { priority: "urgent", brief: "b", nudge: "n" } }) ?? "", /Invalid priority "urgent".*Valid priorities: /)
  assert.match(broken({ "a-skill": { brief: 42, nudge: "n" } }) ?? "", /brief of the skill/)
  assert.match(broken({ "a-skill": { brief: "b" } }) ?? "", /nudge of the skill/)
  assert.match(broken({ "a-skill": { nudge: "n" } }) ?? "", /brief of the skill/)
  assert.match(broken({ "a-skill": { brief: "b", nudge: "n", triggers: "edit" } }) ?? "", /triggers of the skill/)
  assert.match(broken({ "a-skill": { brief: "b", nudge: "n", triggers: [{ tools: "edit" }] } }) ?? "", /tools of a trigger/)
  assert.match(broken({ "a-skill": { brief: "b", nudge: "n", triggers: [{ commandMatches: 7 }] } }) ?? "", /commandMatches of a trigger/)
  // A registry without skills is valid; a skill with brief + nudge is valid.
  assert.equal(broken(undefined), undefined)
  assert.equal(broken({ "a-skill": { priority: "high", brief: "b", nudge: "n", triggers: [{ tools: ["edit"] }] } }), undefined)
})

test("SRQ-RIZ-044: a registry whose scope names a skill without an entry is refused, whatever the scope", () => {
  const skills = ["a-skill"]
  for (const [place, registry] of [
    ["the general layer", { general: { alwaysSkills: skills } }],
    ["the general layer", { general: { skills } }],
    ['the develop scope of the project handbook "shop"', { targets: { shop: { skills } } }],
    ['the develop scope of the project handbook "shop"', { targets: { shop: { scopes: { develop: { skills } } } } }],
    ['the use scope of the project handbook "shop"', { targets: { shop: { scopes: { use: { skills } } } } }],
    ['the domain "testing"', { domains: { testing: { skills } } }],
  ] as const) {
    const refused = validateRegistryForSave(registry)
    const error = refused.ok ? "" : refused.error
    assert.ok(error.includes('"a-skill"') && error.includes(place), `the refusal names the skill and ${place}: ${error}`)
    assert.match(error, /brief.*nudge/, "the refusal names the forms that are missing")
    const complete = { ...registry, skills: { "a-skill": { brief: "b", nudge: "n" } } }
    assert.equal(validateRegistryForSave(complete).ok, true, `${place} with the entry`)
    // A skill of a compiled rizzplay has its three forms in the deck.
    assert.equal(validateRegistryForSave(registry, { rizzplaySkills: skills }).ok, true, `${place} with a skill of a rizzplay`)
  }
  // The names of the skills are a list: anything else is refused before the names are read.
  for (const broken of [{ general: { alwaysSkills: {} } }, { general: { skills: "a-skill" } }, { targets: { shop: { skills: {} } } }]) {
    const refused = validateRegistryForSave(broken)
    assert.match(refused.ok ? "" : refused.error, /must be an array/, JSON.stringify(broken))
  }
})

test("the page carries the tab of the skills and the code that manages them", async () => {
  const dir = makeConfigDir()
  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
  try {
    const html = await (await fetch(`${ui.url}/`)).text()
    assert.match(html, /id="tabSkills"/)
    assert.match(html, /function renderSkillsTab\(\)/)
    assert.match(html, /skills-workbench/)
    assert.match(html, /skill-trigger-row/)
    assert.match(html, /prompt-matrix-table/)
    assert.match(html, /class="lc-disclosure prompt-forms"/)
    assert.match(html, /class="lc-disclosure match-fields-fold"/)
    assert.match(html, /\/api\/skills/)
    assert.match(html, /\/api\/skill-files/)
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("SRQ-RIZ-008: removing a skill in the Studio removes it from general.skills as well as every other scope", () => {
  const state = {
    registry: {
      general: {
        alwaysSkills: ["keep-always", "drop-skill"],
        skills: ["keep-general", "drop-skill"],
      },
      targets: {
        board: {
          skills: ["keep-flat", "drop-skill"],
          scopes: {
            develop: { skills: ["keep-dev", "drop-skill"] },
            use: { skills: ["keep-use", "drop-skill"] },
          },
        },
      },
      domains: {
        testing: { skills: ["keep-domain", "drop-skill"] },
      },
    },
  }
  const context = vm.createContext({ state, window: {} })
  vm.runInContext(SKILLS_VIEW, context)
  vm.runInContext('removeSkillEverywhere("drop-skill")', context)

  assert.deepEqual(state.registry.general.alwaysSkills, ["keep-always"])
  assert.deepEqual(state.registry.general.skills, ["keep-general"])
  assert.deepEqual(state.registry.targets.board.skills, ["keep-flat"])
  assert.deepEqual(state.registry.targets.board.scopes.develop.skills, ["keep-dev"])
  assert.deepEqual(state.registry.targets.board.scopes.use.skills, ["keep-use"])
  assert.deepEqual(state.registry.domains.testing.skills, ["keep-domain"])
})
