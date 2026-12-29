/**
 * Log retention budget tests: single outcome lines, SSE /moments streaming, and parallel session archive writers
 * (t-93b8e4, SRQ-CLG-005, SRQ-CLG-015, SRQ-RIZ-064).
 */
import test from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { parseLogLine, withContext } from "@cmoniq/cmoniq-logging"
import { closeLogger, createRizzstructionsLogger, setLogger } from "../src/logging/logger.js"
import { askServiceForMoments, fetchServiceMoments, publishServiceState, watchServiceMoments } from "../src/service/client.js"
import { startRizzstructionsService } from "../src/service/server.js"
import { archiveOf } from "./log-archive.js"

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..")

function archiveFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".log") && !name.endsWith("_csummary.log") && !name.endsWith("_csummary.1.log"))
    .sort()
}

test("one outcome line per /moments and /event request across client and service with all fields", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-one-line-"))
  writeFileSync(
    join(dir, "targets.json"),
    JSON.stringify({
      targets: {
        shop: {
          description: "Shop app",
          match: { paths: ["/workspace/shop"] },
        },
      },
    }),
    "utf8",
  )

  setLogger(createRizzstructionsLogger({ dir, env: {}, console: false }))
  const service = await startRizzstructionsService({ configDir: dir, port: 0, announce: false })
  try {
    // 1. One GET /moments request through the client.
    const moments = await fetchServiceMoments("opencode", 0, {
      url: service.url,
      startOnDemand: false,
      env: {},
    })
    assert.ok(moments, "fetchServiceMoments should succeed")

    // 2. One single-moment POST /event request through the client inside a session context.
    const eventResult = await withContext({ cmon_session: "opencode:ses_one_line" }, () =>
      askServiceForMoments(
        {
          program: "opencode",
          session: "ses_one_line",
          moments: ["post-tool"],
          overrides: { tool: "edit", path: "/workspace/shop/src/cart.ts" },
        },
        { url: service.url, startOnDemand: false, env: {} },
      ),
    )
    assert.equal(eventResult.answer?.ok, true)

    // 3. Multi-moment POST /event writes one line per moment (seq=1, seq=2) and zero request/call duplicates.
    const multiResult = await withContext({ cmon_session: "opencode:ses_multi" }, () =>
      askServiceForMoments(
        {
          program: "opencode",
          session: "ses_multi",
          moments: ["prompt", "post-tool"],
          overrides: { prompt: "check shop", tool: "edit", path: "/workspace/shop/src/cart.ts" },
        },
        { url: service.url, startOnDemand: false, env: {} },
      ),
    )
    assert.equal(multiResult.answer?.ok, true)
  } finally {
    await service.close()
    closeLogger(0)
  }

  try {
    const archive = archiveOf(join(dir, "_clog"))

    // /moments: exactly 1 outcome line across client + service, carrying every field.
    const momentsLines = archive
      .split("\n")
      .filter((line) => line.includes("/moments") && /event=rizzstructions\.(request|call)\./.test(line))
    assert.equal(momentsLines.length, 1, `expected 1 outcome line for GET /moments, got ${momentsLines.length}:\n${momentsLines.join("\n")}`)
    const momentsLine = momentsLines[0]!
    assert.ok(momentsLine.includes("event=rizzstructions.request.answered"), momentsLine)
    for (const field of ["method=GET", "route=/moments", "status=200", "duration_ms=", "cmon_trace="]) {
      assert.ok(momentsLine.includes(field), `missing ${field} on /moments line: ${momentsLine}`)
    }

    // Single-moment /event: exactly 1 outcome line across client + service, carrying every event + HTTP field.
    const eventOutcomeLines = archive
      .split("\n")
      .filter(
        (line) =>
          (line.includes("session=ses_one_line") && line.includes("event=rizzstructions.event.answered")) ||
          (line.includes("/event") && /event=rizzstructions\.(request|call)\./.test(line)),
      )
    assert.equal(
      eventOutcomeLines.length,
      1,
      `expected 1 outcome line for single-moment POST /event (and 0 request/call lines), got ${eventOutcomeLines.length}:\n${eventOutcomeLines.join("\n")}`,
    )
    const eventLine = eventOutcomeLines[0]!
    assert.ok(eventLine.includes("event=rizzstructions.event.answered"), eventLine)
    assert.ok(!eventLine.includes("=missing"), `unexpected missing field: ${eventLine}`)
    for (const field of [
      "program=opencode",
      "session=ses_one_line",
      "step=1",
      "moment=post-tool",
      "seq=1",
      "identified_by=paths",
      "deliveries=",
      "tokens=",
      "method=POST",
      "route=/event",
      "status=200",
      "duration_ms=",
      "cmon_trace=",
      "cmon_session=opencode:ses_one_line",
    ]) {
      assert.ok(eventLine.includes(field), `missing ${field} on /event line: ${eventLine}`)
    }

    // Multi-moment /event: 2 event.answered lines (seq=1 and seq=2) with HTTP fields and zero request/call lines.
    const multiEventLines = archive
      .split("\n")
      .filter((line) => line.includes("session=ses_multi") && line.includes("event=rizzstructions.event.answered"))
    assert.equal(multiEventLines.length, 2, `expected 2 event lines for 2-moment POST /event:\n${multiEventLines.join("\n")}`)
    assert.ok(multiEventLines.some((line) => line.includes("seq=1") && line.includes("moment=prompt") && line.includes("route=/event")))
    assert.ok(multiEventLines.some((line) => line.includes("seq=2") && line.includes("moment=post-tool") && line.includes("route=/event")))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("watchServiceMoments streams moments via SSE without polling and closes cleanly", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-moments-sse-"))
  setLogger(createRizzstructionsLogger({ dir, env: {}, console: false }))
  const service = await startRizzstructionsService({ configDir: dir, port: 0, announce: false })
  const controller = new AbortController()
  try {
    const received: Array<{ moment: { session?: string; name: string; payload?: Record<string, unknown> }; cursor: number }> = []
    let resolveBoth!: () => void
    const bothArrived = new Promise<void>((resolve) => {
      resolveBoth = resolve
    })

    const watching = watchServiceMoments(
      "opencode",
      0,
      (moment, cursor) => {
        received.push({ moment, cursor })
        if (received.length >= 2) resolveBoth()
      },
      { url: service.url, startOnDemand: false, signal: controller.signal, env: {} },
    )

    await new Promise((resolve) => setTimeout(resolve, 40))
    await publishServiceState(
      { program: "opencode", session: "s_alpha", namespace: "target", value: { handbooks: ["alpha"] } },
      { url: service.url, startOnDemand: false, env: {} },
    )
    await publishServiceState(
      { program: "opencode", session: "s_beta", namespace: "target", value: { handbooks: ["beta"] } },
      { url: service.url, startOnDemand: false, env: {} },
    )

    await Promise.race([
      bothArrived,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timed out waiting for SSE moments")), 2000)),
    ])
    assert.equal(received.length, 2)
    assert.equal(received[0]?.moment.name, "target.loaded")
    assert.equal(received[0]?.moment.payload?.target, "alpha")
    assert.equal(received[0]?.cursor, 1)
    assert.equal(received[1]?.moment.payload?.target, "beta")
    assert.equal(received[1]?.cursor, 2)

    const closeStart = Date.now()
    await service.close()
    assert.ok(Date.now() - closeStart < 1500, "service.close() hung on open /moments SSE stream")
    const finalCursor = await watching
    assert.equal(finalCursor, 2)
  } finally {
    controller.abort()
    await service.close().catch(() => {})
    closeLogger(0)
    const archive = archiveOf(join(dir, "_clog"))
    rmSync(dir, { recursive: true, force: true })
    const momentsReqLines = archive.split("\n").filter((line) => line.includes("route=/moments"))
    assert.equal(momentsReqLines.length, 1, `expected 1 request line for the whole SSE stream:\n${momentsReqLines.join("\n")}`)
  }
})

test("parallel hook processes sharing one session archive lose or mix zero lines", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-parallel-writers-"))
  const loggerModuleUrl = pathToFileURL(join(PACKAGE_ROOT, "dist", "src", "logging", "logger.js")).href
  const workers = 8
  const linesPerWorker = 25
  const sessionKey = "claude-code:ses_parallel_race"

  const workerCode = `
    import { createRizzstructionsLogger } from ${JSON.stringify(loggerModuleUrl)};
    const worker = process.env.WORKER_ID;
    const count = Number(process.env.LINE_COUNT);
    const pad = "x".repeat(180);
    const logger = createRizzstructionsLogger({ console: false });
    for (let i = 0; i < count; i += 1) {
      logger.warn("parallel hook line", {
        event: "rizzstructions.parallel.written",
        worker,
        seq: i,
        payload: pad,
      });
    }
    logger.close(0);
  `

  try {
    const runs = Array.from({ length: workers }, (_, workerId) =>
      new Promise<void>((resolveRun, rejectRun) => {
        const child = spawn(process.execPath, ["--input-type=module", "-e", workerCode], {
          env: {
            ...process.env,
            CMON_LOG_DIR: dir,
            cmon_session: sessionKey,
            WORKER_ID: String(workerId),
            LINE_COUNT: String(linesPerWorker),
          },
          stdio: ["ignore", "pipe", "pipe"],
        })
        let stderr = ""
        child.stderr.on("data", (chunk) => (stderr += chunk.toString()))
        child.once("error", rejectRun)
        child.once("exit", (code) => {
          if (code === 0) resolveRun()
          else rejectRun(new Error(`worker ${workerId} exited ${code}: ${stderr}`))
        })
      }),
    )
    await Promise.all(runs)

    const files = archiveFiles(dir)
    assert.deepEqual(files, ["session_claude-code__ses_parallel_race.log"], `expected 1 shared archive, got: ${files.join(", ")}`)

    const raw = readFileSync(join(dir, files[0]!), "utf8")
    const lines = raw.split("\n").filter((line) => line.length > 0)
    assert.equal(lines.length, workers * linesPerWorker, `expected ${workers * linesPerWorker} lines, got ${lines.length}`)

    const seen = new Set<string>()
    for (const line of lines) {
      const parsed = parseLogLine(line)
      assert.ok(parsed, `corrupted or mixed log line: ${line}`)
      assert.equal(parsed.event, "rizzstructions.parallel.written", `unexpected event on line: ${line}`)
      assert.equal(parsed.correlation?.cmon_session, sessionKey, `missing cmon_session on line: ${line}`)
      const fieldText = typeof parsed.fields === "string" ? parsed.fields : ""
      const workerMatch = fieldText.match(/\bworker=(\d+)\b/)
      const seqMatch = fieldText.match(/\bseq=(\d+)\b/)
      assert.ok(workerMatch && seqMatch, `missing worker/seq fields on line: ${line}`)
      const key = `${workerMatch[1]}:${seqMatch[1]}`
      assert.ok(!seen.has(key), `duplicate marker ${key}`)
      seen.add(key)
    }
    assert.equal(seen.size, workers * linesPerWorker)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
