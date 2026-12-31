/**
 * The studio server.
 *
 * The server serves the page, keeps the CSRF gate, answers the dry run of the project handbook
 * and writes the playbook as a whole.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createContext, runInContext } from "node:vm"
import { setCmoniqToolUi } from "@cmoniq/cmoniq-config"
import { startRizzstructionsUiServer, type TargetRegistry } from "../src/index.js"
import { STUDIO_CLIENT_INFO, STUDIO_INFO_FLAVORS } from "../src/ui/studio-client-info.js"
import { STUDIO_CLIENT_SHELL } from "../src/ui/studio-client-shell.js"
import { studioClientState } from "../src/ui/studio-client-state.js"
import { BASE_REGISTRY } from "./ui-registry-double.js"

test("WF-RIZ-01: rizzstructions ui MVP server serves HTML, enforces CSRF, dry-runs targets, and saves atomically", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-ui-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(BASE_REGISTRY, null, 2))

  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
  try {
    // 1. Serves HTML studio with brand mark, theme toggle, concise tabs, hidden Cockpits, no Close Studio
    const htmlRes = await fetch(`${ui.url}/`)
    assert.equal(htmlRes.status, 200)
    const html = await htmlRes.text()
    assert.match(html, /rizzstructions studio/)
    assert.match(html, /data-theme="dark"/)
    assert.match(html, /href="\/rizzstructions\.svg"/)
    assert.match(html, /src="\/lockup-dark\.svg"/)
    assert.match(html, /src="\/lockup-light\.svg"/)
    assert.match(html, /class="lc-bar-sub"/)
    assert.match(html, /id="themeToggleBtn"[^>]*class="lc-theme-toggle"/)
    assert.match(html, /id="cockpitsAnchor" class="lc-brand-switcher"/)
    assert.match(html, /id="cockpitsMenuBtn" class="lc-brand-switcher-trigger"[^>]*disabled/)
    assert.match(html, /<dialog id="cockpitsPalette" class="lc-dialog cockpits-dialog"/)
    assert.match(html, /<h2 class="lc-info-dialog-title" id="cockpitsPaletteTitle">Command palette<\/h2>/)
    assert.match(html, /<div class="lc-dialog-foot cockpits-dialog-foot">/)
    assert.match(html, /collectStudioPaletteActions/)
    assert.match(html, /Open UI guide/)
    assert.match(html, /id="infoOpenBtn" class="lc-info-trigger lc-pane-hide"/)
    assert.match(html, /id="saveErrorBox" class="lc-explain-box bad save-error-box" role="alert" hidden/)
    assert.match(html, /id="infoModalLayer" class="lc-modal-layer"/)
    assert.match(html, /id="infoDialog" class="lc-info-dialog"/)
    const byFlavor = new Map(STUDIO_INFO_FLAVORS.map((f) => [f.id, f]))
    const walkFlavor = (id: string, seen: Set<string>): void => {
      assert.ok(!seen.has(id), `cycle at ${id}`)
      const entry = byFlavor.get(id)
      assert.ok(entry, `dangling flavor ${id}`)
      assert.ok(html.includes(`id="${entry.anchor.replace(/^#/, "")}"`), `missing live anchor ${entry.anchor}`)
      seen.add(id)
      for (const childId of entry.children ?? []) {
        assert.ok(STUDIO_CLIENT_INFO.includes(`"data-part": "${childId}"`), `missing data-part="${childId}"`)
        walkFlavor(childId, new Set(seen))
      }
    }
    for (const flavor of STUDIO_INFO_FLAVORS) walkFlavor(flavor.id, new Set())
    assert.doesNotMatch(html, /id="closeBtn"|Close Studio/)
    assert.doesNotMatch(html, /class="lc-bar-path"/)
    assert.match(html, /class="lc-disclosure config-path-disclosure"/)
    assert.match(html, />General<\/button>/)
    assert.match(html, />Handbooks &amp; Manuals<\/button>/)
    assert.match(html, />Live Mix<\/button>/)

    const svgRes = await fetch(`${ui.url}/rizzstructions.svg`)
    assert.equal(svgRes.status, 200)
    assert.match(svgRes.headers.get("content-type") ?? "", /image\/svg\+xml/)
    assert.match(await svgRes.text(), /<svg\b[^>]*viewBox="0 0 32 32"/)

    for (const lockupPath of [
      "/lockup-dark.svg",
      "/lockup-light.svg",
      "/brands/lockup-wotter-dark.svg",
      "/brands/lockup-wotter-light.svg",
    ]) {
      const lockupRes = await fetch(`${ui.url}${lockupPath}`)
      assert.equal(lockupRes.status, 200)
      assert.match(lockupRes.headers.get("content-type") ?? "", /image\/svg\+xml/)
      assert.match(await lockupRes.text(), /<svg\b/)
    }
    assert.equal((await fetch(`${ui.url}/brands/lockup-nonexistent-dark.svg`)).status, 404)
    assert.match(html, /lc-brand-switcher-row-brand/)

    // 2. Returns current state + auto-extracted signals
    const stateRes = await fetch(`${ui.url}/api/state`)
    const stateBody = (await stateRes.json()) as { registry: TargetRegistry; signals: Record<string, any> }
    assert.equal(stateBody.registry.general?.reminders?.length, 2)
    assert.equal(stateBody.signals.board.hosts.includes("192.0.2.10"), true)

    // 3. Rejects POST without CSRF token
    const badRes = await fetch(`${ui.url}/api/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ registry: BASE_REGISTRY }),
    })
    assert.equal(badRes.status, 403)

    // 4. Dry-run target test works on draft registry
    const testRes = await fetch(`${ui.url}/api/test-target`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: JSON.stringify({ registry: BASE_REGISTRY, text: "check 192.0.2.10" }),
    })
    const testBody = (await testRes.json()) as {
      handbooks: Array<{ id: string; role: string; score: number; reasons: string[] }>; competitors: Array<{ id: string; why: string }>
      useTargets: Array<{ id: string }>
    }
    assert.deepEqual(testBody.handbooks.map((h) => [h.id, h.role]), [["board", "nested"]])
    assert.deepEqual(testBody.competitors, [])
    assert.deepEqual(testBody.useTargets, [])

    // 5. Save persists edited reminders & target conditional instructions to targets.json
    const updated: TargetRegistry = {
      ...BASE_REGISTRY,
      general: {
        ...BASE_REGISTRY.general,
        reminders: [
          ...BASE_REGISTRY.general!.reminders!,
          { id: "stay-on-task", title: "STAY ON TASK", enabled: true, forms: { full: "Do not stray.", brief: "Do not stray.", nudge: "Stay on task." } },
        ],
      },
    }
    const saveRes = await fetch(`${ui.url}/api/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: JSON.stringify({ registry: updated }),
    })
    assert.equal(saveRes.status, 200)
    const savedOnDisk = JSON.parse(readFileSync(join(dir, "targets.json"), "utf8")) as TargetRegistry
    assert.equal(savedOnDisk.general?.reminders?.length, 3)
    assert.equal(savedOnDisk.general?.reminders?.[2]?.id, "stay-on-task")
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("rizzstructions studio GET /api/cockpits dynamically expands and shrinks as sibling UIs start and stop", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-live-cockpits-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(BASE_REGISTRY, null, 2))
  const toolsFile = join(dir, "cmoniq-tools.json")
  const env = { ...process.env, CMONIQ_TOOLS_FILE: toolsFile }

  const sibling = createServer((req, res) => {
    if (req.url === "/healthz") {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ ok: true, service: "reqcoon" }))
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise<void>((resolve) => sibling.listen(0, "127.0.0.1", () => resolve()))
  const closeSibling = async () => {
    if (!sibling.listening) return
    await new Promise<void>((resolve) => {
      sibling.closeAllConnections?.()
      sibling.close(() => resolve())
    })
  }
  let ui: Awaited<ReturnType<typeof startRizzstructionsUiServer>> | undefined

  try {
    const sibUrl = `http://127.0.0.1:${(sibling.address() as { port: number }).port}`
    ui = await startRizzstructionsUiServer({ configDir: dir, port: 0, env })
    const empty = (await (await fetch(`${ui.url}/api/cockpits?refresh=1`)).json()) as {
      available: Array<{ tool: string; label: string; url: string }>
    }
    assert.deepEqual(empty.available, [])

    setCmoniqToolUi(toolsFile, "reqcoon", { uiUrl: sibUrl, uiLabel: "Reqcoon Cockpit", uiHealthPath: "/healthz" })
    const expanded = (await (await fetch(`${ui.url}/api/cockpits?refresh=1`)).json()) as {
      available: Array<{ tool: string; label: string; url: string }>
    }
    assert.deepEqual(expanded.available, [{ tool: "reqcoon", label: "Reqcoon Cockpit", url: sibUrl }])

    await closeSibling()
    const shrunk = (await (await fetch(`${ui.url}/api/cockpits?refresh=1`)).json()) as {
      available: Array<{ tool: string; label: string; url: string }>
    }
    assert.deepEqual(shrunk.available, [])
  } finally {
    await closeSibling()
    await ui?.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("Save & Apply renders persistent lc-explain-box errors and keeps dirty when /api/save or skill-file persistence fails (WF-RIZ-01)", async () => {
  type Handler = () => Promise<void> | void
  const listeners = new Map<string, Handler[]>()
  const makeEl = (id: string, hidden = false) => {
    const classes = new Set<string>()
    return {
      id,
      hidden,
      textContent: "",
      className: "",
      href: "",
      classList: {
        add: (c: string) => classes.add(c),
        remove: (c: string) => classes.delete(c),
        has: (c: string) => classes.has(c),
      },
      addEventListener: (_evt: string, fn: Handler) => {
        const list = listeners.get(id) ?? []
        list.push(fn)
        listeners.set(id, list)
      },
      setAttribute: () => {},
      removeAttribute: () => {},
    }
  }
  const els = {
    dirtyBadge: makeEl("dirtyBadge"),
    saveBtn: makeEl("saveBtn"),
    saveErrorBox: makeEl("saveErrorBox", true),
    saveErrorText: makeEl("saveErrorText"),
    saveErrorDismiss: makeEl("saveErrorDismiss"),
    toast: makeEl("toast", true),
    app: makeEl("app"),
  }
  let saveResponse = { ok: true, status: 200, body: { ok: true, reloaded: ["opencode"] } as Record<string, unknown> }
  let skillResult: { ok: boolean; error?: string } = { ok: false, error: "skill disk full" }

  const sandbox: Record<string, unknown> = {
    window: {
      location: { href: "http://127.0.0.1:4174/", search: "", hash: "" },
      innerWidth: 1280,
      addEventListener: () => {},
      dispatchEvent: () => {},
      STUDIO_SKILLS: { persist: async () => skillResult },
      STUDIO_RIZZDECKS: { persist: async () => ({ ok: true, results: [] }) },
    },
    document: {
      documentElement: { getAttribute: () => "dark", setAttribute: () => {}, removeAttribute: () => {} },
      getElementById: (id: string) => (els as Record<string, unknown>)[id] ?? null,
      querySelectorAll: () => [],
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    history: { replaceState: () => {} },
    CustomEvent: class { constructor(public type: string, public init?: unknown) {} },
    URL,
    URLSearchParams,
    setTimeout: () => 1,
    clearTimeout: () => {},
    bindTabs: () => {},
    applyTabState: () => {},
    studioTabContent: () => "",
    bindEvents: () => {},
    fetch: async (url: string) => {
      if (url === "/api/state") {
        return { ok: true, status: 200, json: async () => ({ registry: BASE_REGISTRY, signals: {}, governed: [] }) }
      }
      return { ok: saveResponse.ok, status: saveResponse.status, json: async () => saveResponse.body }
    },
  }
  const ctx = createContext(sandbox)
  runInContext(`${studioClientState("nonce-1", false, "{}", {})}\n${STUDIO_CLIENT_SHELL}`, ctx)
  await new Promise((r) => setTimeout(r, 10))

  // 1. Skill file write failure after /api/save 200 must keep dirty and show #saveErrorBox (never success toast)
  runInContext("markDirty();", ctx)
  assert.equal(els.dirtyBadge.classList.has("dirty"), true)
  for (const fn of listeners.get("saveBtn") ?? []) await fn()
  assert.equal(els.saveErrorBox.hidden, false)
  assert.equal(els.saveErrorText.textContent, "skill disk full")
  assert.equal(els.dirtyBadge.classList.has("dirty"), true)
  assert.equal(els.toast.hidden, true)

  // Dismiss hides the error banner
  for (const fn of listeners.get("saveErrorDismiss") ?? []) await fn()
  assert.equal(els.saveErrorBox.hidden, true)

  // 2. /api/save validation failure renders persistent #saveErrorBox and preserves dirty
  saveResponse = { ok: false, status: 400, body: { ok: false, error: "missing brief form" } }
  for (const fn of listeners.get("saveBtn") ?? []) await fn()
  assert.equal(els.saveErrorBox.hidden, false)
  assert.equal(els.saveErrorText.textContent, "missing brief form")
  assert.equal(els.dirtyBadge.classList.has("dirty"), true)

  // 3. When both succeed, error clears, dirty clears, and success toast appears
  saveResponse = { ok: true, status: 200, body: { ok: true, reloaded: ["opencode"] } }
  skillResult = { ok: true }
  for (const fn of listeners.get("saveBtn") ?? []) await fn()
  assert.equal(els.saveErrorBox.hidden, true)
  assert.equal(els.dirtyBadge.classList.has("dirty"), false)
  assert.match(els.toast.textContent, /Saved & reloaded/)
})
