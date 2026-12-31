import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createAntigravityAdapter, createClaudeCodeAdapter, runHook } from "@cmoniq/cmoniq-ide-adapter"
import {
  createRizzstructionsTool,
  startRizzstructionsService,
  type HostTargetedGuidance,
  type RizzstructionsService,
  type ServiceEventAnswer,
  type TargetRegistry,
} from "../src/index.js"

const MCP_SERVERS_NAMESPACE = "mcp-servers"

const REGISTRY: TargetRegistry = {
  general: { reminders: [] },
  targets: {},
}

function makeFixture(opts?: {
  readonly registry?: TargetRegistry
  readonly tools?: Record<string, unknown>
}): { readonly configDir: string; readonly env: NodeJS.ProcessEnv; cleanup(): void } {
  const dir = mkdtempSync(join(tmpdir(), "rizz-stale-mcp-"))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(opts?.registry ?? REGISTRY, null, 2))
  const toolsFile = join(dir, "cmoniq-tools.json")
  writeFileSync(
    toolsFile,
    JSON.stringify({ version: 1, tools: opts?.tools ?? { squirrelevant: { enabled: true } } }),
  )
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

function makeGuidance(idePid: number, tools: readonly string[]): HostTargetedGuidance {
  const briefLines = tools.map(
    (tool) =>
      `Your ${tool} MCP server runs an outdated build - use the \`${tool}\` CLI, and ask the user to reconnect it via \`/mcp\`.`,
  )
  return {
    idePid,
    tools,
    full: `${briefLines.join("\n")}\nUntil reconnected, prefer the CLI so calls run on the current build.`,
    brief: briefLines.join(" "),
    nudge: tools
      .map((tool) => `${tool} MCP server outdated: use \`${tool}\` CLI and ask the user for \`/mcp\` reconnect.`)
      .join(" "),
  }
}

async function publishMachineMcpState(
  service: RizzstructionsService,
  value: {
    readonly stale: readonly { tool: string; pid: number; idePid: number | null; desiredIdentity?: string }[]
    readonly guidance?: readonly HostTargetedGuidance[]
  },
): Promise<void> {
  const res = await fetch(`${service.url}/state`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      program: "wotter",
      scope: "machine",
      namespace: MCP_SERVERS_NAMESPACE,
      value,
    }),
  })
  assert.equal(res.status, 200)
}

async function askEvent(
  service: RizzstructionsService,
  configDir: string,
  program: string,
  session: string,
  opts?: {
    readonly idePid?: number
    readonly moments?: readonly string[]
    readonly eventKind?: string
    readonly eventId?: string
    readonly promptOnlyHost?: boolean
  },
): Promise<ServiceEventAnswer> {
  const res = await fetch(`${service.url}/event`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      program,
      session,
      moments: opts?.moments ?? ["prompt"],
      ...(opts?.idePid !== undefined ? { idePid: opts.idePid } : {}),
      ...(opts?.eventId
        ? {
            commitMode: "handoff",
            eventId: opts.eventId,
            eventKind: opts.eventKind ?? "prompt",
            ...(opts.promptOnlyHost !== undefined ? { promptOnlyHost: opts.promptOnlyHost } : {}),
          }
        : {}),
      configDir,
    }),
  })
  assert.equal(res.status, 200)
  return (await res.json()) as ServiceEventAnswer
}

async function askPrompt(
  service: RizzstructionsService,
  configDir: string,
  program: string,
  session: string,
  idePid?: number,
): Promise<ServiceEventAnswer> {
  return askEvent(service, configDir, program, session, { idePid })
}

async function confirmHandoff(
  service: RizzstructionsService,
  program: string,
  session: string,
  eventId: string,
  answer: ServiceEventAnswer,
): Promise<void> {
  if (!answer.handoff?.awaitsConfirmation) return
  const res = await fetch(`${service.url}/handoff`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      program,
      session,
      eventId,
      epoch: answer.handoff.epoch,
      ...(answer.handoff.sayText ? { sayStatus: "emitted", sayBoundary: "stdout-write" } : {}),
    }),
  })
  assert.equal(res.status, 200)
}

function collectTsFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...collectTsFiles(full))
    else if (entry.name.endsWith(".ts")) out.push(full)
  }
  return out
}

test("t-792434: generic runtime holds zero wotter-specific process inspection, stale-server diagnosis, or guidance text", () => {
  const srcRoot = fileURLToPath(new URL("../../src", import.meta.url))

  for (const retired of [
    "conditional-instructions/stale-mcp-server.ts",
    "service/session-ide-mcp-state.ts",
    "companions/wotter-session-state.ts",
  ]) {
    assert.equal(existsSync(join(srcRoot, retired)), false, `retired file src/${retired} must be removed`)
  }

  const forbidden =
    /CMONIQ_MCP_BUILD_IDENTITY|readProcEnvVar|isReportedMcpServerStillStale|StaleMcpServerEntry|SessionIdeMcpState|WotterSessionState|runs an outdated build|reconnect it via `\/mcp`|\/proc\/\$\{.*\}\/environ/g

  for (const filePath of collectTsFiles(srcRoot)) {
    const content = readFileSync(filePath, "utf8")
    const matches = [...content.matchAll(forbidden)].map((m) => m[0])
    assert.deepEqual(
      matches,
      [],
      `${filePath} must not contain wotter-specific process inspection, stale-server diagnosis, or guidance wording`,
    )
  }
})

