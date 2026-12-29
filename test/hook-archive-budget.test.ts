/**
 * Hook archive discipline tests: zero per-event timestamped archives, session isolation,
 * and preserved visibility of failed and slow hook runs (t-93b8e4, SRQ-CLG-005, SRQ-CLG-015).
 */
import test from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { PromptEvent } from "@cmoniq/cmoniq-ide-adapter"
import { withContext } from "@cmoniq/cmoniq-logging"
import { closeLogger, createRizzstructionsLogger, setLogger } from "../src/logging/logger.js"
import { startRizzstructionsService } from "../src/service/server.js"
import { createProjectHandbooksTool } from "../src/tools/project-handbooks-tool.js"
import { createRizzstructionsTool } from "../src/tools/rizzstructions-tool.js"
import { archiveOf } from "./log-archive.js"

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..")

function linesWithEvent(archive: string, prefix: string): string[] {
  return archive.split("\n").filter((line) => line.includes(`event=${prefix}`))
}

function promptEvent(sessionId: string, prompt: string): PromptEvent {
  return {
    kind: "prompt",
    ide: "claude-code",
    sessionId,
    prompt,
    origin: "user",
    marks: [],
    ideDetails: {},
    sources: {},
  }
}

function archiveFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".log") && !name.endsWith("_csummary.log") && !name.endsWith("_csummary.1.log"))
    .sort()
}

