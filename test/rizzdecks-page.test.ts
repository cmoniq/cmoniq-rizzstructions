import test from "node:test"
import assert from "node:assert/strict"
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { createContext, runInContext } from "node:vm"
import { rizzplayPath, writeStoredRizzplay, type RizzplaySurface } from "../src/rizzplays/store.js"
import { RIZZDECKS_VIEW } from "../src/ui/rizzdecks-view.js"
import { startRizzstructionsUiServer } from "../src/ui/server.js"
import { machine, writeRegistry } from "./rizzplays-test-machine.js"

/**
 * The data of the tab "Rizzdecks": every rizz of the rizzplay store with its trigger as it is,
 * its deliveries and the Cmoniq tools it concerns, read through the studio as a browser does.
 */

const FORMS = { full: "full words", brief: "brief words", nudge: "nudge words" }

interface Rizz {
  id: string
  kind: string
  variants: { surfaces: string[]; events: unknown; trigger: unknown; conditions: unknown; followUpAction?: string; until?: unknown; priority: string; forms: typeof FORMS }[]
  deliveries: number
  lastDeliveredAt: number | null
  reactsTo: string[]
  mentions: string[]
}
interface Report {
  tools: { tool: string; rizzes: Rizz[]; reactedToBy: string[]; mentionedBy: string[] }[]
}

/** Put a rizzplay with these conditional instructions and reminders into the store. */
function store(env: NodeJS.ProcessEnv, tool: string, surface: RizzplaySurface, conditionalInstructions: unknown[], reminders: unknown[] = []): void {
  const path = rizzplayPath(env, tool, surface)
  mkdirSync(join(path, ".."), { recursive: true })
  const rizzplay = { schemaVersion: 1, tool, version: "1.0.0", sourceRizzdeck: "", inputHash: "h", readOnly: true, skills: [], reminders, conditionalInstructions }
  writeStoredRizzplay(path, { tool, surface, inputHash: "h", compiledAt: "2026-12-26T00:00:00Z", rizzplay } as never)
}

/** One line of a history that delivers these ids. */
function record(at: number, ...ids: string[]): string {
  return JSON.stringify({ seq: at, at, program: "p", session: "s", step: 1, moment: "prompt", deliveries: ids.map((id) => ({ id, form: "full", reason: "trigger", tokens: 1 })) }) + "\n"
}