test("routes owner-supplied stale MCP guidance strictly to the owning IDE and stops on clearing publication", async () => {
  const fixture = makeFixture()
  const service = await startRizzstructionsService({
    configDir: fixture.configDir,
    port: 0,
    announce: false,
    env: fixture.env,
  })
  try {
    await publishMachineMcpState(service, {
      stale: [
        { tool: "rattorney", pid: 999901, idePid: 50001, desiredIdentity: "abcd1234abcd1234" },
        { tool: "reqcoon", pid: 999902, idePid: 50002, desiredIdentity: "abcd1234abcd1234" },
      ],
      guidance: [makeGuidance(50001, ["rattorney"]), makeGuidance(50002, ["reqcoon"])],
    })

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
      payload: { hook_event_name: "SessionStart", session_id: "ses-alpha", source: "startup", cwd: "/tmp" },
      idePid: 50001,
    })

    // Session 1 gets only IDE 50001's guidance (rattorney, never reqcoon).
    const alphaRun = await runHook({
      adapter: createClaudeCodeAdapter(),
      tools: [tool],
      payload: { hook_event_name: "UserPromptSubmit", session_id: "ses-alpha", prompt: "check tasks" },
      idePid: 50001,
    })
    assert.match(alphaRun.stdout, /stale-mcp-server/)
    assert.match(alphaRun.stdout, /Your rattorney MCP server runs an outdated build/)
    assert.doesNotMatch(alphaRun.stdout, /reqcoon/)
    assert.doesNotMatch(alphaRun.stdout, /\bSimon\b/)

    // Session 2 belongs to IDE PID 50002: gets only reqcoon, never rattorney.
    const betaRun = await runHook({
      adapter: createAntigravityAdapter(),
      tools: [tool],
      payload: {
        hookEventName: "PreInvocation",
        conversationId: "ses-beta",
        invocationNum: 0,
        lastUserInput: "check tasks",
        cwd: "/tmp",
      },
      idePid: 50002,
    })
    assert.match(betaRun.stdout, /STALE MCP SERVER/)
    assert.match(betaRun.stdout, /Your reqcoon MCP server runs an outdated build/)
    assert.doesNotMatch(betaRun.stdout, /rattorney/)

    // Session 3 belongs to IDE PID 50003 and Session 4 has no IDE PID: both stay silent.
    const gammaAnswer = await askPrompt(service, fixture.configDir, "claude-code", "ses-gamma", 50003)
    assert.equal(gammaAnswer.deliveries.some((d) => d.id === "stale-mcp-server"), false)

    const ownerlessAnswer = await askPrompt(service, fixture.configDir, "claude-code", "ses-ownerless")
    assert.equal(ownerlessAnswer.deliveries.some((d) => d.id === "stale-mcp-server"), false)

    // Once wotter publishes a clearing snapshot, ses-alpha stops receiving the instruction.
    await publishMachineMcpState(service, { stale: [], guidance: [] })
    const afterCurrent = await askPrompt(service, fixture.configDir, "claude-code", "ses-alpha", 50001)
    assert.equal(
      afterCurrent.deliveries.some((d) => d.id === "stale-mcp-server"),
      false,
      "stale-mcp-server must stop once wotter publishes a clearing snapshot",
    )
  } finally {
    await service.close()
    fixture.cleanup()
  }
})

test("legacy stale-only snapshot without owner-rendered guidance emits nothing and disabled wotter stays silent", async () => {
  const fixture = makeFixture()
  const service = await startRizzstructionsService({
    configDir: fixture.configDir,
    port: 0,
    announce: false,
    env: fixture.env,
  })
  try {
    await publishMachineMcpState(service, {
      stale: [{ tool: "rattorney", pid: 999901, idePid: 50001, desiredIdentity: "abcd1234abcd1234" }],
    })
    const legacyOnly = await askPrompt(service, fixture.configDir, "claude-code", "ses-legacy-only", 50001)
    assert.equal(
      legacyOnly.deliveries.some((d) => d.id === "stale-mcp-server"),
      false,
      "cut-over runtime must not diagnose or render guidance from raw stale entries",
    )
  } finally {
    await service.close()
    fixture.cleanup()
  }

  const disabledFixture = makeFixture({ tools: { wotter: { enabled: false } } })
  const disabledService = await startRizzstructionsService({
    configDir: disabledFixture.configDir,
    port: 0,
    announce: false,
    env: disabledFixture.env,
  })
  try {
    await publishMachineMcpState(disabledService, {
      stale: [{ tool: "rattorney", pid: 999901, idePid: 50001 }],
      guidance: [makeGuidance(50001, ["rattorney"])],
    })
    const answer = await askPrompt(disabledService, disabledFixture.configDir, "claude-code", "ses-disabled", 50001)
    assert.equal(answer.deliveries.some((d) => d.id === "stale-mcp-server"), false)
  } finally {
    await disabledService.close()
    disabledFixture.cleanup()
  }
})

