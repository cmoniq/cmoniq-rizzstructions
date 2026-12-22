import assert from "node:assert/strict"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { test } from "node:test"
import { CODEX_PLUGIN_REF, codexCachedPluginFiles, codexConfigPath, resolveInterfaceModulePath } from "@cmoniq/cmoniq-ide-adapter"
import { runInit } from "../src/lifecycle/init.js"
import { runUpdate } from "../src/lifecycle/update.js"

/**
 * SRQ-RIZ-068: an IDE that runs its own copy of the plugin gets the new version with the update.
 *
 * A stand-in for `codex` copies the slot into the cache and switches the plugin on, as codex-cli
 * 0.177.4 does.
 */
function machine() {
  const home = mkdtempSync(join(tmpdir(), "rizz-update-registration-"))
  const bin = join(home, "bin")
  const plugins = join(home, ".codex", "plugins")
  const calls = join(home, "calls.log")
  mkdirSync(bin)
  mkdirSync(plugins, { recursive: true })
  const cache = join(plugins, "cache", "cmoniq", "cmoniq-ide-adapter", "0.1.0")
  writeFileSync(
    join(bin, "codex"),
    `#!/bin/sh
echo "$*" >> "${calls}"
[ -e "${home}/refuse" ] && { echo "codex is broken" >&2; exit 3; }
[ "$2" = add ] || exit 0
mkdir -p "${cache}" && cp -R "${plugins}/cmoniq/plugins/cmoniq-ide-adapter/." "${cache}/"
grep -q '^enabled' "${home}/.codex/config.toml" 2>/dev/null || printf '[plugins."${CODEX_PLUGIN_REF}"]\\nenabled = true\\n' >> "${home}/.codex/config.toml"
`,
  )
  chmodSync(join(bin, "codex"), 0o755)
  const env: NodeJS.ProcessEnv = {
    HOME: home,
    PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_STATE_HOME: join(home, ".local", "state"),
    CMONIQ_TOOLS_FILE: join(home, ".config", "cmoniq", "cmoniq-tools.json"),
  }
  const script = () => codexCachedPluginFiles(resolveInterfaceModulePath(), env).find((file) => file.path.endsWith(".mjs"))!
  return {
    home,
    env,
    script,
    countCalls: () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").length : 0),
    makeCopyOld: () => writeFileSync(script().path, "// the older version\n"),
    update: () => {
      const outcome = runUpdate({ env })
      assert.ok(outcome.ok)
      return outcome.result
    },
    cleanup: () => rmSync(home, { recursive: true, force: true }),
  }
}

test("the update renews the copy that Codex runs, and leaves a current one alone", () => {
  const box = machine()
  try {
    runInit({ env: box.env, ide: { mode: "list", ides: ["codex"] }, yes: true })
    const callsOfInit = box.countCalls()

    const current = box.update()
    assert.equal(current.changed, false)
    assert.equal(box.countCalls(), callsOfInit, "a current copy needs no command of Codex")

    box.makeCopyOld()
    const renewed = box.update()
    assert.equal(readFileSync(box.script().path, "utf8"), box.script().content)
    assert.deepEqual(renewed.registeredIdes, ["codex"])
    assert.equal(renewed.changed, true)
    assert.match(renewed.leftToDo[0], /codex: start codex, type \/hooks/)
  } finally {
    box.cleanup()
  }
})

test("the update says that an earlier trust has expired, and why Codex refused", () => {
  const box = machine()
  try {
    runInit({ env: box.env, ide: { mode: "list", ides: ["codex"] }, yes: true })
    const configPath = codexConfigPath(box.env)
    const trust = `\n[hooks.state."${CODEX_PLUGIN_REF}:hooks/hooks.json:stop:0:0"]\ntrusted_content_hash = "sha256:old"\n`
    writeFileSync(configPath, readFileSync(configPath, "utf8") + trust)
    box.makeCopyOld()
    assert.match(box.update().leftToDo[0], /trust in config\.toml is stale/)

    box.makeCopyOld()
    writeFileSync(join(box.home, "refuse"), "")
    const refused = box.update()
    assert.match(refused.slotFailures[0], /failed \(exit 3\): codex is broken/)
    assert.deepEqual(refused.registeredIdes, [])
  } finally {
    box.cleanup()
  }
})
