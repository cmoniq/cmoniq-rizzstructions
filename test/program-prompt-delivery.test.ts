import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createClaudeCodeAdapter, isolatedIdeEnv, runHook, type PromptEvent } from "@cmoniq/cmoniq-ide-adapter"
import {
  createRizzstructionsTool,
  publishServiceState,
  startRizzstructionsService,
  type TargetRegistry,
} from "../src/index.js"
import { readSessionState } from "../src/tools/session-state.js"

/**
 * Tests for SRQ-RIZ-085: suppressing delivery on program prompts in sessions that already hold
 * an earlier user or unknown prompt, keeping the turn and stored prompt unchanged, delivering
 * due texts at the next speakable tool call (or next speakable event when tool calls are
 * observe-only), and preserving delivery in program-only sessions.
 */

const REGISTRY: TargetRegistry = {
  general: {
    reminders: [
      {
        id: "always-on",
        title: "ALWAYS ON",
        forms: {
          full: "Follow the always-on reminder.",
          brief: "Follow the always-on reminder.",
          nudge: "Follow the always-on reminder.",
        },
      },
    ],
  },
  domains: {
    "testing-and-reliability": {
      description: "Testing and reliability craft.",
      rules: "domains/testing-and-reliability/AGENTS.md",
      rulesBrief: "Write failing tests first.",
      rulesNudge: "Test first.",
      skills: ["repro-first-bugfix"],
    },
  },
  skills: {
    "repro-first-bugfix": {
      situation: "you fix a bug",
      triggers: [{ requestMatches: "\\bbug\\b" }],
      brief: "Reproduce the bug in a failing test first.",
      nudge: "No red, no fix.",
    },
  },
}

interface Fixture {
  readonly configDir: string
  readonly env: NodeJS.ProcessEnv
  readonly serviceUrl: string
  close(): Promise<void>
}

async function startFixture(): Promise<Fixture> {
  const root = mkdtempSync(join(tmpdir(), "rizz-program-prompt-"))
  writeFileSync(join(root, "targets.json"), JSON.stringify(REGISTRY, null, 2))
  const domainDir = join(root, "domains", "testing-and-reliability")
  mkdirSync(domainDir, { recursive: true })
  writeFileSync(join(domainDir, "AGENTS.md"), "# Testing Rules\nAlways write a failing test first.\n")
  const skillDir = join(domainDir, "skills", "repro-first-bugfix")
  mkdirSync(skillDir, { recursive: true })
  writeFileSync(
    join(skillDir, "SKILL.md"),
    "---\nname: repro-first-bugfix\ndescription: Reproduce bugs before fixing\n---\n# Repro First Bugfix\nReproduce the bug before fixing it.\n",
  )

  const toolsFile = join(root, "cmoniq-tools.json")
  writeFileSync(toolsFile, JSON.stringify({ version: 1, tools: { rattorney: { enabled: true } } }), "utf8")

  const baseEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...isolatedIdeEnv(root),
    RIZZSTRUCTIONS_STATE_DIR: join(root, "state"),
    RIZZSTRUCTIONS_CONFIG_DIR: root,
    RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
    CMONIQ_TOOLS_FILE: toolsFile,
  }
  const service = await startRizzstructionsService({
    configDir: root,
    port: 0,
    announce: false,
    env: baseEnv,
  })
  const env: NodeJS.ProcessEnv = { ...baseEnv, RIZZSTRUCTIONS_SERVICE_URL: service.url }
  return {
    configDir: root,
    env,
    serviceUrl: service.url,
    async close() {
      await service.close()
      rmSync(root, { recursive: true, force: true })
    },
  }
}

interface HookOutput {
  hookSpecificOutput?: { hookEventName?: string; additionalContext?: string }
}

async function runClaudeHook(
  fixture: Fixture,
  payload: Record<string, unknown>,
): Promise<{ output: HookOutput | undefined; stdout: string }> {
  const result = await runHook({
    adapter: createClaudeCodeAdapter(),
    tools: [createRizzstructionsTool({ configDir: fixture.configDir, env: fixture.env, logDir: null })],
    payload,
  })
  const stdout = result.stdout.trim()
  return { stdout, output: stdout ? (JSON.parse(stdout) as HookOutput) : undefined }
}

function claudePrompt(sessionId: string, promptId: string, text: string) {
  return {
    session_id: sessionId,
    cwd: "/work/sample-app",
    hook_event_name: "UserPromptSubmit",
    prompt_id: promptId,
    prompt: text,
  }
}

function claudeReadAfter(sessionId: string, promptId: string, filePath: string) {
  return {
    session_id: sessionId,
    cwd: "/work/sample-app",
    hook_event_name: "PostToolUse",
    prompt_id: promptId,
    tool_name: "Read",
    tool_input: { file_path: filePath },
    tool_response: { file: { content: "export const ok = true\n" } },
  }
}

