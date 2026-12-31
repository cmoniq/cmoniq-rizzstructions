import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { startRizzstructionsUiServer } from "../src/ui/server.js"

test("studio page embeds sibling cockpit URLs from cmoniq-tools.json and wires #session deep links (WF-RIZ-04)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-studio-link-"))
  const configDir = join(dir, "config")
  const toolsFile = join(dir, "cmoniq-tools.json")
  writeFileSync(
    toolsFile,
    JSON.stringify({
      version: 1,
      tools: {
        rattorney: { uiUrl: "http://127.0.0.1:4175/" },
        reqcoon: { uiUrl: "http://127.0.0.1:4173" },
      },
    }),
    "utf8",
  )

  const server = await startRizzstructionsUiServer({
    configDir,
    port: 0,
    env: { ...process.env, CMONIQ_TOOLS_FILE: toolsFile },
    historyDir: join(dir, "history"),
  })

  try {
    const res = await fetch(`${server.url}/`)
    assert.equal(res.status, 200)
    const html = await res.text()
    assert.match(html, /const COCKPITS = \{"rattorney":"http:\/\/127\.0\.0\.1:4175","reqcoon":"http:\/\/127\.0\.0\.1:4173"\};/)
    assert.ok(html.includes('const sessionMatch = /^#session=([^&]+)$/.exec(hash);'))
    assert.ok(html.includes('id="sessionRattorneyLink"'))
    assert.ok(html.includes('id="sessionClaimedTaskLink"'))
    assert.ok(html.includes('base + "/?task=" + encodeURIComponent(claimedId)'))
    assert.ok(html.includes('was not found in local rizzstructions history.'))
  } finally {
    await server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
