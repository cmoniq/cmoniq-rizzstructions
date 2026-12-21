import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { createContext, runInContext } from "node:vm"
import { refreshRizzplays } from "../src/rizzplays/refresh.js"
import { startRizzstructionsUiServer } from "../src/ui/server.js"
import { GOVERNED_VIEW } from "../src/ui/governed-view.js"
import { machine, pushEntry, writeDeck, writePushModule, writeRegistry } from "./rizzplays-test-machine.js"

/**
 * The prompts of the rizzplays are read-only in the studio.
 *
 * The prompts of a rizzplay belong to the tool that governs them: the next compilation of the
 * deck writes them again, so an edit of them would be an edit that is lost without a word.
 * The studio shows them with the badge of their tool, offers no way to change them, and
 * refuses a save that touches one of them.
 */

/** The id of a prompt of the rizzplay of the tool "demo". */
const GOVERNED_REMINDER = "rizzplay:demo:reminder:demo-reminder"

/** A machine with a written rizzplay of the tool "demo" and a registry of the user. */
async function governedMachine(): Promise<{ env: NodeJS.ProcessEnv; dir: string; configDir: string }> {
  const { env, dir } = machine()
  const deck = join(dir, "decks", "demo")
  writeDeck(deck, "demo")
  const pushModule = writePushModule(dir, "demo")
  writeRegistry(env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    demo: { rizzdeck: deck, governedBy: "rizzstructions", pushFunction: pushEntry(dir, "demo") },
  })
  await refreshRizzplays(env)
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  writeFileSync(
    join(configDir, "targets.json"),
    JSON.stringify(
      {
        general: { alwaysSkills: [], reminders: [] },
        targets: { board: { colour: "error", description: "The board of the house." } },
        domains: {},
      },
      null,
      2,
    ),
    "utf8",
  )
  return { env, dir, configDir }
}

/** The prompts of the rizzplays, as the studio serves them. */
interface GovernedPrompt {
  id: string
  tool: string
  kind: string
  label: string
  forms: { full: string; brief: string; nudge: string }
}

test("the studio renders the badge of the tool that governs a prompt", () => {
  const prompts: GovernedPrompt[] = [
    {
      id: GOVERNED_REMINDER,
      tool: "demo",
      kind: "reminder",
      label: "The demo reminder",
      forms: { full: "full words", brief: "brief words", nudge: "nudge words" },
    },
  ]
  const context = createContext({
    state: { governed: prompts },
    esc: (value: unknown) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"),
  })
  runInContext(GOVERNED_VIEW, context)
  const html = (context as unknown as { renderGovernedPrompts(): string }).renderGovernedPrompts()

  assert.match(html, /governed by demo/, "the badge names the tool that governs the prompt")
  assert.match(html, /class="governed-badge"/)
  assert.match(html, /The demo reminder/)
  assert.match(html, /full words/)
  // Every control of the card is disabled: the prompt is not the user's to change.
  assert.doesNotMatch(html, /<(input|textarea|button)(?![^>]*disabled)/, "a control of the card is not disabled")
})

test("the studio serves the prompts of the rizzplays with their tool", async () => {
  const { env, dir } = await governedMachine()
  const studio = await startRizzstructionsUiServer({
    configDir: env["RIZZSTRUCTIONS_CONFIG_DIR"]!,
    port: 0,
    env,
  })
  try {
    const state = (await (await fetch(`${studio.url}/api/state`)).json()) as { governed: GovernedPrompt[] }
    const prompt = state.governed.find((entry) => entry.id === GOVERNED_REMINDER)
    assert.ok(prompt, "the studio does not show the prompt of the rizzplay")
    assert.equal(prompt.tool, "demo")
    assert.equal(prompt.kind, "reminder")
  } finally {
    await studio.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the studio refuses a save that changes a prompt of a rizzplay", async () => {
  const { env, dir, configDir } = await governedMachine()
  const studio = await startRizzstructionsUiServer({ configDir, port: 0, env })
  try {
    const state = (await (await fetch(`${studio.url}/api/state`)).json()) as {
      registry: unknown
      governed: GovernedPrompt[]
    }
    const changed = state.governed.map((prompt) =>
      prompt.id === GOVERNED_REMINDER ? { ...prompt, forms: { ...prompt.forms, full: "words of my own" } } : prompt,
    )

    const save = await fetch(`${studio.url}/api/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": studio.token },
      body: JSON.stringify({ registry: state.registry, governed: changed }),
    })

    assert.equal(save.status, 400)
    const refusal = (await save.json()) as { ok: boolean; error: string }
    assert.equal(refusal.ok, false)
    assert.match(refusal.error, /is governed by demo/)
    assert.match(refusal.error, /cannot change/)
  } finally {
    await studio.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the studio refuses a save that takes a prompt of a rizzplay away", async () => {
  const { env, dir, configDir } = await governedMachine()
  const studio = await startRizzstructionsUiServer({ configDir, port: 0, env })
  try {
    const state = (await (await fetch(`${studio.url}/api/state`)).json()) as { registry: unknown }

    const save = await fetch(`${studio.url}/api/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": studio.token },
      body: JSON.stringify({ registry: state.registry, governed: [] }),
    })

    assert.equal(save.status, 400)
    const refusal = (await save.json()) as { error: string }
    assert.match(refusal.error, /is governed by demo/)
    assert.match(refusal.error, /cannot take/)
  } finally {
    await studio.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the studio refuses a registry that holds a prompt of a tool", async () => {
  const { env, dir, configDir } = await governedMachine()
  const studio = await startRizzstructionsUiServer({ configDir, port: 0, env })
  try {
    const registry = {
      general: {
        alwaysSkills: [],
        reminders: [
          {
            id: GOVERNED_REMINDER,
            title: "MINE NOW",
            enabled: true,
            forms: { full: "a", brief: "b", nudge: "c" },
          },
        ],
      },
      targets: {},
      domains: {},
    }

    const save = await fetch(`${studio.url}/api/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": studio.token },
      body: JSON.stringify({ registry, governed: [] }),
    })

    assert.equal(save.status, 400)
    const refusal = (await save.json()) as { error: string }
    assert.match(refusal.error, /is governed by demo/)

    // The registry of the user is untouched.
    const saved = JSON.parse(readFileSync(join(configDir, "targets.json"), "utf8"))
    assert.deepEqual(saved.general.reminders, [])
  } finally {
    await studio.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
