import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createClaudeCodeAdapter, runHook } from "@cmoniq/cmoniq-ide-adapter"
import { installFixtureContributionDeck } from "./contribution-companion-fixture.js"
import {
  createRizzstructionsTool,
  startRizzstructionsService,
  type RizzstructionsService,
  type TargetRegistry,
} from "../src/index.js"

/**
 * The tool of Claude Code with the service of the machine.
 *
 * The tool asks the service; when the service cannot be reached, it falls back to the
 * deterministic evaluation of the registry and tells the agent what is missing.
 */
const REGISTRY: TargetRegistry = {
  general: {
    reminders: [
      {
        id: "precise",
        title: "PRECISE CHANGES",
        enabled: true,
        forms: { full: "Long precise rule.", brief: "Long precise rule.", nudge: "Short precise." },
      },
    ],
  },
  targets: {
    harness: {
      description: "The OpenCode setup of this machine.",
      scopes: {
        develop: {
          match: { keywords: ["opencode", "rizzstructions"] },
          conditionalInstructions: [
            {
              id: "validate-after-edit",
              label: "harness validation reminder",
              on: "prompt",
              priority: "normal",
              trigger: { when: { promptMatches: "plugin" }, followUpAction: "Run the validator." },
              forms: { full: "Harness reminder: run the validator.", brief: "Harness reminder: run the validator.", nudge: "Harness reminder: run the validator." },
            },
          ],
        },
      },
    },
  },
}

/** The answer of a Claude Code hook. */
interface HookOutput {
  hookSpecificOutput?: { hookEventName?: string; additionalContext?: string }
}

/** A fixture: the config dir of the rules and the state dir of the tool. */
interface Fixture {
  readonly configDir: string
  readonly stateDir: string
  readonly env: NodeJS.ProcessEnv
  readonly cardDigest: string
  cleanup(): void
}

/** Write the registry of the rules into a fresh directory. */
function writeFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), "rizz-service-host-"))
  writeFileSync(join(root, "targets.json"), JSON.stringify(REGISTRY, null, 2))
  const toolsFile = join(root, "cmoniq-tools.json")
  writeFileSync(
    toolsFile,
    JSON.stringify({
      version: 1,
      tools: {
        rattorney: { package: "@cmoniq/cmoniq-rattorney" },
        squirrelevant: { enabled: true },
      },
    }),
  )
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: root,
    XDG_STATE_HOME: join(root, "xdg-state"),
    XDG_CONFIG_HOME: join(root, "xdg-config"),
    CMONIQ_TOOLS_FILE: toolsFile,
    RIZZSTRUCTIONS_STATE_DIR: join(root, "state"),
    RIZZSTRUCTIONS_CONFIG_DIR: root,
    // The test asks the tool, not a daemon: no service is started behind it.
    RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
  }
  const compiled = installFixtureContributionDeck(env, {
    tool: "beacon",
    files: { "files/card.md": "Active work: {{summary}}." },
    contributions: [
      {
        id: "session-card",
        label: "active session card",
        wireId: "accountability-card",
        on: ["prompt"],
        priority: "high",
        cadence: "per-turn",
        factKeys: ["summary"],
        forms: { fullFile: "files/card.md", brief: "Active: {{summary}}.", nudge: "Active: {{summary}}." },
      },
    ],
  })
  return {
    configDir: root,
    stateDir: join(root, "state"),
    env,
    cardDigest: compiled.get("beacon/session-card")!.digest,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

/**
 * Run one hook call the way the plugin of the interface runs it.
 *
 * The plugin hands the payload of the hook to the tool and takes the answer of the tool; the
 * test drives the same way, so the answer is the answer Claude Code takes.
 */
async function hook(
  fixture: Fixture,
  payload: Record<string, unknown>,
  serviceUrl: string,
): Promise<{ stdout: string; output: HookOutput | undefined }> {
  const result = await runHook({
    adapter: createClaudeCodeAdapter(),
    tools: [
      createRizzstructionsTool({
        configDir: fixture.configDir,
        env: { ...fixture.env, RIZZSTRUCTIONS_SERVICE_URL: serviceUrl },
      }),
    ],
    payload,
  })
  const text = result.stdout.trim()
  return { stdout: result.stdout, output: text ? (JSON.parse(text) as HookOutput) : undefined }
}

/** Publish the state of the contract namespace of a session. */
async function publishContract(service: RizzstructionsService, session: string): Promise<void> {
  const res = await fetch(`${service.url}/state`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      program: "claude-code",
      session,
      namespace: "contract",
      value: {
        phase: "working",
        isChatOnly: false,
        requests: [{ meaning: "the service of the machine", outcome: "in progress", thread: ["r1"] }],
        activeRequests: [{ meaning: "the service of the machine", phase: "working" }],
        settled: [],
      },
    }),
  })
  assert.equal(res.status, 200)
}

