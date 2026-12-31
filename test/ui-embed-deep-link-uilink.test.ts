import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, it } from "node:test"
import vm from "node:vm"
import { setCmoniqToolUi } from "@cmoniq/cmoniq-config"
import { runCli } from "../src/cli.js"
import { runDoctor } from "../src/lifecycle/doctor.js"
import { startRizzstructionsUiServer } from "../src/ui/server.js"
import { STUDIO_CLIENT_SHELL } from "../src/ui/studio-client-shell.js"
import { buildRizzstructionsDiagnosticUiLink } from "../src/ui/ui-link.js"

describe("rizzstructions Studio ?embed=pane, #rizzdeck/#skill deep links, and diagnostic uiLink (WF-RIZ-01, WF-RIZ-03)", () => {
  it("renders data-embed=\"pane\" and #openFullLink on GET /?embed=pane and omits data-embed on GET /", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "rizz-embed-ui-"))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    writeFileSync(join(dir, "targets.json"), JSON.stringify({ general: { alwaysSkills: [], reminders: [] }, targets: {} }), "utf8")

    const server = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
    t.after(async () => {
      await server.close()
    })

    const paneHtml = await (await fetch(`${server.url}/?embed=pane`)).text()
    assert.match(paneHtml, /<html lang="en" data-theme="dark" data-embed="pane">/)
    assert.match(paneHtml, /id="openFullLink"[^>]*lc-pane-only/)
    assert.match(paneHtml, /studio-footer lc-pane-hide/)

    const fullHtml = await (await fetch(`${server.url}/`)).text()
    assert.match(fullHtml, /<html lang="en" data-theme="dark">/)
    assert.ok(!fullHtml.includes('data-theme="dark" data-embed="pane"'))
  })

  it("deep-links #rizzdeck=<id> and #skill=<id> with master-rail collapse below 760px or in ?embed=pane", async () => {
    const runShell = async (href: string, innerWidth: number) => {
      const url = new URL(href)
      const attrs = new Map<string, string>()
      const stored = new Map<string, string>()
      const replacedUrls: string[] = []
      const openFull = { href: "" }
      const calls: string[] = []
      const rizzdecks = { scopeFilter: "all", pendingDeepLink: null as string | null, tools: null as unknown }
      const skillsState = { selectedId: null as string | null, loaded: false }
      const sandbox: Record<string, unknown> = {
        URL,
        URLSearchParams,
        CustomEvent: class {
          constructor(public type: string, public detail?: unknown) {}
        },
        state: { registry: { targets: {}, domains: {} }, governed: [] },
        activeTab: "general",
        selectedDomain: null,
        selectedTarget: null,
        RIZZDECKS: rizzdecks,
        skillsState,
        window: {
          innerWidth,
          location: { href: url.href, search: url.search, hash: url.hash },
          addEventListener: () => {},
          dispatchEvent: () => {},
        },
        document: {
          documentElement: {
            setAttribute: (k: string, v: string) => attrs.set(k, v),
            removeAttribute: (k: string) => attrs.delete(k),
            getAttribute: (k: string) => attrs.get(k) ?? null,
          },
          getElementById: (id: string) => (id === "openFullLink" ? openFull : id === "app" ? { innerHTML: "" } : null),
        },
        localStorage: {
          getItem: () => null,
          setItem: (k: string, v: string) => stored.set(k, v),
        },
        history: {
          replaceState: (_s: unknown, _t: string, nextUrl?: string) => {
            if (typeof nextUrl === "string") replacedUrls.push(nextUrl)
          },
        },
        applyTabState: () => {},
        studioTabContent: () => "",
        bindEvents: () => {},
        bindTabs: () => {},
        loadState: () => Promise.resolve(),
        loadRizzdecks: () => {
          calls.push("loadRizzdecks")
          return Promise.resolve()
        },
        loadSkills: () => {
          calls.push("loadSkills")
          return Promise.resolve()
        },
      }
      vm.runInNewContext(STUDIO_CLIENT_SHELL, sandbox)
      await Promise.resolve()
      return { sandbox, attrs, stored, replacedUrls, openFull, calls, rizzdecks, skillsState }
    }

    const deckPane = await runShell("http://127.0.0.1:4174/?embed=pane&theme=light#rizzdeck=communication", 520)
    assert.equal(deckPane.attrs.get("data-embed"), "pane")
    assert.equal(deckPane.attrs.get("data-theme"), "light")
    assert.equal(deckPane.stored.get("rizzstructions-studio-theme"), "light")
    assert.equal(deckPane.replacedUrls[0], "/?embed=pane#rizzdeck=communication")
    assert.equal(deckPane.openFull.href, "http://127.0.0.1:4174/?theme=light#rizzdeck=communication")
    assert.equal(deckPane.sandbox.activeTab, "rizzdecks")
    assert.equal(deckPane.rizzdecks.pendingDeepLink, "communication")
    assert.equal(deckPane.sandbox.detailFocusMode, true)
    assert.deepEqual(deckPane.calls, ["loadRizzdecks"])

    const skillNarrow = await runShell("http://127.0.0.1:4174/#skill=web-design-ligne-claire", 640)
    assert.equal(skillNarrow.sandbox.activeTab, "skills")
    assert.equal(skillNarrow.skillsState.selectedId, "web-design-ligne-claire")
    assert.equal(skillNarrow.sandbox.detailFocusMode, true)
    assert.deepEqual(skillNarrow.calls, ["loadSkills"])

    const skillDesktop = await runShell("http://127.0.0.1:4174/#skill=web-design-ligne-claire", 1280)
    assert.equal(skillDesktop.sandbox.activeTab, "skills")
    assert.equal(skillDesktop.sandbox.detailFocusMode, false)
  })

  it("emits uiLink on doctor and trace --json diagnostics when rizzstructions uiUrl is registered, omitted when absent", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "rizz-diag-uilink-"))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const toolsFile = join(dir, "cmoniq-tools.json")
    const registeredEnv = { ...process.env, CMONIQ_TOOLS_FILE: toolsFile }
    const unregisteredEnv = { ...process.env, CMONIQ_TOOLS_FILE: join(dir, "missing.json") }

    setCmoniqToolUi(toolsFile, "rizzstructions", {
      uiUrl: "http://127.0.0.1:4174/",
      uiLabel: "Rizzstructions Studio",
      uiHealthPath: "/healthz",
    })

    const sessionLink = buildRizzstructionsDiagnosticUiLink("ses-live-9", registeredEnv)
    assert.equal(sessionLink?.tool, "rizzstructions")
    assert.equal(sessionLink?.moment, "live-context-diagnostic")
    assert.equal(sessionLink?.url, "http://127.0.0.1:4174/?embed=pane#session=ses-live-9")
    assert.equal(buildRizzstructionsDiagnosticUiLink("ses-live-9", unregisteredEnv), undefined)

    const doctorReg = await runDoctor({ config: join(dir, "playbook"), env: registeredEnv })
    assert.equal(doctorReg.uiLink?.tool, "rizzstructions")
    assert.equal(doctorReg.uiLink?.url, "http://127.0.0.1:4174/?embed=pane")

    const doctorUnreg = await runDoctor({ config: join(dir, "playbook"), env: unregisteredEnv })
    assert.equal(doctorUnreg.uiLink, undefined)

    // CLI trace --json honors CMONIQ_TOOLS_FILE
    const prevTools = process.env.CMONIQ_TOOLS_FILE
    const chunks: string[] = []
    const origWrite = process.stdout.write.bind(process.stdout)
    process.env.CMONIQ_TOOLS_FILE = toolsFile
    process.stdout.write = ((chunk: unknown) => {
      chunks.push(String(chunk))
      return true
    }) as typeof process.stdout.write
    try {
      const code = await runCli(["trace", "--json", "--history", join(dir, "empty-history"), "--session", "ses-xyz"])
      assert.equal(code, 0)
    } finally {
      process.stdout.write = origWrite
      if (prevTools === undefined) delete process.env.CMONIQ_TOOLS_FILE
      else process.env.CMONIQ_TOOLS_FILE = prevTools
    }
    const tracePayload = JSON.parse(chunks.join("")) as { uiLink?: { tool: string; url: string; moment?: string } }
    assert.equal(tracePayload.uiLink?.tool, "rizzstructions")
    assert.equal(tracePayload.uiLink?.moment, "live-context-diagnostic")
    assert.equal(tracePayload.uiLink?.url, "http://127.0.0.1:4174/?embed=pane#session=ses-xyz")
  })
})
