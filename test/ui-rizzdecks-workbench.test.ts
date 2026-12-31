/**
 * Contract, security, view-only, and Option A UI tests for the dedicated Rizzdecks
 * inspect-and-edit workbench (`SRQ-RIZ-081`, `SRQ-RIZ-082`, `SRQ-HRN-109`, `t-2e89d1`).
 */
import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createContext, runInContext } from "node:vm"
import { RIZZDECKS_VIEW } from "../src/ui/rizzdecks-view.js"
import { startRizzstructionsUiServer } from "../src/ui/server.js"
import { machine, writeRegistry } from "./rizzplays-test-machine.js"

function sampleDeck(tool: string, skillId: string, sliceBody: string): {
  document: Record<string, unknown>
  files: Record<string, string>
} {
  return {
    document: {
      schemaVersion: 1,
      tool,
      version: "1.0.0",
      configDefaults: { enabled: true },
      conditions: {
        activeTool: { eq: { path: "config.enabled", value: true } },
        cliOnly: { eq: { path: "target.surface", value: "cli" } },
      },
      skills: [
        {
          id: skillId,
          title: `${tool} Guide`,
          description: { base: `How to use ${tool}.` },
          rizzplay: {
            always: false,
            priority: "high",
            triggers: [{ promptMatches: `\\b${tool}\\b` }],
            forms: { brief: `Brief ${tool} guide.`, nudge: `Use ${tool}.` },
          },
          sections: [
            {
              id: "intro",
              heading: "Intro",
              slices: [{ file: "slices/intro.md", when: { condition: { name: "activeTool" } } }],
            },
          ],
        },
      ],
    },
    files: { "slices/intro.md": sliceBody },
  }
}

function writeDeckToDisk(baseDir: string, deck: { document: Record<string, unknown>; files: Record<string, string> }): void {
  const deckDir = join(baseDir, "rizzdeck")
  mkdirSync(join(deckDir, "slices"), { recursive: true })
  writeFileSync(join(deckDir, "rizzdeck.json"), `${JSON.stringify(deck.document, null, 2)}\n`, "utf8")
  for (const [rel, text] of Object.entries(deck.files)) {
    writeFileSync(join(deckDir, rel), text, "utf8")
  }
}