test("the tool of Claude Code takes the deliveries of the service", async () => {
  const fixture = writeFixture()
  const service = await startRizzstructionsService({
    configDir: fixture.configDir,
    port: 0,
    announce: false,
    env: fixture.env,
  })
  try {
    await publishContract(service, "s1")
    const { output } = await hook(
      fixture,
      { hook_event_name: "UserPromptSubmit", session_id: "s1", prompt: "please edit the opencode rizzstructions plugin" },
      service.url,
    )

    const context = output?.hookSpecificOutput?.additionalContext ?? ""
    // The deterministic instruction of the registry comes from the service as well.
    assert.match(context, /section rizzstructions\.instruction harness:validate-after-edit/)
    // The service answered: nothing is missing.
    assert.doesNotMatch(context, /missing=/)
  } finally {
    await service.close()
    fixture.cleanup()
  }
})

test("SRQ-RIZ-040: Claude Code gets the card of the published requests with the next message", async () => {
  const fixture = writeFixture()
  const service = await startRizzstructionsService({ configDir: fixture.configDir, port: 0, announce: false, env: fixture.env })
  try {
    const message = { hook_event_name: "UserPromptSubmit", session_id: "s3", prompt: "please land the fix" }
    const before = await hook(fixture, message, service.url)
    assert.doesNotMatch(before.stdout, /accountability-card/)
    await fetch(`${service.url}/state`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        program: "claude-code",
        session: "s3",
        contribute: {
          owner: "beacon",
          id: "session-card",
          revision: 1,
          contract: 1,
          content: { ref: "beacon/session-card", digest: fixture.cardDigest },
          facts: { summary: "the service of the machine" },
          observedAt: new Date().toISOString(),
        },
      }),
    })
    const { output } = await hook(fixture, message, service.url)
    const context = output?.hookSpecificOutput?.additionalContext ?? ""
    assert.match(context, /section rizzstructions\.instruction accountability-card/)
    assert.match(context, /the service of the machine/)
  } finally {
    await service.close()
    fixture.cleanup()
  }
})

test("the tool falls back when the service cannot be reached and tells the agent", async () => {
  const fixture = writeFixture()
  try {
    // A port that answers nothing: the service is not there.
    const { output } = await hook(
      fixture,
      { hook_event_name: "UserPromptSubmit", session_id: "s1", prompt: "please edit the opencode rizzstructions plugin" },
      "http://127.0.0.1:9",
    )

    const context = output?.hookSpecificOutput?.additionalContext ?? ""
    // The agent is told what is missing.
    assert.match(context, /<rizzstructions missing="service-unreachable"/)
    // The deterministic instructions are still spoken.
    assert.match(context, /section rizzstructions\.instruction validate-after-edit/)
  } finally {
    fixture.cleanup()
  }
})

test("the agent is told on a tool call as well", async () => {
  const fixture = writeFixture()
  try {
    const { output } = await hook(
      fixture,
      {
        hook_event_name: "PostToolUse",
        session_id: "s2",
        prompt_id: "p1",
        tool_name: "Edit",
        tool_input: { file_path: "src/targets/x.ts" },
        tool_response: "the file was edited",
        duration_ms: 12,
        cwd: "/work/sample-app",
      },
      "http://127.0.0.1:9",
    )

    const context = output?.hookSpecificOutput?.additionalContext ?? ""
    assert.match(context, /<rizzstructions missing="service-unreachable"/)
  } finally {
    fixture.cleanup()
  }
})
