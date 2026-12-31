import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { startRizzstructionsUiServer, type TargetRegistry } from "../src/index.js"
import { skillEntriesOf } from "./ui-registry-double.js"

/**
 * The view-only mode of the studio.
 *
 * A studio that shows the rules of the agent and never touches them: the server
 * refuses every request that changes something, and the page offers nothing to
 * change. The mode is switched on explicitly - without the option the studio
 * behaves as it always did.
 */

const REGISTRY: TargetRegistry = {
  skills: skillEntriesOf("follow-project-conventions"),
  general: {
    alwaysSkills: ["follow-project-conventions"],
    reminders: [{ id: "precise", title: "PRECISE CHANGES", enabled: true, forms: { full: "Long precise rule.", brief: "Long precise rule.", nudge: "Short precise." } }],
  },
  targets: {
    board: {
      colour: "error",
      description: "Homelab board `homelab-host` (192.0.2.10).",
      match: { hosts: ["192.0.2.10"] },
    },
  },
}

/** A scratch world: a directory with the registry of the studio. */
function scratchWorld(): { dir: string; targetsPath: string } {
  const dir = mkdtempSync(join(tmpdir(), "rizz-view-only-"))
  const targetsPath = join(dir, "targets.json")
  writeFileSync(targetsPath, JSON.stringify(REGISTRY, null, 2))
  return { dir, targetsPath }
}

test("WF-RIZ-01: the view-only studio refuses every request that changes something", async () => {
  const { dir, targetsPath } = scratchWorld()
  const before = readFileSync(targetsPath, "utf8")

  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0, viewOnly: true })
  try {
    // The save is refused - with the token, because the refusal is about the
    // mode and not about the token.
    const save = await fetch(`${ui.url}/api/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: JSON.stringify({ registry: REGISTRY }),
    })
    assert.equal(save.status, 403)
    assert.match(readFileSync(targetsPath, "utf8"), /PRECISE CHANGES/)
    assert.equal(readFileSync(targetsPath, "utf8"), before)

    // Browser-side server shutdown is never exposed: the studio stays up and shows the rules.
    const shutdown = await fetch(`${ui.url}/api/shutdown`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: "{}",
    })
    assert.equal(shutdown.status, 404)

    // The studio is still there.
    const health = await fetch(`${ui.url}/healthz`)
    assert.equal(health.status, 200)
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the view-only page offers no way to change the rules", async () => {
  const { dir } = scratchWorld()

  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0, viewOnly: true })
  try {
    const html = await (await fetch(`${ui.url}/`)).text()
    assert.match(html, /view-only-note/)
    assert.match(html, /class="view-only"/)
    assert.doesNotMatch(html, /id="saveBtn"/)
    assert.doesNotMatch(html, /id="saveErrorBox"/)
    assert.doesNotMatch(html, /id="closeBtn"/)

    // The state says that the studio is view-only, so the page and the server
    // agree on it.
    const state = (await (await fetch(`${ui.url}/api/state`)).json()) as { viewOnly?: boolean }
    assert.equal(state.viewOnly, true)
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the view-only page keeps the controls of the live context mix alive", async () => {
  const { dir } = scratchWorld()

  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0, viewOnly: true })
  try {
    const html = await (await fetch(`${ui.url}/`)).text()
    assert.doesNotMatch(html, /\.disabled\s*=\s*true/, "the view-only mode disables no control of the page")
    assert.match(html, /activeTab !== "sessions"/, "the tab of the mix stays interactive in the view-only mode")
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("without the option nothing is different", async () => {
  const { dir, targetsPath } = scratchWorld()

  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
  try {
    // The editable page offers Save & Apply and never exposes browser-side server shutdown.
    const html = await (await fetch(`${ui.url}/`)).text()
    assert.match(html, /id="saveBtn"/)
    assert.doesNotMatch(html, /id="closeBtn"/)
    assert.doesNotMatch(html, /Close Studio/)
    assert.doesNotMatch(html, /View-only: this studio/)

    const state = (await (await fetch(`${ui.url}/api/state`)).json()) as { viewOnly?: boolean }
    assert.notEqual(state.viewOnly, true)

    // The save works as it always did.
    const edited: TargetRegistry = {
      ...REGISTRY,
      general: {
        ...REGISTRY.general,
        reminders: [
          ...REGISTRY.general!.reminders!,
          { id: "stay-on-task", title: "STAY ON TASK", enabled: true, forms: { full: "Do not stray.", brief: "Do not stray.", nudge: "Stay on task." } },
        ],
      },
    }
    const save = await fetch(`${ui.url}/api/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: JSON.stringify({ registry: edited }),
    })
    assert.equal(save.status, 200)
    const saved = JSON.parse(readFileSync(targetsPath, "utf8")) as TargetRegistry
    assert.equal(saved.general?.reminders?.length, 2)
    assert.equal(saved.general?.reminders?.[1]?.id, "stay-on-task")

    // Browser-side shutdown is not exposed in editable mode either.
    const shutdown = await fetch(`${ui.url}/api/shutdown`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: "{}",
    })
    assert.equal(shutdown.status, 404)
    const health = await fetch(`${ui.url}/healthz`)
    assert.equal(health.status, 200)
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
