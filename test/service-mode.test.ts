import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { startRizzstructionsUiServer } from "../src/index.js"

test("the studio answers for its own health, without reading the registry", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-health-"))
  try {
    // The registry is not written at all: the health of the service does not depend on it.
    const ui = await startRizzstructionsUiServer({ configDir: dir, port: 0 })
    try {
      const response = await fetch(`${ui.url}/healthz`)
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), { ok: true, service: "rizzstructions" })
    } finally {
      await ui.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the studio serves on the host it is given", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-host-"))
  try {
    writeFileSync(join(dir, "targets.json"), JSON.stringify({ general: {}, targets: {} }))
    const ui = await startRizzstructionsUiServer({ configDir: dir, host: "127.0.0.1", port: 0 })
    try {
      const response = await fetch(`${ui.url}/healthz`)
      assert.equal(response.status, 200)
    } finally {
      await ui.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