function directPrompt(sessionId: string, origin: PromptEvent["origin"], promptId: string, text: string): PromptEvent {
  return {
    kind: "prompt",
    ide: "claude-code",
    sessionId,
    promptId,
    prompt: text,
    origin,
    marks: [`test:${origin}`],
    cwd: "/work/sample-app",
    ideDetails: {},
    sources: {},
  }
}

test("SRQ-RIZ-085: a notification after an earlier user prompt gets no text and keeps turn and stored prompt unchanged", async () => {
  const fixture = await startFixture()
  const sessionId = "s-user-then-notif"
  try {
    await publishServiceState(
      {
        program: "claude-code",
        session: sessionId,
        namespace: "contract",
        value: {
          phase: "working",
          isChatOnly: false,
          requests: [{ meaning: "fix the parser", outcome: "in progress", thread: [] }],
          activeRequests: [{ meaning: "fix the parser", expectedResult: "parser passes", phase: "working" }],
          paths: [],
          settled: [],
        },
      },
      { env: fixture.env, startOnDemand: false },
    )

    const first = await runClaudeHook(fixture, claudePrompt(sessionId, "p-user-1", "please fix the parser"))
    assert.match(first.output?.hookSpecificOutput?.additionalContext ?? "", /Active requests in this session/)
    assert.match(first.output?.hookSpecificOutput?.additionalContext ?? "", /Follow the always-on reminder/)

    const before = readSessionState("claude-code", sessionId, fixture.env)
    assert.equal(before.turnKey, "p-user-1")
    assert.equal(before.prompt, "please fix the parser")

    // Background command completion arrives as a <task-notification> (origin: program) with a new prompt_id.
    const notif = await runClaudeHook(
      fixture,
      claudePrompt(
        sessionId,
        "p-notif-2",
        "<task-notification>\n<task-id>bg-1</task-id>\n<status>completed</status>\n</task-notification>",
      ),
    )
    assert.equal(notif.stdout, "", "a program notification after a user prompt must deliver no text")

    const afterNotif = readSessionState("claude-code", sessionId, fixture.env)
    assert.equal(afterNotif.turnKey, "p-user-1", "turnKey must stay unchanged on program notification")
    assert.equal(afterNotif.prompt, "please fix the parser", "stored prompt must stay unchanged on program notification")

    // The next tool call carries the notification's prompt_id and must still preserve the user's turnKey and prompt.
    await runClaudeHook(fixture, claudeReadAfter(sessionId, "p-notif-2", "/work/sample-app/src/parser.ts"))
    const afterTool = readSessionState("claude-code", sessionId, fixture.env)
    assert.equal(afterTool.turnKey, "p-user-1", "tool.after with notification prompt_id must keep the user turnKey")
    assert.equal(afterTool.prompt, "please fix the parser", "tool.after with notification prompt_id must keep the user prompt")
  } finally {
    await fixture.close()
  }
})

test("SRQ-RIZ-085: a notification after an earlier unknown prompt also gets no text and keeps turn and stored prompt unchanged", async () => {
  const fixture = await startFixture()
  const sessionId = "s-unknown-then-notif"
  const tool = createRizzstructionsTool({ configDir: fixture.configDir, env: fixture.env, logDir: null })
  try {
    const first = await tool.handle(directPrompt(sessionId, "unknown", "p-unk-1", "inspect the logs"))
    assert.ok(first.some((a) => a.kind === "say"), "initial unknown-origin prompt delivers normally")

    const second = await tool.handle(directPrompt(sessionId, "program", "p-prog-2", "<task-notification><task-id>bg-2</task-id></task-notification>"))
    assert.deepEqual(second, [], "program prompt after unknown prompt delivers no text")

    const state = readSessionState("claude-code", sessionId, fixture.env)
    assert.equal(state.turnKey, "p-unk-1")
    assert.equal(state.prompt, "inspect the logs")
  } finally {
    await fixture.close()
  }
})

