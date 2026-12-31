import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { startRizzstructionsUiServer } from "../src/index.js"
import { panelSandbox, type Sandbox } from "./studio-harness.js"

/**
 * The historic swimlane timeline inside the studio.
 *
 * The panel of the timeline is browser code, so the test runs it in a sandbox with a document
 * that remembers what was written into it and a fetch that answers like the studio. The test
 * reads the markup of the tab, the lanes of the timeline and the steps the studio serves.
 */

/** The scopes of a session that works in a project with a handbook. */
const SCOPES = { projectHandbooks: ["handbook"], usageManuals: [], craftDomains: [] }

/**
 * The records of a session: a skill that comes in two forms and a nudge.
 *
 * The time of a record is the time of now: a history without a record for two days belongs
 * to the archive, and the studio would not show it at all.
 */
function recordsOfSession(): Record<string, unknown>[] {
  const now = Date.now()
  return [
    {
      seq: 1,
      at: now,
      program: "opencode",
      session: "s1",
      step: 1,
      moment: "prompt",
      work: { tool: "bash", command: "ls" },
      scopes: SCOPES,
      activePrompts: [{ id: "skill:playwright-cli", scope: "handbook", priority: "high", windowState: "scope" }],
      transitions: [
        { id: "skill:playwright-cli", kind: "activated", reason: "trigger", followUpAction: "read the file again" },
      ],
      deliveries: [
        {
          id: "skill:playwright-cli:full",
          scope: "handbook",
          form: "full",
          reason: "trigger",
          tokens: 40,
          text: "the full rule",
        },
      ],
    },
    {
      seq: 2,
      at: now + 1000,
      program: "opencode",
      session: "s1",
      step: 2,
      moment: "post-tool",
      scopes: SCOPES,
      activePrompts: [{ id: "skill:playwright-cli", scope: "handbook", priority: "high", windowState: "scope" }],
      transitions: [],
      deliveries: [
        {
          id: "skill:playwright-cli:brief",
          scope: "handbook",
          form: "brief",
          reason: "trigger",
          tokens: 20,
          text: "the brief rule",
        },
      ],
    },
    {
      seq: 3,
      at: now + 2000,
      program: "opencode",
      session: "s1",
      step: 3,
      moment: "prompt",
      scopes: SCOPES,
      activePrompts: [{ id: "reminder:precise", scope: "", priority: "normal", windowState: "scope" }],
      transitions: [],
      deliveries: [{ id: "reminder:precise", scope: "", form: "nudge", reason: "trigger", tokens: 8, text: "a nudge" }],
    },
  ]
}

/** Put the session into the mix and the timeline of the sandbox. */
function setSession(panel: Sandbox): void {
  const records = JSON.stringify(recordsOfSession())
  panel.run(`mixSetSession("opencode", "s1", ${records})`)
  panel.run(`swimlaneSetSession("opencode", "s1", ${records})`)
}

test("the sessions tab of the studio carries the historic timeline (WF-RIZ-04)", () => {
  const panel = panelSandbox(recordsOfSession)
  const markup = String(panel.run("renderSessionsTab()"))
  assert.match(markup, /id="swimlaneCanvas"/)
  assert.match(markup, /id="swimlaneOverview"/)
  assert.match(markup, /id="swimlanePlayhead"/)
  assert.match(markup, /id="swimlaneAxis"/)
  assert.match(markup, /id="mixDetail"/, "the timeline shares the one detail panel of the mix")
  assert.doesNotMatch(markup, /id="swimlaneDetail"/, "the timeline has no detail panel of its own")
})

test("the timeline has one lane per prompt, for all its forms", () => {
  const panel = panelSandbox(recordsOfSession)
  setSession(panel)

  const lanes = String(
    panel.run("JSON.stringify(window.STUDIO_SWIMLANE.lanes().map((lane) => lane.id))"),
  )
  assert.equal(
    lanes,
    JSON.stringify(["reminder:precise", "skill:playwright-cli"]),
    "a skill is one lane for all its forms, and the lanes stand in the order of their scope",
  )

  const names = panel.element("swimlaneLanes").children.map((item) => item.children[0])
  assert.equal(names.length, 2, "the list of the lanes carries every lane")
  assert.equal(names[1]?.title, "skill:playwright-cli", "the full name of the lane stays with the lane")
})

