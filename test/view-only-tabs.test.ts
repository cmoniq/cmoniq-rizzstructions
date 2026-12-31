import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { startRizzstructionsUiServer } from "../src/index.js"
import { renderReadOnlyTabs } from "../src/ui/read-only-view.js"
import type { StudioSkill } from "../src/ui/skills.js"
import type { TargetRegistry } from "../src/targets/types.js"

/**
 * The read-only variant of the editing tabs of the studio.
 *
 * A field that cannot be changed is still a field, and a page of fields cannot be
 * scanned. The view-only studio therefore shows the editing tabs as plain text, and the
 * forms of a prompt fold away behind a summary, so that a page of reminders can be read
 * at a glance.
 */

/** The controls of the editing tabs: none of them may survive in the read-only variant. */
const CONTROLS = ["<input", "<textarea", "<select", "<button"]

const REGISTRY: TargetRegistry = {
  general: {
    alwaysSkills: ["follow-project-conventions"],
    reminders: [
      {
        id: "precise",
        title: "PRECISE CHANGES",
        enabled: true,
        forms: { full: "Long precise rule.", brief: "Long precise rule.", nudge: "Short precise." },
      },
    ],
    conditionalInstructions: [
      {
        id: "stay-on-task",
        label: "STAY ON TASK",
        on: "prompt",
        forms: { full: "Do not stray.", brief: "Do not stray.", nudge: "Stay on task." },
      },
    ],
  },
  targets: {
    board: {
      colour: "error",
      description: "The remote server of the grove.",
      match: { hosts: ["192.0.2.10"] },
      scopes: {
        develop: {
          rules: "targets/board/AGENTS.md",
          conditionalInstructions: [
            {
              id: "watch-the-board",
              label: "Watch the remote server",
              on: "prompt",
              forms: { full: "Watch it.", brief: "Watch it.", nudge: "Watch." },
            },
          ],
        },
      },
    },
  },
  domains: {
    grove: { description: "The grove of the remote server." },
  },
}

/** A usage manual that tool calls select. */
const MANUAL: TargetRegistry = {
  targets: { mail: { scopes: { use: { match: { commands: ["mailctl"], mcpServers: ["mail-server"] } } } } },
}

const SKILL: StudioSkill = {
  id: "follow-project-conventions",
  scope: { kind: "general" },
  alsoIn: [],
  path: "skills/follow-project-conventions/SKILL.md",
  description: "The conventions of the developer.",
  priority: "high",
  triggers: [{ tools: ["bash"] }],
  forms: {
    full: { text: "Long form of the skill.", source: "body", tokens: 12 },
    brief: { text: "Brief form of the skill.", source: "body", tokens: 4 },
    nudge: { text: "Nudge form of the skill.", source: "body", tokens: 2 },
  },
  missingForms: [],
  orphan: false,
}

/** The read-only tabs of a registry with a skill in it. */
function readOnlyTabs() {
  return renderReadOnlyTabs(REGISTRY, [SKILL])
}

test("the read-only tabs hold no control at all (WF-RIZ-01, WF-RIZ-02)", () => {
  const tabs = readOnlyTabs()
  for (const [key, html] of Object.entries(tabs)) {
    for (const control of CONTROLS) {
      assert.equal(html.includes(control), false, `${key} holds ${control}`)
    }
  }
})

test("the read-only tabs show the rules as text", () => {
  const tabs = readOnlyTabs()
  assert.match(tabs.general, /PRECISE CHANGES/)
  assert.match(tabs.general, /follow-project-conventions/)
  assert.match(tabs.general, /Do not stray\./)
  assert.match(tabs.targets, /The remote server of the grove\./)
  assert.match(tabs.targets, /targets\/board\/AGENTS\.md/)
  assert.match(tabs.targets, /Watch the remote server/)
  assert.match(tabs.domains, /The grove of the remote server\./)
  assert.match(tabs.skills, /The conventions of the developer\./)
  assert.match(tabs.skills, /Long form of the skill\./)
})

test("the read-only tabs show the situation of a skill and the reading that brings it", () => {
  const waiting: StudioSkill = { ...SKILL, situation: "you fix a bug", triggers: [{ requestMatches: "bugs?" }] }
  const { skills } = renderReadOnlyTabs(REGISTRY, [waiting])
  assert.match(skills, /when you fix a bug/)
  assert.match(skills, /reading: bugs\?/)
})

test("the read-only tabs show what selects a usage manual", () => {
  assert.match(renderReadOnlyTabs(MANUAL, []).targets, /commands: mailctl · MCP servers: mail-server/)
})

test("the forms of a prompt fold away", () => {
  const tabs = readOnlyTabs()
  assert.match(tabs.general, /<details class="lc-disclosure prompt-forms"><summary>Forms<\/summary>/)
  // The text of the form sits inside the summary that folds it away.
  const details = /<details class="lc-disclosure prompt-forms">([\s\S]*?)<\/details>/.exec(tabs.general)
  assert.ok(details, "the general tab holds no folded forms")
  assert.match(details[1], /Long precise rule\./)
  assert.match(details[1], /Short precise\./)
})

/** The read-only tabs of a served page, as the page carries them. */
function servedReadOnlyTabs(html: string): Record<string, string> {
  const line = /const READ_ONLY_TABS = (.*);$/m.exec(html)
  assert.ok(line, "the served page carries no read-only tabs")
  return JSON.parse(line[1]) as Record<string, string>
}

test("the served view-only page carries the read-only tabs", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-read-only-tabs-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(REGISTRY, null, 2))

  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0, viewOnly: true })
  try {
    const html = await (await fetch(`${ui.url}/`)).text()
    const tabs = servedReadOnlyTabs(html)
    assert.deepEqual(Object.keys(tabs).sort(), ["domains", "general", "skills", "targets"])
    for (const [key, tab] of Object.entries(tabs)) {
      for (const control of CONTROLS) {
        assert.equal(tab.includes(control), false, `${key} holds ${control}`)
      }
    }
    assert.match(tabs.general, /PRECISE CHANGES/)
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the normal studio keeps its editing controls", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-read-only-tabs-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(REGISTRY, null, 2))

  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
  try {
    const html = await (await fetch(`${ui.url}/`)).text()
    // Without the mode there are no read-only tabs: the page draws the editing tabs
    // itself, with their controls.
    assert.deepEqual(servedReadOnlyTabs(html), {})
    assert.match(html, /id="alwaysSkills"/)
    assert.match(html, /id="saveBtn"/)
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
