/**
 * The log of rizzstructions: the outcome line of the work and the line of a failure.
 *
 * The tests give the run an archive of its own: cmon-logging sends the archive of a test run
 * below the temp folder by itself, so the real archive of the program stays untouched and
 * the tests need no setup of `CMON_LOG_DIR`.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { closeLogger, createRizzstructionsLogger, setLogger } from "../src/logging/logger.js"
import { runCli } from "../src/cli.js"
import { startRizzstructionsService } from "../src/service/server.js"
import { archiveOf } from "./log-archive.js"

/** A run of the tests: an archive of its own, and the service that writes into it. */
async function withService(
  run: (service: { url: string; dir: string }) => Promise<void>,
  setup?: (dir: string) => void,
): Promise<{ archive: string; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), "rizzstructions-logging-"))
  setup?.(dir)
  setLogger(createRizzstructionsLogger({ dir, env: {}, console: false }))
  const service = await startRizzstructionsService({ configDir: dir, port: 0, announce: false })
  try {
    await run({ url: service.url, dir })
  } finally {
    await service.close()
    closeLogger(0)
  }
  return { archive: archiveOf(join(dir, "_clog")), dir }
}

/** The lines of the archive that carry the event of a step. */
function linesOf(archive: string, event: string): string[] {
  return archive.split("\n").filter((line) => line.includes(`event=${event}`))
}

test("TST-RIZ-064: a failure of the service lands in the archive with its event and its cause", async () => {
  const { archive, dir } = await withService(async ({ url }) => {
    // A body that is larger than the largest one the service reads: the service fails, and
    // the failure is in the line. The client sees the request go down with it.
    try {
      const response = await fetch(`${url}/event`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          program: "opencode",
          session: "ses_1",
          moments: [],
          filler: "x".repeat(1024 * 1024),
        }),
      })
      assert.notEqual(response.status, 200)
    } catch {
      // The service stopped the request: that is the failure the test looks for.
    }
  })
  try {
    const failures = linesOf(archive, "rizzstructions.request.failed")
    assert.equal(failures.length, 1, `the archive holds no line of the failure:\n${archive}`)
    const line = failures[0] ?? ""
    assert.ok(line.includes("ERROR"), `the line of the failure is not an error line: ${line}`)
    assert.ok(
      line.includes('err.message="the body of the request is too large"'),
      `the line carries no cause: ${line}`,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("TST-RIZ-064: the outcome line of a request names every field, answered or refused", async () => {
  const { archive, dir } = await withService(async ({ url }) => {
    const answered = await fetch(`${url}/event`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ program: "opencode", session: "ses_1", moments: [] }),
    })
    assert.equal(answered.status, 200)

    const refused = await fetch(`${url}/event`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ program: "opencode" }),
    })
    assert.equal(refused.status, 400)
  })
  try {
    const answered = linesOf(archive, "rizzstructions.request.answered")
    const refused = linesOf(archive, "rizzstructions.request.refused")
    assert.equal(answered.length, 1, `the archive holds no line of the answer:\n${archive}`)
    assert.equal(refused.length, 1, `the archive holds no line of the refusal:\n${archive}`)

    for (const line of [...answered, ...refused]) {
      assert.ok(!line.includes("=missing"), `the line leaves a field out: ${line}`)
      for (const field of ["method=POST", "route=/event", "status=", "duration_ms="]) {
        assert.ok(line.includes(field), `the line carries no ${field}: ${line}`)
      }
    }
    assert.ok((answered[0] ?? "").includes("status=200"), `the answer does not name its status: ${answered[0]}`)
    assert.ok((refused[0] ?? "").includes("status=400"), `the refusal does not name its status: ${refused[0]}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the start of a run of the command line names the command the run was asked to do", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizzstructions-logging-"))
  setLogger(createRizzstructionsLogger({ dir, env: {}, console: false }))
  try {
    await runCli(["version"])
  } finally {
    closeLogger(0)
  }
  try {
    const started = linesOf(archiveOf(join(dir, "_clog")), "rizzstructions.run.started")
    assert.equal(started.length, 1, `the archive holds no line of the start of the run`)
    assert.ok((started[0] ?? "").includes("command=version"), `the start does not name the command: ${started[0]}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("WF-RIZ-09: TST-RIZ-064: event outcome lines emit all required fields with identified_by naming paths or focus", async () => {
  const { archive, dir } = await withService(
    async ({ url }) => {
      // 1. Unfocused write event matching target path -> identified_by=paths
      const byPath = await fetch(`${url}/event`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          program: "opencode",
          session: "ses_paths",
          moments: ["post-tool"],
          overrides: { tool: "edit", path: "/workspace/shop/src/cart.ts" },
        }),
      })
      assert.equal(byPath.status, 200)

      // 2. Focused session prompt event (no path change) -> identified_by=focus
      const publish = await fetch(`${url}/state`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          program: "opencode",
          session: "ses_focus",
          namespace: "contract",
          value: { focus: { abilities: ["domain:testing"] } },
        }),
      })
      assert.equal(publish.status, 200)

      const byFocus = await fetch(`${url}/event`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          program: "opencode",
          session: "ses_focus",
          moments: ["prompt"],
          overrides: { prompt: "check tests" },
        }),
      })
      assert.equal(byFocus.status, 200)

      // 3. Focused session writing to a target file -> identified_by=paths
      const focusPathEdit = await fetch(`${url}/event`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          program: "opencode",
          session: "ses_focus",
          moments: ["post-tool"],
          overrides: { tool: "edit", path: "/workspace/shop/src/checkout.ts" },
        }),
      })
      assert.equal(focusPathEdit.status, 200)
    },
    (configDir) => {
      writeFileSync(
        join(configDir, "targets.json"),
        JSON.stringify({
          targets: {
            shop: {
              description: "Shop app",
              match: { paths: ["/workspace/shop"] },
            },
          },
          domains: {
            testing: { description: "Testing craft" },
          },
        }),
        "utf8",
      )
    },
  )

  try {
    const events = linesOf(archive, "rizzstructions.event.answered")
    assert.equal(events.length, 3, `expected 3 event outcome lines:\n${archive}`)

    for (const line of events) {
      assert.ok(!line.includes("=missing"), `outcome line omitted a required field: ${line}`)
      for (const field of ["program=opencode", "session=", "step=", "moment=", "seq=1", "identified_by=", "deliveries=", "tokens=", "duration_ms="]) {
        assert.ok(line.includes(field), `outcome line missing ${field}: ${line}`)
      }
      assert.doesNotMatch(line, /identified_by=(signals|model|fallback)\b/)
    }

    const unfocusedPathLine = events.find((line) => line.includes("session=ses_paths"))
    const focusPromptLine = events.find((line) => line.includes("session=ses_focus") && line.includes("moment=prompt"))
    const focusPathLine = events.find((line) => line.includes("session=ses_focus") && line.includes("moment=post-tool"))

    assert.ok(unfocusedPathLine?.includes("identified_by=paths"), `expected identified_by=paths: ${unfocusedPathLine}`)
    assert.ok(focusPromptLine?.includes("identified_by=focus"), `expected identified_by=focus: ${focusPromptLine}`)
    assert.ok(focusPathLine?.includes("identified_by=paths"), `expected identified_by=paths on focused write: ${focusPathLine}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