function createWorkbenchFixture() {
  const { env, dir } = machine()
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  const toolRoots = join(dir, "packages")
  const brandsDir = join(dir, "brands")
  const historyDir = join(dir, "history")
  mkdirSync(toolRoots, { recursive: true })
  mkdirSync(brandsDir, { recursive: true })
  mkdirSync(historyDir, { recursive: true })

  writeRegistry(env, { alpha: {}, beta: {} })

  // Tool rizzdeck with sibling compiled skills/ and rizzplay/ folders
  const alphaDir = join(toolRoots, "alpha")
  writeDeckToDisk(alphaDir, sampleDeck("alpha", "use-alpha", "Original alpha slice.\n"))
  mkdirSync(join(alphaDir, "skills"), { recursive: true })
  mkdirSync(join(alphaDir, "rizzplay"), { recursive: true })
  writeFileSync(join(alphaDir, "rizzplay", "alpha.json"), "{}\n", "utf8")

  // Shared rizzdeck inside configDir/rizzdecks/
  const sharedDir = join(configDir, "rizzdecks", "craft-style")
  writeDeckToDisk(sharedDir, sampleDeck("craft-style", "craft-guide", "Original shared craft slice.\n"))

  // Editable brand file for alpha
  writeFileSync(
    join(brandsDir, "alpha.json"),
    `${JSON.stringify({ toolName: "alpha", companions: [{ tool: "beta", gain: "Original pairing gain." }] }, null, 2)}\n`,
    "utf8",
  )

  return {
    env,
    dir,
    configDir,
    toolRoots,
    brandsDir,
    historyDir,
    alphaDir,
    sharedDir,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

test("WF-RIZ-03: discovers both tool and shared rizzdecks, live-compiles drafts, and saves atomically with pairings and outputs", async () => {
  const fx = createWorkbenchFixture()
  const ui = await startRizzstructionsUiServer({
    configDir: fx.configDir,
    port: 0,
    env: fx.env,
    historyDir: fx.historyDir,
    rizzdeckRoots: [fx.toolRoots],
    brandsDir: fx.brandsDir,
  })
  try {
    // 1. GET /api/rizzdecks returns both compiled report and editable tool + shared decks
    const listRes = await fetch(`${ui.url}/api/rizzdecks`)
    assert.equal(listRes.status, 200)
    const listed = (await listRes.json()) as {
      tools: { tool: string }[]
      decks: { id: string; tool: string; kind: string; brandEditable: boolean; companions: { tool: string; gain: string }[]; document: Record<string, unknown>; files: Record<string, string> }[]
    }
    assert.deepEqual(
      listed.decks.map((d) => [d.id, d.kind, d.brandEditable]),
      [
        ["tool:alpha", "tool", true],
        ["shared:craft-style", "shared", false],
      ],
    )
    const alpha = listed.decks[0]!
    assert.equal(alpha.files["slices/intro.md"], "Original alpha slice.\n")
    assert.deepEqual(alpha.companions, [{ tool: "beta", gain: "Original pairing gain." }])

    // 2. Live preview compiles unsaved slice edits and returns SKILL.md + rizzplay JSON
    const draftFiles = { ...alpha.files, "slices/intro.md": "Updated alpha rule from live workbench.\n" }
    const previewRes = await fetch(`${ui.url}/api/rizzdecks/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: JSON.stringify({ id: "tool:alpha", document: alpha.document, files: draftFiles, surface: "tools+cli" }),
    })
    assert.equal(previewRes.status, 200)
    const preview = (await previewRes.json()) as {
      ok: boolean
      inputHash: string
      skills: { skillId: string; content: string }[]
      rizzplay: { tool: string; skills: { forms: { full: string } }[] }
    }
    assert.equal(preview.ok, true)
    assert.ok(preview.inputHash.length >= 16)
    assert.match(preview.skills[0]!.content, /Updated alpha rule from live workbench\./)
    assert.match(preview.rizzplay.skills[0]!.forms.full, /Updated alpha rule from live workbench\./)

    // 3. Invalid draft fails loudly at preview without touching disk
    const brokenDoc = structuredClone(alpha.document)
    ;(brokenDoc["skills"] as Record<string, unknown>[])[0]!["sections"] = [
      { id: "broken", heading: "Broken", slices: [{ file: "slices/missing.md" }] },
    ]
    const badPreview = await fetch(`${ui.url}/api/rizzdecks/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: JSON.stringify({ id: "tool:alpha", document: brokenDoc, files: draftFiles }),
    })
    assert.equal(badPreview.status, 400)
    assert.match(((await badPreview.json()) as { error: string }).error, /slices\/missing\.md/)

    // 4. Atomic save persists edited deck, slice file, brand companions, and refreshes compiled outputs
    const nextCompanions = [
      { tool: "beta", gain: "Refined pairing gain." },
      { tool: "gamma", gain: "New companion pairing." },
    ]
    const saveRes = await fetch(`${ui.url}/api/rizzdecks/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: JSON.stringify({
        decks: [{ id: "tool:alpha", document: alpha.document, files: draftFiles, companions: nextCompanions }],
      }),
    })
    assert.equal(saveRes.status, 200)
    const saved = (await saveRes.json()) as { ok: boolean; results: { written: string[]; compiled: string[] }[] }
    assert.equal(saved.ok, true)
    assert.equal(readFileSync(join(fx.alphaDir, "rizzdeck", "slices", "intro.md"), "utf8"), "Updated alpha rule from live workbench.\n")
    const compiledSkill = readFileSync(join(fx.alphaDir, "skills", "use-alpha", "SKILL.md"), "utf8")
    assert.match(compiledSkill, /Updated alpha rule from live workbench\./)
    const compiledPlay = JSON.parse(readFileSync(join(fx.alphaDir, "rizzplay", "alpha.json"), "utf8")) as { tool: string }
    assert.equal(compiledPlay.tool, "alpha")
    const brandAfter = JSON.parse(readFileSync(join(fx.brandsDir, "alpha.json"), "utf8")) as {
      toolName: string
      companions: { tool: string; gain: string }[]
    }
    assert.equal(brandAfter.toolName, "alpha")
    assert.deepEqual(brandAfter.companions, nextCompanions)
  } finally {
    await ui.close()
    fx.cleanup()
  }
})

test("refuses path traversal, missing CSRF, broken companions, and view-only saves without mutating disk", async () => {
  const fx = createWorkbenchFixture()
  const ui = await startRizzstructionsUiServer({
    configDir: fx.configDir,
    port: 0,
    env: fx.env,
    historyDir: fx.historyDir,
    rizzdeckRoots: [fx.toolRoots],
    brandsDir: fx.brandsDir,
  })
  const viewOnlyUi = await startRizzstructionsUiServer({
    configDir: fx.configDir,
    port: 0,
    env: fx.env,
    historyDir: fx.historyDir,
    rizzdeckRoots: [fx.toolRoots],
    brandsDir: fx.brandsDir,
    viewOnly: true,
  })
  try {
    const { decks } = (await (await fetch(`${ui.url}/api/rizzdecks`)).json()) as {
      decks: { id: string; document: Record<string, unknown>; files: Record<string, string> }[]
    }
    const alpha = decks[0]!
    const sliceBefore = readFileSync(join(fx.alphaDir, "rizzdeck", "slices", "intro.md"), "utf8")

    // Missing CSRF -> 403
    const noCsrf = await fetch(`${ui.url}/api/rizzdecks/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decks: [{ id: "tool:alpha", document: alpha.document, files: alpha.files }] }),
    })
    assert.equal(noCsrf.status, 403)

    // Path traversal -> 400 and nothing written outside deck folder
    const escapeRes = await fetch(`${ui.url}/api/rizzdecks/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: JSON.stringify({
        decks: [{ id: "tool:alpha", document: alpha.document, files: { ...alpha.files, "../escaped.md": "pwned" } }],
      }),
    })
    assert.equal(escapeRes.status, 400)
    assert.equal(existsSync(join(fx.alphaDir, "escaped.md")), false)

    // Invalid companion (empty gain) -> 400 and slice file untouched (all-or-nothing atomicity)
    const badPairing = await fetch(`${ui.url}/api/rizzdecks/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: JSON.stringify({
        decks: [
          {
            id: "tool:alpha",
            document: alpha.document,
            files: { ...alpha.files, "slices/intro.md": "Must NOT be written!" },
            companions: [{ tool: "beta", gain: "   " }],
          },
        ],
      }),
    })
    assert.equal(badPairing.status, 400)
    assert.equal(readFileSync(join(fx.alphaDir, "rizzdeck", "slices", "intro.md"), "utf8"), sliceBefore)

    // view-only server -> 403 even with valid CSRF token
    const roSave = await fetch(`${viewOnlyUi.url}/api/rizzdecks/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": viewOnlyUi.token },
      body: JSON.stringify({
        decks: [{ id: "tool:alpha", document: alpha.document, files: { ...alpha.files, "slices/intro.md": "Blocked" } }],
      }),
    })
    assert.equal(roSave.status, 403)
    assert.equal(readFileSync(join(fx.alphaDir, "rizzdeck", "slices", "intro.md"), "utf8"), sliceBefore)
  } finally {
    await ui.close()
    await viewOnlyUi.close()
    fx.cleanup()
  }
})

test("renders Option A 2-pane tabbed workbench in editable mode and zero edit controls in view-only mode", async () => {
  const alpha = sampleDeck("alpha", "use-alpha", "Alpha slice text.\n")
  const shared = sampleDeck("craft-style", "craft-guide", "Shared slice text.\n")
  const payload = {
    tools: [{ tool: "alpha", rizzes: [], reactedToBy: [], mentionedBy: [], pairings: [] }],
    decks: [
      { id: "tool:alpha", tool: "alpha", kind: "tool", version: "1.0.0", source: "/a", folder: "/a", ...alpha, brandEditable: true, companions: [] },
      { id: "shared:craft-style", tool: "craft-style", kind: "shared", version: "1.0.0", source: "/s", folder: "/s", ...shared, brandEditable: false, companions: [] },
    ],
  }

  const runView = async (viewOnly: boolean): Promise<string> => {
    const ctx = createContext({
      VIEW_ONLY: viewOnly,
      activeTab: "rizzdecks",
      render: () => {},
      fetch: async () => ({ ok: true, status: 200, json: async () => payload }),
      esc: (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
      listToCsv: (arr: string[]) => (Array.isArray(arr) ? arr.join(", ") : ""),
    })
    runInContext(RIZZDECKS_VIEW, ctx)
    await (ctx as unknown as { loadRizzdecks(): Promise<void> }).loadRizzdecks()
    return (ctx as unknown as { renderRizzdecks(): string }).renderRizzdecks()
  }

  // Editable mode: Option A 2-pane master-detail with Tool + Shared decks and 4 inner tabs
  const editableHtml = await runView(false)
  assert.match(editableHtml, /class="rizzdecks-workbench"/)
  assert.match(editableHtml, /All \(2\)/)
  assert.match(editableHtml, /Tools \(1\)/)
  assert.match(editableHtml, /Shared \(1\)/)
  assert.match(editableHtml, /Tool Rizzdecks \(1\)/)
  assert.match(editableHtml, /Shared Rizzdecks \(1\)/)
  assert.match(editableHtml, /Slices &amp; Triggers \(1\)/)
  assert.match(editableHtml, /Conditions \(2\)/)
  assert.match(editableHtml, /Pairings \(0\)/)
  assert.match(editableHtml, /Compiled Preview/)

  // View-only mode: zero edit controls anywhere in the Rizzdecks tab, while still showing shared decks
  const viewOnlyHtml = await runView(true)
  assert.doesNotMatch(viewOnlyHtml, /<(input|textarea|button|select)/)
  assert.match(viewOnlyHtml, /Shared Rizzdecks \(1\)/)
  assert.match(viewOnlyHtml, /craft-style/)
  assert.match(viewOnlyHtml, /Shared slice text\./)
})

test("Rizzdecks workbench avoids ID collisions after deletions and preserves selection on cross-section slice moves", () => {
  const listeners = new Map<string, () => void>()
  const btn = (key: string) => ({ addEventListener: (ev: string, fn: () => void) => { if (ev === "click") listeners.set(key, fn) } })
  const row = (flatIdx: number) => ({
    dataset: { rdSliceFlat: String(flatIdx) },
    querySelector: (sel: string) => sel === ".rd-slice-up" ? btn(`up:${flatIdx}`) : sel === ".rd-slice-down" ? btn(`down:${flatIdx}`) : null,
  })
  const card = {
    dataset: { rdSidx: "0", rdEntry: "skill:use-alpha" },
    addEventListener: () => {},
    querySelector: (sel: string) => (sel === ".rd-add-slice" ? btn("add-slice") : null),
    querySelectorAll: (sel: string) => (sel === "[data-rd-slice-flat]" ? [0, 1, 2, 3, 4].map(row) : []),
  }
  const ctx = createContext({
    VIEW_ONLY: false, activeTab: "rizzdecks", render: () => {}, markDirty: () => {},
    esc: (v: unknown) => String(v ?? ""),
    listToCsv: (arr: string[]) => (Array.isArray(arr) ? arr.join(", ") : ""),
    csvToList: (s: string) => String(s || "").split(",").map((v) => v.trim()).filter(Boolean),
    document: {
      getElementById: (id: string) => id === "rdAddSkillBtn" ? btn("add-skill") : id === "rdAddReminderBtn" ? btn("add-reminder") : null,
      querySelectorAll: (sel: string) => (sel === "details[data-rd-sidx]" ? [card] : []),
    },
  })
  runInContext(RIZZDECKS_VIEW, ctx)
  runInContext(
    `RIZZDECKS.decks = [{ id: "tool:alpha", tool: "alpha", kind: "tool", document: { tool: "alpha",
      skills: [{ id: "alpha-skill-2", title: "Alpha", sections: [
        { id: "slice-2", heading: "Sec A", slices: [{ file: "a1.md" }, { file: "a2.md" }, { file: "a3.md" }] },
        { id: "slice-3", heading: "Sec B", slices: [{ file: "b1.md" }, { file: "b2.md" }] },
      ]}],
      reminders: [{ id: "reminder-2", title: "Existing", forms: { fullFile: "prompts/reminder-2.md", brief: "b", nudge: "n" } }],
    }, files: { "prompts/reminder-2.md": "KEEP ME" } }];
    RIZZDECKS.selectedId = "tool:alpha"; RIZZDECKS.innerTab = "slices"; bindRizzdecksEvents();`,
    ctx,
  )
  listeners.get("add-reminder")!()
  assert.equal(runInContext(`RIZZDECKS.decks[0].files["prompts/reminder-2.md"]`, ctx), "KEEP ME")
  assert.equal(runInContext(`RIZZDECKS.decks[0].document.reminders[1].id`, ctx), "reminder-3")
  listeners.get("add-skill")!()
  assert.equal(runInContext(`RIZZDECKS.decks[0].document.skills[1].id`, ctx), "alpha-skill-3")
  listeners.get("up:3")!()
  assert.equal(runInContext(`RIZZDECKS.selectedSliceBySkill["alpha-skill-2"]`, ctx), 0)
  assert.equal(runInContext(`RIZZDECKS.decks[0].document.skills[0].sections[0].slices[0].file`, ctx), "b1.md")
  listeners.get("down:1")!()
  assert.equal(runInContext(`RIZZDECKS.selectedSliceBySkill["alpha-skill-2"]`, ctx), 4)
  assert.equal(runInContext(`RIZZDECKS.decks[0].document.skills[0].sections[1].slices[1].file`, ctx), "b2.md")
})