test("hook tools create zero per-event timestamped archives and isolate session archives", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-hook-archives-"))
  const configDir = join(dir, "config")
  const serviceLogDir = join(dir, "service-logs")
  const hookLogDir = join(dir, "hook-logs")
  mkdirSync(configDir, { recursive: true })
  mkdirSync(serviceLogDir, { recursive: true })
  mkdirSync(hookLogDir, { recursive: true })
  writeFileSync(join(dir, "cmoniq-tools.json"), JSON.stringify({ version: 1, tools: { rattorney: { enabled: true } } }), "utf8")
  writeFileSync(
    join(configDir, "targets.json"),
    JSON.stringify({
      targets: {
        shop: {
          description: "Shop app",
          match: { paths: ["/workspace/shop"], keywords: ["shop"] },
        },
      },
    }),
    "utf8",
  )

  setLogger(createRizzstructionsLogger({ logDir: serviceLogDir, env: {}, console: false }))
  const service = await startRizzstructionsService({ configDir, port: 0, announce: false })
  const indexUrl = pathToFileURL(join(PACKAGE_ROOT, "dist", "src", "index.js")).href
  const hookScript = `
    import { withContext } from "@cmoniq/cmoniq-logging";
    import { createProjectHandbooksTool, createRizzstructionsTool } from ${JSON.stringify(indexUrl)};
    const configDir = process.env.TEST_CONFIG_DIR;
    const serviceUrl = process.env.RIZZSTRUCTIONS_SERVICE_URL;
    const handbooksTool = createProjectHandbooksTool({ configDir, serviceUrl, cwd: "/workspace/shop" });
    const rizzTool = createRizzstructionsTool({ configDir });
    if (process.env.TEST_MODE === "construct-only") process.exit(0);
    const makePrompt = (sessionId, prompt) => ({
      kind: "prompt", ide: "claude-code", sessionId, prompt,
      origin: "user", marks: [], ideDetails: {}, sources: {},
    });
    const makeToolAfter = (sessionId, tool) => ({
      kind: "tool.after", ide: "claude-code", sessionId, tool, input: {}, result: "",
    });
    await withContext({ cmon_session: "claude-code:ses_alpha" }, async () => {
      await handbooksTool.handle(makePrompt("ses_alpha", "fix shop bug"));
      await rizzTool.handle(makePrompt("ses_alpha", "fix shop bug"));
      await handbooksTool.handle(makeToolAfter("ses_alpha", "read"));
      await rizzTool.handle(makeToolAfter("ses_alpha", "read"));
    });
    await withContext({ cmon_session: "claude-code:ses_beta" }, async () => {
      await handbooksTool.handle(makePrompt("ses_beta", "check shop tests"));
      await rizzTool.handle(makePrompt("ses_beta", "check shop tests"));
    });
  `
  const runHookProcess = (mode: string) =>
    new Promise<void>((resolveRun, rejectRun) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", hookScript], {
        env: {
          ...process.env,
          XDG_STATE_HOME: join(dir, "state"),
          XDG_CONFIG_HOME: dir,
          CMON_LOG_DIR: hookLogDir,
          CMONIQ_TOOLS_FILE: join(dir, "cmoniq-tools.json"),
          RIZZSTRUCTIONS_SERVICE_URL: service.url,
          RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
          TEST_CONFIG_DIR: configDir,
          TEST_MODE: mode,
        },
        stdio: ["ignore", "pipe", "pipe"],
      })
      let stderr = ""
      child.stderr.on("data", (chunk) => (stderr += chunk.toString()))
      child.once("error", rejectRun)
      child.once("exit", (code) => {
        if (code === 0) resolveRun()
        else rejectRun(new Error(`hook process (${mode}) exited ${code}: ${stderr}`))
      })
    })

  try {
    await runHookProcess("construct-only")
    assert.deepEqual(archiveFiles(hookLogDir), [], "tool construction must not create archive files")
    await runHookProcess("events")
  } finally {
    await service.close()
    closeLogger(0)
  }

  try {
    const files = archiveFiles(hookLogDir)
    const timestamped = files.filter((name) => /^\d{8}_/.test(name))
    assert.deepEqual(timestamped, [], `hook tools must not create per-event timestamped archives, found: ${timestamped.join(", ")}`)

    for (const file of files) {
      const content = readFileSync(join(hookLogDir, file), "utf8")
      assert.ok(!content.includes("event=rizzstructions.plugin.ready"), `plugin.ready noise in ${file}`)
      assert.ok(!content.includes("event=rizzstructions.call.answered"), `duplicate call.answered in ${file}`)
      if (file.includes("ses_alpha")) assert.ok(!content.includes("ses_beta"), `ses_beta leaked into ${file}`)
      if (file.includes("ses_beta")) assert.ok(!content.includes("ses_alpha"), `ses_alpha leaked into ${file}`)
    }

    const serviceArchive = archiveOf(serviceLogDir)
    assert.ok(serviceArchive.includes("cmon_session=claude-code:ses_alpha"), "service archive missing ses_alpha cmon_session")
    assert.ok(serviceArchive.includes("cmon_session=claude-code:ses_beta"), "service archive missing ses_beta cmon_session")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("failed and slow hook runs still leave a log with reason and cmon_session", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-hook-fail-"))
  const configDir = join(dir, "config")
  const hookLogDir = join(dir, "hook-logs")
  mkdirSync(configDir, { recursive: true })
  mkdirSync(hookLogDir, { recursive: true })
  writeFileSync(
    join(configDir, "targets.json"),
    JSON.stringify({ targets: { shop: { description: "Shop app", match: { keywords: ["shop"] } } } }),
    "utf8",
  )

  const closedServer = createServer()
  await new Promise<void>((resolveListen) => closedServer.listen(0, "127.0.0.1", () => resolveListen()))
  const deadPort = (closedServer.address() as AddressInfo).port
  await new Promise<void>((resolveClose) => closedServer.close(() => resolveClose()))

  const failingServer = createServer((_req, res) => {
    res.writeHead(500, { "content-type": "application/json" })
    res.end(JSON.stringify({ ok: false, error: { kind: "internal", message: "boom" } }))
  })
  await new Promise<void>((resolveListen) => failingServer.listen(0, "127.0.0.1", () => resolveListen()))
  const failingPort = (failingServer.address() as AddressInfo).port

  const slowServer = createServer((_req, res) => {
    setTimeout(() => {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ ok: true, deliveries: [], missing: [], withdrawals: [] }))
    }, 60)
  })
  await new Promise<void>((resolveListen) => slowServer.listen(0, "127.0.0.1", () => resolveListen()))
  const slowPort = (slowServer.address() as AddressInfo).port

  const baseEnv: NodeJS.ProcessEnv = {
    XDG_STATE_HOME: join(dir, "state"),
    XDG_CONFIG_HOME: dir,
    CMON_LOG_DIR: hookLogDir,
    RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
  }

  try {
    const deadEnv: NodeJS.ProcessEnv = { ...baseEnv, RIZZSTRUCTIONS_SERVICE_URL: `http://127.0.0.1:${deadPort}` }
    const handbooksDead = createProjectHandbooksTool({ configDir, env: deadEnv, startOnDemand: false })
    const rizzDead = createRizzstructionsTool({ configDir, env: deadEnv })
    await withContext({ cmon_session: "claude-code:ses_dead" }, async () => {
      await handbooksDead.handle(promptEvent("ses_dead", "fix shop"))
      await rizzDead.handle(promptEvent("ses_dead", "fix shop"))
    })

    const errEnv: NodeJS.ProcessEnv = { ...baseEnv, RIZZSTRUCTIONS_SERVICE_URL: `http://127.0.0.1:${failingPort}` }
    const rizzErr = createRizzstructionsTool({ configDir, env: errEnv })
    await withContext({ cmon_session: "claude-code:ses_500" }, async () => {
      await rizzErr.handle(promptEvent("ses_500", "fix shop"))
    })

    const slowEnv: NodeJS.ProcessEnv = { ...baseEnv, RIZZSTRUCTIONS_SERVICE_URL: `http://127.0.0.1:${slowPort}` }
    const rizzSlow = createRizzstructionsTool({ configDir, env: slowEnv, slowCallMs: 25 })
    await withContext({ cmon_session: "claude-code:ses_slow" }, async () => {
      await rizzSlow.handle(promptEvent("ses_slow", "fix shop"))
    })

    const deadArchive = readFileSync(join(hookLogDir, "session_claude-code__ses_dead.log"), "utf8")
    assert.ok(linesWithEvent(deadArchive, "rizzstructions.call.failed").length >= 1, `missing call.failed:\n${deadArchive}`)
    assert.ok(linesWithEvent(deadArchive, "rizzstructions.derive.failed").length >= 1, `missing derive.failed:\n${deadArchive}`)
    assert.ok(linesWithEvent(deadArchive, "rizzstructions.ask.fallback").length >= 1, `missing ask.fallback:\n${deadArchive}`)
    assert.ok(deadArchive.includes("service-unreachable"), `missing unreachable reason:\n${deadArchive}`)
    assert.ok(deadArchive.includes("cmon_session=claude-code:ses_dead"), `missing cmon_session:\n${deadArchive}`)

    const errArchive = readFileSync(join(hookLogDir, "session_claude-code__ses_500.log"), "utf8")
    assert.ok(linesWithEvent(errArchive, "rizzstructions.call.refused").length >= 1, `missing call.refused:\n${errArchive}`)
    assert.ok(errArchive.includes("status=500"), `missing HTTP 500 status:\n${errArchive}`)
    assert.ok(linesWithEvent(errArchive, "rizzstructions.ask.fallback").length >= 1, `missing ask.fallback:\n${errArchive}`)

    const slowArchive = readFileSync(join(hookLogDir, "session_claude-code__ses_slow.log"), "utf8")
    assert.ok(linesWithEvent(slowArchive, "rizzstructions.call.slow").length >= 1, `missing call.slow:\n${slowArchive}`)
    assert.ok(linesWithEvent(slowArchive, "rizzstructions.ask.slow").length >= 1, `missing ask.slow:\n${slowArchive}`)
    assert.ok(slowArchive.includes("cmon_session=claude-code:ses_slow"), `missing cmon_session on slow log:\n${slowArchive}`)
  } finally {
    await new Promise<void>((resolveClose) => failingServer.close(() => resolveClose()))
    await new Promise<void>((resolveClose) => slowServer.close(() => resolveClose()))
    rmSync(dir, { recursive: true, force: true })
  }
})
