/**
 * The craft domains of the studio.
 *
 * A domain crosses the projects: the studio saves it behind the CSRF gate, the page carries its
 * editor, and the dry run resolves it.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import vm from "node:vm"
import { startRizzstructionsUiServer, type TargetRegistry } from "../src/index.js"
import { DOMAIN_REGISTRY } from "./ui-registry-double.js"

test("the studio saves a domain behind the CSRF gate", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-ui-domain-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(DOMAIN_REGISTRY, null, 2))

  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
  try {
    const edited: TargetRegistry = {
      ...DOMAIN_REGISTRY,
      domains: {
        ...DOMAIN_REGISTRY.domains!,
        "game-design": {
          description: "Game design principles.",
          rules: "domains/game-design/AGENTS.md", rulesBrief: "Brief rules (domains/game-design/AGENTS.md)", rulesNudge: "Nudge rules (domains/game-design/AGENTS.md)",
          skills: [],
          match: { keywords: ["core loop"] },
        },
      },
    }

    // Without the token the save is refused and the file on disk stays as it was.
    const before = readFileSync(join(dir, "targets.json"), "utf8")
    const refused = await fetch(`${ui.url}/api/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ registry: edited }),
    })
    assert.equal(refused.status, 403)
    assert.equal(readFileSync(join(dir, "targets.json"), "utf8"), before)

    // With the token the domain lands on disk.
    const saved = await fetch(`${ui.url}/api/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: JSON.stringify({ registry: edited }),
    })
    assert.equal(saved.status, 200)

    const onDisk = JSON.parse(readFileSync(join(dir, "targets.json"), "utf8")) as TargetRegistry
    assert.equal(onDisk.domains?.["game-design"]?.rules, "domains/game-design/AGENTS.md")
    assert.deepEqual(onDisk.domains?.["game-design"]?.match?.keywords, ["core loop"])
    assert.deepEqual(onDisk.targets?.board?.domains, ["web-design"])
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a project handbook that carries a domain that is not declared is refused", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-ui-ghost-domain-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(DOMAIN_REGISTRY, null, 2))

  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
  try {
    const res = await fetch(`${ui.url}/api/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: JSON.stringify({
        registry: {
          ...DOMAIN_REGISTRY,
          targets: { board: { ...DOMAIN_REGISTRY.targets!.board!, domains: ["ghost-domain"] } },
        },
      }),
    })
    assert.equal(res.status, 400)
    const body = (await res.json()) as { ok: boolean; error: string }
    assert.equal(body.ok, false)
    assert.match(body.error, /ghost-domain/)
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the studio HTML carries the domain deep link and the domain editor", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-ui-domain-html-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(DOMAIN_REGISTRY, null, 2))

  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
  try {
    const html = await (await fetch(`${ui.url}/`)).text()
    assert.match(html, /#domain=/)
    assert.match(html, /id="tabDomains"/)
    assert.match(html, /Craft Domains/)
    // The deep link of a domain opens the domain editor.
    assert.match(html, /setHashDomain/)

    const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1]
    assert.ok(script, "the studio ships a client script")
    assert.doesNotThrow(() => new vm.Script(script!))
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the dry-run of the studio resolves the domains", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-ui-domain-dry-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(DOMAIN_REGISTRY, null, 2))

  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
  try {
    const dryRun = async (text: string) => {
      const res = await fetch(`${ui.url}/api/test-target`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
        body: JSON.stringify({ registry: DOMAIN_REGISTRY, text }),
      })
      return (await res.json()) as {
        handbooks: Array<{ id: string; role: string }>
        domains: Array<{ id: string; source: string }>
      }
    }

    // A domain that the work matches joins the session.
    const matched = await dryRun("we need a css layout and a web design for the dashboard")
    assert.deepEqual(matched.domains.map((d) => [d.id, d.source]), [["web-design", "match"]])

    // One phrase of the domain is a hint, not a proof: it does not put the domain on.
    const hinted = await dryRun("we need a css layout for the dashboard")
    assert.deepEqual(hinted.domains, [])

    // The project handbook brings its declared domains along.
    const carried = await dryRun("check docker on 192.0.2.10")
    assert.deepEqual(carried.handbooks.map((h) => h.id), ["board"])
    assert.deepEqual(carried.domains.map((d) => [d.id, d.source]), [["web-design", "project"]])

    // A domain without hints never comes on its own.
    const quiet = await dryRun("a day of quiet work on the board")
    assert.deepEqual(quiet.domains, [])
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
