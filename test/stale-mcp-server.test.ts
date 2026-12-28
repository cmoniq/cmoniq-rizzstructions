import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { createAntigravityAdapter, createClaudeCodeAdapter, runHook } from "@cmoniq/cmoniq-ide-adapter"
import {
  createRizzstructionsTool,
  MCP_SERVERS_STATE_NAMESPACE,
  startRizzstructionsService,
  type RizzstructionsService,
  type ServiceEventAnswer,
  type TargetRegistry,
} from "../src/index.js"

const REGISTRY: TargetRegistry = {
  general: { reminders: [] },
  targets: {},
}

function makeFixture(): { readonly configDir: string; readonly env: NodeJS.ProcessEnv; cleanup(): void } {
  const dir = mkdtempSync(join(tmpdir(), "rizz-stale-mcp-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(REGISTRY, null, 2))
  const toolsFile = join(dir, "cmoniq-tools.json")
  writeFileSync(toolsFile, JSON.stringify({ version: 1, tools: { squirrelevant: { enabled: true } } }))
  return {
    configDir: dir,
    env: {
      ...process.env,
      CMONIQ_TOOLS_FILE: toolsFile,
      RIZZSTRUCTIONS_STATE_DIR: join(dir, "state"),
      RIZZSTRUCTIONS_CONFIG_DIR: dir,
      RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

async function publishMachineMcpState(
  service: RizzstructionsService,
  stale: readonly { tool: string; pid: number; idePid: number | null; desiredIdentity?: string }[],
): Promise<void> {
  const res = await fetch(`${service.url}/state`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      program: "wotter",
      scope: "machine",
      namespace: MCP_SERVERS_STATE_NAMESPACE,
      value: { stale },
    }),
  })
  assert.equal(res.status, 200)
}

async function askPrompt(
  service: RizzstructionsService,
  configDir: string,
  program: string,
  session: string,
  idePid?: number,
): Promise<ServiceEventAnswer> {
  const res = await fetch(`${service.url}/event`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      program,
      session,
      moments: ["prompt"],
      ...(idePid !== undefined ? { idePid } : {}),
      configDir,
    }),
  })
  assert.equal(res.status, 200)
  return (await res.json()) as ServiceEventAnswer
}

test("only the session whose IDE process owns a stale MCP server gets the conditional instruction until current", async () => {
  const fixture = makeFixture()
  const service = await startRizzstructionsService({
    configDir: fixture.configDir,
    port: 0,
    announce: false,
    env: fixture.env,
  })
  try {
    // Publish stale rattorney MCP server owned by IDE PID 50001 (synthetic PID not alive on host).
    await publishMachineMcpState(service, [
      { tool: "rattorney", pid: 999901, idePid: 50001, desiredIdentity: "abcd1234abcd1234" },
    ])

    // Machine publication must not create a fake live session.
    assert.equal(service.sessions.sessionCount(), 0)
    assert.deepEqual(service.sessions.liveSessions(), [])

    // Session 1 registers IDE PID 50001 via Claude Code SessionStart hook through ide-adapter.
    const tool = createRizzstructionsTool({
      configDir: fixture.configDir,
      env: { ...fixture.env, RIZZSTRUCTIONS_SERVICE_URL: service.url },
    })
    await runHook({
      adapter: createClaudeCodeAdapter(),
      tools: [tool],
      payload: { hook_event_name: "SessionStart", session_id: "ses-affected", source: "startup", cwd: "/tmp" },
      idePid: 50001,
    })

    // Prompt in affected session receives the stale MCP server conditional instruction.
    const affectedRun = await runHook({
      adapter: createClaudeCodeAdapter(),
      tools: [tool],
      payload: { hook_event_name: "UserPromptSubmit", session_id: "ses-affected", prompt: "check tasks" },
      idePid: 50001,
    })
    assert.match(affectedRun.stdout, /stale-mcp-server/)
    assert.match(affectedRun.stdout, /Your rattorney MCP server runs an outdated build/)
    assert.match(affectedRun.stdout, /use the `rattorney` CLI/)
    assert.match(affectedRun.stdout, /reconnect it via `\/mcp`/)
    assert.doesNotMatch(affectedRun.stdout, /\bSimon\b/)

    // Session 2 belongs to a different IDE PID (50002): must NOT get the instruction.
    const unaffectedRun = await runHook({
      adapter: createAntigravityAdapter(),
      tools: [tool],
      payload: {
        hookEventName: "PreInvocation",
        conversationId: "ses-other",
        invocationNum: 0,
        lastUserInput: "check tasks",
        cwd: "/tmp",
      },
      idePid: 50002,
    })
    assert.doesNotMatch(unaffectedRun.stdout, /stale-mcp-server/)

    // Once wotter reports no stale servers, the next turn in ses-affected stops receiving the instruction.
    await publishMachineMcpState(service, [])
    const afterCurrent = await askPrompt(service, fixture.configDir, "claude-code", "ses-affected", 50001)
    assert.equal(
      afterCurrent.deliveries.some((d) => d.id === "stale-mcp-server"),
      false,
      "stale-mcp-server must stop once server is current",
    )
  } finally {
    await service.close()
    fixture.cleanup()
  }
})

test("a live stale MCP process clears the conditional instruction immediately once the process exits (/mcp reconnect)", async () => {
  const fixture = makeFixture()
  const service = await startRizzstructionsService({
    configDir: fixture.configDir,
    port: 0,
    announce: false,
    env: fixture.env,
  })
  const dummy = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" })
  try {
    const livePid = dummy.pid!
    await publishMachineMcpState(service, [
      { tool: "reqcoon", pid: livePid, idePid: 60001, desiredIdentity: "ffff0000ffff0000" },
    ])

    const whileStale = await askPrompt(service, fixture.configDir, "antigravity", "ses-live", 60001)
    const warning = whileStale.deliveries.find((d) => d.id === "stale-mcp-server")
    assert.ok(warning, "live stale MCP server triggers conditional instruction")
    assert.match(warning.text, /Your reqcoon MCP server runs an outdated build/)
    assert.match(warning.text, /use the `reqcoon` CLI/)
    assert.doesNotMatch(warning.text, /\bSimon\b/)

    // Simulate /mcp reconnect replacing the old process.
    const exited = new Promise<void>((resolveExit) => dummy.once("exit", () => resolveExit()))
    dummy.kill("SIGTERM")
    await exited

    const afterReconnect = await askPrompt(service, fixture.configDir, "antigravity", "ses-live", 60001)
    assert.equal(
      afterReconnect.deliveries.some((d) => d.id === "stale-mcp-server"),
      false,
      "exited stale PID must clear warning immediately without waiting for wotter poll",
    )
  } finally {
    dummy.kill()
    await service.close()
    fixture.cleanup()
  }
})