/** Run a body against a studio with its own store, registry and histories. */
async function withStudio(body: (context: { env: NodeJS.ProcessEnv; history: string; url: string; report: () => Promise<Report> }) => Promise<void>): Promise<void> {
  const { env, dir } = machine()
  const history = join(dir, "history")
  mkdirSync(join(history, "archive"), { recursive: true })
  writeRegistry(env, { alpha: {}, beta: {}, gamma: {} })
  const studio = await startRizzstructionsUiServer({ configDir: env["RIZZSTRUCTIONS_CONFIG_DIR"]!, port: 0, env, historyDir: history })
  try {
    const report = async (): Promise<Report> => {
      const answer = await fetch(`${studio.url}/api/rizzdecks`)
      assert.equal(answer.status, 200)
      return (await answer.json()) as Report
    }
    await body({ env, history, url: studio.url, report })
  } finally {
    await studio.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

const toolOf = (report: Report, tool: string) => {
  const found = report.tools.find((entry) => entry.tool === tool)
  assert.ok(found, `the report holds no tool ${tool}`)
  return found
}

test("the studio offers the tab Rizzdecks and keeps the cards of General Reminders (WF-RIZ-02)", async () => {
  await withStudio(async ({ url }) => {
    const page = await (await fetch(`${url}/`)).text()
    assert.match(page, /<button id="tabRizzdecks"[^>]*>Rizzdecks<\/button>/)
    assert.match(page, /let html = renderGovernedPrompts\(\);/)
  })
})

test("a rizz is reported with its events, trigger, conditions and settings exactly as the rizzplay holds them", async () => {
  await withStudio(async ({ env, report }) => {
    const trigger = { when: { commandMatches: "(?:^|[\\s;&|(])git[ \\t]+push" }, any: [{ tools: ["bash"] }], followUpAction: "Land it." }
    const when = { condition: { name: "worktrees" } }
    store(env, "alpha", "any", [{ id: "land", title: "Land", on: ["tool.before"], when, trigger, until: "step-end", priority: "high", forms: FORMS }])
    const [rizz] = toolOf(await report(), "alpha").rizzes
    assert.ok(rizz)
    assert.equal(rizz.id, "rizzplay:alpha:instruction:land")
    assert.equal(rizz.kind, "instruction")
    assert.deepEqual(rizz.variants, [
      { surfaces: ["any"], events: ["tool.before"], trigger: { when: trigger.when, any: trigger.any }, conditions: when, followUpAction: "Land it.", until: "step-end", priority: "high", forms: FORMS },
    ])
  })
})

test("a rizz with different contents per surface is reported once with every content and its surface", async () => {
  await withStudio(async ({ env, report }) => {
    const same = { id: "same", title: "Same", priority: "normal", forms: FORMS }
    const other = (full: string) => ({ id: "other", title: "Other", priority: "normal", forms: { ...FORMS, full } })
    store(env, "alpha", "tools+cli", [same, other("call the tool")])
    store(env, "alpha", "cli", [same, other("call the command")])
    const rizzes = toolOf(await report(), "alpha").rizzes
    assert.equal(rizzes.length, 2)
    const variants = (id: string) => rizzes.find((rizz) => rizz.id.endsWith(id))!.variants
    assert.deepEqual(variants("same").map(({ surfaces }) => [...surfaces].sort()), [["cli", "tools+cli"]])
    assert.deepEqual(
      variants("other").map(({ surfaces, forms }) => [surfaces.join(), forms.full]).sort(),
      [["cli", "call the command"], ["tools+cli", "call the tool"]],
    )
  })
})

test("the deliveries are counted in the histories and in the archive, also after a history grew", async () => {
  await withStudio(async ({ env, history, report }) => {
    const instruction = (id: string) => ({ id, title: id, priority: "normal", forms: FORMS })
    store(env, "alpha", "any", [instruction("came"), instruction("absent")])
    const came = "rizzplay:alpha:instruction:came"
    writeFileSync(join(history, "p__s.jsonl"), record(200, came) + "{ broken\n" + record(100, "reminder:mine"))
    writeFileSync(join(history, "archive", "p__old.jsonl"), record(50, came, came))
    const state = async () => toolOf(await report(), "alpha").rizzes.map(({ id, deliveries, lastDeliveredAt }) => [id.split(":")[3], deliveries, lastDeliveredAt])
    assert.deepEqual(await state(), [["absent", 0, null], ["came", 3, 200]])
    // A line that is still being written counts once, when it is complete.
    const next = record(300, came)
    appendFileSync(join(history, "p__s.jsonl"), next.slice(0, 40))
    assert.deepEqual((await state())[1], ["came", 3, 200])
    appendFileSync(join(history, "p__s.jsonl"), next.slice(40))
    assert.deepEqual((await state())[1], ["came", 4, 300])
  })
})

test("a tool in the trigger or the conditions is reacted to, a tool only in the prompts is mentioned", async () => {
  await withStudio(async ({ env, report }) => {
    store(env, "alpha", "any", [
      { id: "both", title: "Both", trigger: { when: { commandMatches: "\\bbeta\\b" } }, priority: "normal", forms: { ...FORMS, full: "alpha asks beta and gamma" } },
      { id: "condition", title: "Condition", when: { toolEnabled: "gamma" }, priority: "normal", forms: FORMS },
      { id: "action", title: "Action", trigger: { when: { tools: ["x"] }, followUpAction: "Run beta." }, priority: "normal", forms: FORMS },
      { id: "part", title: "Part", priority: "normal", forms: { ...FORMS, full: "alphabeta and beta-max" } },
    ])
    const result = await report()
    const links = Object.fromEntries(toolOf(result, "alpha").rizzes.map(({ id, reactsTo, mentions }) => [id.split(":")[3], { reactsTo, mentions }]))
    assert.deepEqual(links, {
      action: { reactsTo: [], mentions: ["beta"] },
      both: { reactsTo: ["beta"], mentions: ["gamma"] },
      condition: { reactsTo: ["gamma"], mentions: [] },
      part: { reactsTo: [], mentions: [] },
    })
    // A tool without a rizzplay of its own still shows who concerns it.
    const beta = toolOf(result, "beta")
    assert.deepEqual(beta.rizzes, [])
    assert.deepEqual(beta.reactedToBy, ["rizzplay:alpha:instruction:both"])
    assert.deepEqual(beta.mentionedBy, ["rizzplay:alpha:instruction:action"])
  })
})

/** Draw the tab with this answer of the studio, as the browser does. */
async function drawTab(answer: { ok: boolean; status: number; json: () => Promise<unknown> }): Promise<string> {
  const context = createContext({
    activeTab: "rizzdecks",
    render: () => {},
    fetch: async () => answer,
    esc: (value: unknown) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
  })
  runInContext(RIZZDECKS_VIEW, context)
  await (context as unknown as { loadRizzdecks(): Promise<void> }).loadRizzdecks()
  return (context as unknown as { renderRizzdecks(): string }).renderRizzdecks()
}

test("the tab shows the trigger as it is, the deliveries or never, every surface and the links, and offers no control", async () => {
  const rizz = (id: string, more: object) => ({ id, kind: "instruction", title: id, deliveries: 0, lastDeliveredAt: null, reactsTo: [], mentions: [], variants: [], ...more })
  const variant = (surface: string, full: string) => ({ surfaces: [surface], events: ["tool.before"], trigger: { when: { commandMatches: "a<b|c" } }, priority: "high", until: "step-end", forms: { ...FORMS, full } })
  const html = await drawTab({
    ok: true,
    status: 200,
    json: async () => ({ tools: [
      { tool: "alpha", reactedToBy: [], mentionedBy: [], pairings: [{ tool: "beta", direction: "both", gains: [{ from: "alpha", gain: "less <noise>" }, { from: "beta", gain: "more sense" }] }], rizzes: [
        rizz("came", { deliveries: 78, lastDeliveredAt: 1, reactsTo: ["beta"], variants: [variant("cli", "one"), variant("tools+cli", "two")] }),
        rizz("absent", { variants: [variant("any", "three")] }),
      ] },
      { tool: "beta", reactedToBy: ["came"], mentionedBy: [], pairings: [], rizzes: [] },
    ] }),
  })
  assert.match(html, /&quot;commandMatches&quot;: &quot;a&lt;b\|c&quot;/)
  assert.match(html, /78×, last /)
  assert.match(html, /absent<\/strong>.*?<span class="lc-small-print">never<\/span>/)
  assert.match(html, /Surface<\/span><pre class="lc-text-well is-wrapped ro-pre">cli</)
  assert.match(html, /Surface<\/span><pre class="lc-text-well is-wrapped ro-pre">tools\+cli</)
  assert.match(html, /Reacts to<\/span><span class="ro-value">beta</)
  assert.match(html, /alpha ↔ beta<[\s\S]*less &lt;noise&gt;[\s\S]*more sense/)
  assert.match(html, /Reacted to by<\/span><span class="ro-value">came</)
  for (const text of ["one", "two", "three", "brief words", "nudge words", "tool.before", "step-end", "high"]) assert.ok(html.includes(text), text)
  assert.doesNotMatch(html, /<(input|textarea|button|select)/)
})

test("the tab names the reason when the report cannot be read", async () => {
  const html = await drawTab({ ok: false, status: 500, json: async () => ({ error: "the registry is broken" }) })
  assert.match(html, /could not be read: the registry is broken/)
})