test("TST-RIZ-058: studio Live Context Mix groups multi-handbook lanes by handbook in scope hue", () => {
  const now = Date.now()
  const multiRecords = [
    {
      seq: 1,
      at: now,
      program: "opencode",
      session: "multi-hb",
      step: 1,
      moment: "prompt",
      scopes: { projectHandbooks: ["repo-a", "nested-b"], usageManuals: [], craftDomains: [] },
      activePrompts: [
        { id: "rule:target:repo-a", scope: "target:repo-a", priority: "high", windowState: "scope" },
      ],
      transitions: [],
      deliveries: [
        { id: "rule:target:repo-a", scope: "target:repo-a", form: "full", reason: "activation", tokens: 40, text: "A rules" },
      ],
    },
    {
      seq: 2,
      at: now + 1000,
      program: "opencode",
      session: "multi-hb",
      step: 2,
      moment: "post-tool",
      scopes: { projectHandbooks: ["repo-a", "nested-b"], usageManuals: [], craftDomains: [] },
      activePrompts: [
        { id: "rule:target:nested-b", scope: "target:nested-b", priority: "high", windowState: "scope" },
      ],
      transitions: [],
      deliveries: [
        { id: "rule:target:nested-b", scope: "target:nested-b", form: "full", reason: "activation", tokens: 30, text: "B rules" },
      ],
    },
    {
      seq: 3,
      at: now + 2000,
      program: "opencode",
      session: "multi-hb",
      step: 3,
      moment: "post-tool",
      scopes: { projectHandbooks: ["repo-a", "nested-b"], usageManuals: [], craftDomains: [] },
      activePrompts: [
        { id: "repo-a:guard", scope: "target:repo-a", priority: "normal", windowState: "triggered" },
      ],
      transitions: [],
      deliveries: [
        { id: "repo-a:guard", scope: "target:repo-a", form: "brief", reason: "trigger", tokens: 12, text: "A guard" },
      ],
    },
  ]

  const panel = panelSandbox(() => multiRecords)
  const serialized = JSON.stringify(multiRecords)
  panel.run(`mixSetSession("opencode", "multi-hb", ${serialized})`)
  panel.run(`swimlaneSetSession("opencode", "multi-hb", ${serialized})`)

  const groups = JSON.parse(
    String(
      panel.run(
        "JSON.stringify(window.STUDIO_SWIMLANE.groups().map((g) => ({ key: g.key, kind: g.kind, handbook: g.handbook, ids: g.lanes.map((l) => l.id) })))",
      ),
    ),
  ) as { key: string; kind: string; handbook: string; ids: string[] }[]
  assert.deepEqual(groups, [
    { key: "projectHandbook:repo-a", kind: "projectHandbook", handbook: "repo-a", ids: ["rule:target:repo-a", "repo-a:guard"] },
    { key: "projectHandbook:nested-b", kind: "projectHandbook", handbook: "nested-b", ids: ["rule:target:nested-b"] },
  ])

  const items = panel.element("swimlaneLanes").children
  assert.deepEqual(
    items.map((item) => [item.children[0]?.dataset.prompt, item.dataset.handbook]),
    [
      ["rule:target:repo-a", "repo-a"],
      ["repo-a:guard", "repo-a"],
      ["rule:target:nested-b", "nested-b"],
    ],
  )
  for (const item of items) {
    assert.match(item.children[0]?.style.borderLeft ?? "", /hsl\(152,/, "every project-handbook lane keeps scope hue 152")
  }
})

test("the playhead of the timeline replays the session in the live view", () => {
  const panel = panelSandbox(recordsOfSession)
  setSession(panel)
  panel.run("swimlaneReplayTo(1)")

  const prompts = String(panel.run("JSON.stringify(MIX.prompts.map((prompt) => prompt.id))"))
  assert.equal(
    prompts,
    JSON.stringify(["skill:playwright-cli"]),
    "the live view shows the session as it stood at the playhead",
  )
})

test("the studio serves the steps of a session with and without their text", async () => {
  const configDir = mkdtempSync(join(tmpdir(), "rizz-swimlane-config-"))
  const stateDir = mkdtempSync(join(tmpdir(), "rizz-swimlane-state-"))
  const historyDir = join(stateDir, "history")
  mkdirSync(historyDir, { recursive: true })
  writeFileSync(
    join(historyDir, "opencode__s1.jsonl"),
    `${recordsOfSession().map((record) => JSON.stringify(record)).join("\n")}\n`,
    "utf8",
  )

  const ui = await startRizzstructionsUiServer({
    configDir,
    port: 0,
    env: { ...process.env, RIZZSTRUCTIONS_STATE_DIR: stateDir },
  })
  try {
    const withoutText = (await (
      await fetch(`${ui.url}/api/steps?program=opencode&session=s1`)
    ).json()) as Record<string, unknown>[]
    assert.equal(withoutText.length, 3)
    const deliveries = withoutText[0]?.deliveries as Record<string, unknown>[]
    assert.equal(deliveries[0]?.text, undefined, "the steps are served without the text of the injections")

    const withText = (await (
      await fetch(`${ui.url}/api/steps?program=opencode&session=s1&includeText=true`)
    ).json()) as Record<string, unknown>[]
    const texts = withText[0]?.deliveries as Record<string, unknown>[]
    assert.equal(texts[0]?.text, "the full rule", "the text comes when it is asked for")
  } finally {
    await ui.close()
    rmSync(configDir, { recursive: true, force: true })
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test("the view-only studio shows the timeline and changes nothing", async () => {
  const configDir = mkdtempSync(join(tmpdir(), "rizz-swimlane-view-config-"))
  const stateDir = mkdtempSync(join(tmpdir(), "rizz-swimlane-view-state-"))
  const historyDir = join(stateDir, "history")
  mkdirSync(historyDir, { recursive: true })
  writeFileSync(join(historyDir, "opencode__s1.jsonl"), `${JSON.stringify(recordsOfSession()[0])}\n`, "utf8")

  const ui = await startRizzstructionsUiServer({
    configDir,
    port: 0,
    viewOnly: true,
    env: { ...process.env, RIZZSTRUCTIONS_STATE_DIR: stateDir },
  })
  try {
    const steps = await fetch(`${ui.url}/api/steps?program=opencode&session=s1`)
    assert.equal(steps.status, 200, "the timeline is read-only and answers in the view-only mode")

    const save = await fetch(`${ui.url}/api/save`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": ui.token },
      body: JSON.stringify({ registry: { general: { reminders: [] }, targets: {} } }),
    })
    assert.equal(save.status, 403, "the view-only studio changes nothing")
  } finally {
    await ui.close()
    rmSync(configDir, { recursive: true, force: true })
    rmSync(stateDir, { recursive: true, force: true })
  }
})