test("SRQ-RIZ-085: a text due at a notification arrives at the next speakable tool call", async () => {
  const fixture = await startFixture()
  const sessionId = "s-deferred-to-tool"
  try {
    const first = await runClaudeHook(fixture, claudePrompt(sessionId, "p-user-1", "let us check the codebase"))
    assert.match(first.output?.hookSpecificOutput?.additionalContext ?? "", /Follow the always-on reminder/)

    // Now a focus and an active bug request make the domain rules and waiting skill due.
    await publishServiceState(
      {
        program: "claude-code",
        session: sessionId,
        namespace: "contract",
        value: {
          phase: "working",
          isChatOnly: false,
          focus: { abilities: ["domain:testing-and-reliability"] },
          requests: [{ meaning: "fix the crash bug", outcome: "in progress", thread: [] }],
          activeRequests: [{ meaning: "fix the crash bug", expectedResult: "bug is fixed", phase: "working" }],
          paths: [],
          settled: [],
        },
      },
      { env: fixture.env, startOnDemand: false },
    )

    // Notification arrives while the domain rules and waiting skill are due -> stays silent.
    const notif = await runClaudeHook(
      fixture,
      claudePrompt(sessionId, "p-notif-2", "<task-notification><task-id>bg-3</task-id>done</task-notification>"),
    )
    assert.equal(notif.stdout, "", "due texts must not be delivered at the program notification")

    // Next speakable tool call receives the due domain rules and waiting skill.
    const toolCall = await runClaudeHook(fixture, claudeReadAfter(sessionId, "p-notif-2", "/work/sample-app/src/app.ts"))
    const ctx = toolCall.output?.hookSpecificOutput?.additionalContext ?? ""
    assert.match(ctx, /Always write a failing test first/, "due domain rules must arrive at the next tool call")
    assert.match(ctx, /Reproduce the bug before fixing it/, "due waiting skill must arrive at the next tool call")
  } finally {
    await fixture.close()
  }
})

test("SRQ-RIZ-085: when tool calls are observe-only, due texts deferred past a notification arrive at the next speakable event", async () => {
  const fixture = await startFixture()
  const sessionId = "s-observe-only-tools"
  const tool = createRizzstructionsTool({ configDir: fixture.configDir, env: fixture.env, logDir: null })
  try {
    const first = await tool.handle(
      { ...directPrompt(sessionId, "user", "p-user-1", "start session"), ide: "antigravity" },
      { canSay: true, supportsContextMarks: false },
    )
    assert.ok(first.some((a) => a.kind === "say"))

    await publishServiceState(
      {
        program: "antigravity",
        session: sessionId,
        namespace: "contract",
        value: {
          phase: "working",
          isChatOnly: false,
          focus: { abilities: ["domain:testing-and-reliability"] },
          requests: [{ meaning: "fix the crash bug", outcome: "in progress", thread: [] }],
          activeRequests: [{ meaning: "fix the crash bug", expectedResult: "bug is fixed", phase: "working" }],
          paths: [],
          settled: [],
        },
      },
      { env: fixture.env, startOnDemand: false },
    )

    const notif = await tool.handle(
      { ...directPrompt(sessionId, "program", "p-prog-2", "background task finished"), ide: "antigravity" },
      { canSay: true, supportsContextMarks: false },
    )
    assert.deepEqual(notif, [], "program wakeup after user prompt delivers nothing")

    const observeTool = await tool.handle(
      {
        kind: "tool.after",
        ide: "antigravity",
        sessionId,
        promptId: "p-prog-2",
        tool: "read_file",
        path: "/work/sample-app/src/app.ts",
        result: "ok",
      },
      { canSay: false, supportsContextMarks: false },
    )
    assert.deepEqual(observeTool, [], "observe-only tool call cannot speak")

    const nextUser = await tool.handle(
      { ...directPrompt(sessionId, "user", "p-user-3", "continue"), ide: "antigravity" },
      { canSay: true, supportsContextMarks: false },
    )
    const said = nextUser
      .filter((a): a is { kind: "say"; text: string } => a.kind === "say")
      .map((a) => a.text)
      .join("\n")
    assert.match(said, /Always write a failing test first/, "due rules arrive at next speakable event")
    assert.match(said, /Reproduce the bug before fixing it/, "due waiting skill arrives at next speakable event")
  } finally {
    await fixture.close()
  }
})

test("SRQ-RIZ-085: a session whose only prompt comes from a program still gets its texts", async () => {
  const fixture = await startFixture()
  const sessionId = "s-program-only"
  const tool = createRizzstructionsTool({ configDir: fixture.configDir, env: fixture.env, logDir: null })
  try {
    await publishServiceState(
      {
        program: "claude-code",
        session: sessionId,
        namespace: "contract",
        value: {
          phase: "reading",
          isChatOnly: false,
          requests: [],
          activeRequests: [],
          paths: [],
          settled: [],
        },
      },
      { env: fixture.env, startOnDemand: false },
    )

    const first = await tool.handle(directPrompt(sessionId, "program", "p-batch-1", "Implement batch task t-123."))
    const firstText = first
      .filter((a): a is { kind: "say"; text: string } => a.kind === "say")
      .map((a) => a.text)
      .join("\n")
    assert.match(firstText, /Follow the always-on reminder/, "program-only session receives general reminders")
    assert.match(firstText, /Four-ears request reading/, "program-only session receives contract instructions")

    const state = readSessionState("claude-code", sessionId, fixture.env)
    assert.equal(state.turnKey, "p-batch-1")
    assert.equal(state.prompt, "Implement batch task t-123.")
  } finally {
    await fixture.close()
  }
})