test("clearing or replacing host-routed guidance invalidates a queued stale-mcp-server warning before emission", async () => {
  // Fill nearly the full 7,500 B prompt budget with critical reminders so high-priority
  // stale-mcp-server is deferred into the server pendingQueue on Turn 1.
  const crowdedRegistry: TargetRegistry = {
    general: {
      reminders: [
        {
          id: "critical-opener",
          title: "Critical opener",
          priority: "critical",
          forms: { full: "X".repeat(6500), brief: "Critical brief", nudge: "Critical nudge" },
        },
        ...Array.from({ length: 16 }, (_, idx) => ({
          id: `pad-${idx + 1}`,
          title: `Pad ${idx + 1}`,
          priority: "critical" as const,
          forms: { full: "Y".repeat(12), brief: `P${idx + 1}`, nudge: `P${idx + 1}` },
        })),
      ],
    },
    targets: {},
  }
  const fixture = makeFixture({ registry: crowdedRegistry })
  const service = await startRizzstructionsService({
    configDir: fixture.configDir,
    port: 0,
    announce: false,
    env: fixture.env,
  })
  try {
    await publishMachineMcpState(service, {
      stale: [{ tool: "rattorney", pid: 999901, idePid: 70001 }],
      guidance: [makeGuidance(70001, ["rattorney"])],
    })
    const turn1 = await askEvent(service, fixture.configDir, "claude-code", "ses-queued-clear", {
      idePid: 70001,
      moments: ["prompt"],
      eventKind: "prompt",
      eventId: "ev-clear-1",
    })
    assert.equal(
      turn1.deliveries.some((d) => d.id === "stale-mcp-server"),
      false,
      "stale-mcp-server should be deferred into the pending queue on a crowded opening prompt",
    )
    await confirmHandoff(service, "claude-code", "ses-queued-clear", "ev-clear-1", turn1)

    // Clearing publication arrives before Turn 2 -> queued stale warning must be dropped, never emitted.
    await publishMachineMcpState(service, { stale: [], guidance: [] })
    const turn2 = await askEvent(service, fixture.configDir, "claude-code", "ses-queued-clear", {
      idePid: 70001,
      moments: ["prompt"],
      eventKind: "prompt",
      eventId: "ev-clear-2",
    })
    assert.equal(
      turn2.deliveries.some((d) => d.id === "stale-mcp-server"),
      false,
      "queued stale warning must be invalidated when clearing publication arrives",
    )
    await confirmHandoff(service, "claude-code", "ses-queued-clear", "ev-clear-2", turn2)

    // Separate session: Turn 1 queues rattorney; before Turn 2 guidance narrows to reqcoon -> only reqcoon emits.
    await publishMachineMcpState(service, {
      stale: [{ tool: "rattorney", pid: 999901, idePid: 70002 }],
      guidance: [makeGuidance(70002, ["rattorney"])],
    })
    const replace1 = await askEvent(service, fixture.configDir, "claude-code", "ses-queued-replace", {
      idePid: 70002,
      moments: ["prompt"],
      eventKind: "prompt",
      eventId: "ev-replace-1",
    })
    assert.equal(replace1.deliveries.some((d) => d.id === "stale-mcp-server"), false)
    await confirmHandoff(service, "claude-code", "ses-queued-replace", "ev-replace-1", replace1)

    await publishMachineMcpState(service, {
      stale: [{ tool: "reqcoon", pid: 999902, idePid: 70002 }],
      guidance: [makeGuidance(70002, ["reqcoon"])],
    })
    const replace2 = await askEvent(service, fixture.configDir, "claude-code", "ses-queued-replace", {
      idePid: 70002,
      moments: ["prompt"],
      eventKind: "prompt",
      eventId: "ev-replace-2",
    })
    const delivered = replace2.deliveries.find((d) => d.id === "stale-mcp-server")
    assert.ok(delivered, "updated host-routed guidance should be delivered on Turn 2")
    assert.match(delivered.text, /reqcoon/)
    assert.doesNotMatch(delivered.text, /rattorney/)
    await confirmHandoff(service, "claude-code", "ses-queued-replace", "ev-replace-2", replace2)
  } finally {
    await service.close()
    fixture.cleanup()
  }
})
