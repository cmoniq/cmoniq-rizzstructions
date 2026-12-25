/**
 * The two scopes of the studio.
 *
 * The project handbook the session works on and the usage manual it opens are edited apart,
 * saved together and resolved by the dry run.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import vm from "node:vm"
import { startRizzstructionsUiServer, type TargetRegistry } from "../src/index.js"
import { STUDIO_CLIENT_SCOPE_CARD, STUDIO_CLIENT_SCOPE_VALUES } from "../src/ui/studio-client-scopes.js"
import { SCOPED_REGISTRY, skillEntriesOf } from "./ui-registry-double.js"

test("the studio saves a target with both scopes atomically and keeps the CSRF gate", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-ui-scopes-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(SCOPED_REGISTRY, null, 2))

  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
  try {
    // A save without the token is refused and the file on disk stays as it was.
    const before = readFileSync(join(dir, "targets.json"), "utf8")
    const refused = await fetch(`${ui.url}/api/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ registry: SCOPED_REGISTRY }),
    })
    assert.equal(refused.status, 403)
    assert.equal(readFileSync(join(dir, "targets.json"), "utf8"), before)

    // A save with the token writes both scopes and leaves no temporary file behind.
    const edited: TargetRegistry = {
      ...SCOPED_REGISTRY,
      skills: { ...SCOPED_REGISTRY.skills, ...skillEntriesOf("new-skill", "moved-skill") },
      targets: {
        ...SCOPED_REGISTRY.targets,
        marvin: {
          ...SCOPED_REGISTRY.targets!.marvin,
          scopes: {
            develop: { ...SCOPED_REGISTRY.targets!.marvin.scopes!.develop!, skills: ["marvin-requirements", "new-skill"] },
            use: { ...SCOPED_REGISTRY.targets!.marvin.scopes!.use!, skills: ["communicate-with-marvin", "moved-skill"] },
          },
        },
      },
    }
    const saved = await fetch(`${ui.url}/api/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
      body: JSON.stringify({ registry: edited }),
    })
    assert.equal(saved.status, 200)

    const onDisk = JSON.parse(readFileSync(join(dir, "targets.json"), "utf8")) as TargetRegistry
    assert.deepEqual(onDisk.targets?.marvin?.scopes?.develop?.skills, ["marvin-requirements", "new-skill"])
    assert.deepEqual(onDisk.targets?.marvin?.scopes?.use?.skills, ["communicate-with-marvin", "moved-skill"])
    assert.equal(onDisk.targets?.marvin?.scopes?.use?.rules, "targets/marvin/USE.md")
    // The project handbook that knows nothing about scopes keeps the flat form.
    assert.equal(onDisk.targets?.legacy?.skills?.[0], "legacy-skill")
    assert.equal(onDisk.targets?.legacy?.scopes, undefined)
    // The write is atomic: the temporary file is gone.
    assert.equal(existsSync(join(dir, "targets.json.tmp")), false)
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the dry-run of the studio resolves the develop scope and every matched use scope", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-ui-dry-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(SCOPED_REGISTRY, null, 2))

  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
  try {
    const dryRun = async (text: string) => {
      const res = await fetch(`${ui.url}/api/test-target`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": ui.token },
        body: JSON.stringify({ registry: SCOPED_REGISTRY, text }),
      })
      return (await res.json()) as {
        handbooks: Array<{ id: string; role: string }>
        useTargets: Array<{ id: string; source: string }>
        winner?: unknown
      }
    }

    // Deterministic develop match + matched use overlay of another project handbook.
    const both = await dryRun("check configs/personal-hermes-stack/config.yaml and ask rattorney")
    assert.deepEqual(both.handbooks.map((h) => h.id), ["marvin"])
    assert.equal(both.handbooks[0]?.role, "nested")
    assert.deepEqual(both.useTargets.map((u) => u.id), ["rattorney"])
    assert.equal(both.useTargets[0]?.source, "match")
    assert.equal(both.winner, undefined)

    // The use scope matches on its own, without a develop scope.
    const matched = await dryRun("ping marvin")
    assert.deepEqual(matched.handbooks, [])
    assert.deepEqual(matched.useTargets.map((u) => u.id), ["marvin"])
    assert.equal(matched.useTargets[0]?.source, "match")

    // Multiple matched overlays join together.
    const multi = await dryRun("ping marvin and ask rattorney")
    assert.deepEqual(multi.useTargets.map((u) => u.id), ["marvin", "rattorney"])
    assert.equal(multi.useTargets[0]?.source, "match")

    // A project handbook without a use scope never joins the overlays.
    const legacy = await dryRun("legacy set with the word marvin in it")
    assert.equal(legacy.useTargets.every((u) => u.id !== "legacy"), true)
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the studio HTML carries the deep link and the two scope editors", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-ui-html-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(SCOPED_REGISTRY, null, 2))

  const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
  try {
    const html = await (await fetch(`${ui.url}/`)).text()
    assert.match(html, /#target=/)
    assert.match(html, /hashchange/)
    assert.match(html, /Project handbook \(work ON/)
    assert.match(html, /Usage manual \(N per session/)
    // The scopes are edited apart, and a skill can move between them.
    assert.match(html, /id="scope-\$\{kind\}"/)
    assert.match(html, /s-move/)

    // The client script has to compile: a page whose script is broken shows the editor
    // of nothing while its labels are all in the source.
    const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1]
    assert.ok(script, "the studio ships a client script")
    assert.doesNotThrow(() => new vm.Script(script!))
  } finally {
    await ui.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the studio edits the commands and the MCP servers of a usage manual, and offers a project handbook neither", () => {
  const match = { commands: ["billctl", "bill"], mcpServers: ["billing-server"] }
  const card = (kind: string): string =>
    vm.runInNewContext(`${STUDIO_CLIENT_SCOPE_VALUES}${STUDIO_CLIENT_SCOPE_CARD}renderScopeSection(target, ${JSON.stringify(kind)})`, {
      target: { scopes: { develop: {}, use: { match } } },
      selectedTarget: "billing",
      esc: String,
      listToCsv: (list: string[] = []) => list.join(", "),
      renderInstructionCard: () => "",
    }) as string
  assert.match(card("use"), /data-scope="use" data-field="commands" value="billctl, bill"/)
  assert.match(card("use"), /data-scope="use" data-field="mcpServers" value="billing-server"/)
  assert.doesNotMatch(card("develop"), /data-field="(commands|mcpServers)"/)
})
