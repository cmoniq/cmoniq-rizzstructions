import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { createClaudeCodeAdapter, isolatedIdeEnv, runHook, type Tool } from "@cmoniq/cmoniq-ide-adapter"
import {
  createProjectHandbooksTool,
  createRizzstructionsTool,
  defaultConfigDir,
  hostStateDir,
  publishServiceState,
  startRizzstructionsService,
  type TargetRegistry,
} from "../src/index.js"
import { closeLogger, optionalLogger } from "../src/logging/logger.js"
import { installFixtureContributionDeck } from "./contribution-companion-fixture.js"

/**
 * rizzstructions as a tool of the agentic IDE adapter interface: the plugin of Claude Code hands
 * the events of the session to the tool, and the tool speaks the conditional instructions of
 * `targets.json` into the session at the moment they apply. Proves TST-RIZ-029 for the program
 * `claude-code` — the system requirement whose proof this suite carries beside `cue-cli.test.ts`.
 */
const REGISTRY: TargetRegistry = {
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
  domains: {
    "technical-writing": {
      description: "Technical writing craft.",
      match: { paths: ["05_documentation/docs/"] },
      conditionalInstructions: [
        {
          id: "docusaurus-link-check",
          label: "docusaurus fast link check",
          on: "tool.after",
          // No policy: in Claude Code a conditional instruction still speaks once per turn, because the transcript
          // keeps what was said.
          priority: "normal",
          trigger: { when: { tools: ["edit", "write"], pathContains: ["05_documentation/docs/"] }, followUpAction: "Run the fast link check." },
          forms: { full: "Docusaurus docs edited — run the fast link check.", brief: "Docusaurus docs edited — run the fast link check.", nudge: "Docusaurus docs edited — run the fast link check." },
        },
      ],
    },
  },
}

/** The hook script of the plugin of the interface — `dist/test` -> the packages of the repository. */
const PLUGIN_HOOK = fileURLToPath(
  new URL(
    "../../../ide-adapter/programs/claude-code/bin/agentic-ide-hook.mjs",
    import.meta.url,
  ),
)

interface Fixture {
  readonly configDir: string
  readonly stateDir: string
  readonly env: NodeJS.ProcessEnv
  cleanup(): void
}

function writeFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), "rizz-claude-code-"))
  writeFileSync(join(root, "targets.json"), JSON.stringify(REGISTRY, null, 2))
  return {
    configDir: root,
    stateDir: join(root, "state"),
    env: {
      ...process.env,
      // Every IDE of the machine lives in the folder of the test, whatever the shell pins.
      ...isolatedIdeEnv(root),
      RIZZSTRUCTIONS_STATE_DIR: join(root, "state"),
      RIZZSTRUCTIONS_CONFIG_DIR: root,
      // The test asks the tool, not a daemon: no service is started behind it.
      RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

interface HookOutput {
  hookSpecificOutput?: { hookEventName?: string; additionalContext?: string; permissionDecision?: string }
}

/** The answer of one hook call: the payload on stdin, the answer on stdout. */
async function hook(
  fixture: Fixture,
  payload: Record<string, unknown> | string,
): Promise<{ output: HookOutput | undefined; stdout: string }> {
  const result = await runHook({
    adapter: createClaudeCodeAdapter(),
    tools: [createRizzstructionsTool({ configDir: fixture.configDir, env: fixture.env })],
    payload,
  })
  const stdout = result.stdout.trim()
  return { stdout, output: stdout ? (JSON.parse(stdout) as HookOutput) : undefined }
}

const SESSION = { session_id: "s1", cwd: "/work/sample-app" }

function prompt(text: string, promptId: string) {
  return { ...SESSION, hook_event_name: "UserPromptSubmit", prompt_id: promptId, prompt: text }
}

function edit(path: string, promptId: string) {
  return {
    ...SESSION,
    hook_event_name: "PostToolUse",
    prompt_id: promptId,
    tool_name: "Edit",
    tool_input: { file_path: path, old_string: "a", new_string: "b" },
    tool_response: {},
  }
}

test("the conditional instruction of a prompt speaks as additional context and never decides a permission", async () => {
  const fixture = writeFixture()
  const toolsFile = join(fixture.configDir, "cmoniq-tools.json")
  writeFileSync(toolsFile, JSON.stringify({ version: 1, tools: { squirrelevant: { enabled: true } } }), "utf8")
  const markedFixture: Fixture = { ...fixture, env: { ...fixture.env, CMONIQ_TOOLS_FILE: toolsFile } }
  try {
    const { output } = await hook(
      markedFixture,
      prompt("please edit the opencode rizzstructions plugin", "p1"),
    )
    assert.equal(output?.hookSpecificOutput?.hookEventName, "UserPromptSubmit")
    assert.match(
      output?.hookSpecificOutput?.additionalContext ?? "",
      /section rizzstructions\.instruction validate-after-edit/,
    )
    assert.match(output?.hookSpecificOutput?.additionalContext ?? "", /Harness reminder: run the validator\./)
    assert.equal(output?.hookSpecificOutput?.permissionDecision, undefined)
  } finally {
    fixture.cleanup()
  }
})

test("the conditional instruction of an edit speaks after the tool call, in the spelling of Claude Code", async () => {
  const fixture = writeFixture()
  try {
    await hook(fixture, prompt("fix the intro page", "p1"))
    const { output } = await hook(fixture, edit("/work/sample-app/05_documentation/docs/intro.md", "p1"))
    assert.equal(output?.hookSpecificOutput?.hookEventName, "PostToolUse")
    assert.match(output?.hookSpecificOutput?.additionalContext ?? "", /run the fast link check/)

    const unrelated = await hook(fixture, edit("/work/sample-app/src/main.ts", "p1"))
    assert.equal(unrelated.stdout, "")
  } finally {
    fixture.cleanup()
  }
})

test("a conditional instruction speaks once per turn, and again in the next turn", async () => {
  const fixture = writeFixture()
  try {
    const docs = "/work/sample-app/05_documentation/docs/intro.md"
    await hook(fixture, prompt("fix the docs", "p1"))
    assert.ok((await hook(fixture, edit(docs, "p1"))).output)
    // The transcript still holds the conditional instruction: a second edit in the same turn says nothing.
    assert.equal((await hook(fixture, edit(docs, "p1"))).stdout, "")

    await hook(fixture, prompt("and the next page", "p2"))
    assert.ok((await hook(fixture, edit(docs, "p2"))).output)
  } finally {
    fixture.cleanup()
  }
})

test("a compaction speaks the conditional instructions of the turn again; a clear forgets the turn", async () => {
  const fixture = writeFixture()
  try {
    const text = "please edit the opencode rizzstructions plugin"
    assert.ok((await hook(fixture, prompt(text, "p1"))).output)

    const compacted = await hook(fixture, { ...SESSION, hook_event_name: "SessionStart", source: "compact" })
    assert.equal(compacted.output?.hookSpecificOutput?.hookEventName, "SessionStart")
    assert.match(compacted.output?.hookSpecificOutput?.additionalContext ?? "", /run the validator/)

    await hook(fixture, { ...SESSION, hook_event_name: "SessionStart", source: "clear" })
    const afterClear = await hook(fixture, { ...SESSION, hook_event_name: "SessionStart", source: "compact" })
    // The clear forgot the turn, so the compaction speaks no instruction of it. The tool may still
    // report that the service did not answer: the report is not an instruction of the turn.
    assert.doesNotMatch(afterClear.stdout, /run the validator/)
  } finally {
    fixture.cleanup()
  }
})

test("a compaction tells the summarizer what to keep, even when the service did not answer", async () => {
  const fixture = writeFixture()
  try {
    const result = await runHook({
      adapter: createClaudeCodeAdapter(),
      tools: [createRizzstructionsTool({ configDir: fixture.configDir, env: fixture.env })],
      payload: { ...SESSION, hook_event_name: "PreCompact" },
    })
    // The PreCompact hook of Claude Code carries the instruction of the compaction as its text.
    assert.match(result.stdout, /about to be compacted/)
    assert.match(result.stdout, /the active scopes: .*the active requests: /s)
    assert.doesNotMatch(result.stdout, /landmark|anchor|Informative note to all agents|squirrelevant recall <id>/)
  } finally {
    fixture.cleanup()
  }
})

test("a hook of Claude Code never fails a session", async () => {
  const fixture = writeFixture()
  try {
    assert.equal((await hook(fixture, "{not json at all")).stdout, "")
    assert.equal((await hook(fixture, { ...SESSION, hook_event_name: "Stop" })).stdout, "")
    assert.equal((await hook(fixture, { ...SESSION, hook_event_name: "SessionStart", source: "startup" })).stdout, "")
  } finally {
    fixture.cleanup()
  }
})

test(
  "the hook script of the plugin speaks the conditional instruction into the session",
  { skip: !existsSync(PLUGIN_HOOK) ? "monorepo sibling ide-adapter plugin script not present" : false },
  () => {
  const fixture = writeFixture()
  const toolsFile = join(fixture.configDir, "cmoniq-tools.json")
  writeFileSync(
    toolsFile,
    JSON.stringify({
      version: 1,
      tools: {
        rizzstructions: {
          package: "@cmoniq/cmoniq-rizzstructions",
          ideHooks: [
            {
              id: "rizzstructions",
              entry: fileURLToPath(new URL("../src/index.js", import.meta.url)),
              create: "createRizzstructionsTool",
            },
          ],
        },
      },
    }),
  )
  try {
    const run = (payload: Record<string, unknown> | string) =>
      spawnSync(process.execPath, [PLUGIN_HOOK], {
        encoding: "utf8",
        input: typeof payload === "string" ? payload : JSON.stringify(payload),
        env: { ...fixture.env, CMONIQ_TOOLS_FILE: toolsFile },
      })
    const spoken = run(prompt("please edit the opencode rizzstructions plugin", "p1"))
    assert.equal(spoken.status, 0)
    assert.match(spoken.stdout, /run the validator/)

    const broken = run("{not json")
    assert.equal(broken.status, 0)
    assert.equal(broken.stdout.trim(), "")
  } finally {
    fixture.cleanup()
  }
})

test("the rules are found where a user of any agent keeps them", () => {
  const root = mkdtempSync(join(tmpdir(), "rizz-config-dir-"))
  try {
    assert.equal(defaultConfigDir({ RIZZSTRUCTIONS_CONFIG_DIR: "/explicit" }), "/explicit")
    // Without an own targets.json, the rules of an OpenCode setup are used.
    assert.equal(defaultConfigDir({ XDG_CONFIG_HOME: root }), join(root, "opencode"))
    mkdirSync(join(root, "rizzstructions"))
    writeFileSync(join(root, "rizzstructions", "targets.json"), "{}")
    assert.equal(defaultConfigDir({ XDG_CONFIG_HOME: root }), join(root, "rizzstructions"))

    assert.equal(hostStateDir("claude-code", { RIZZSTRUCTIONS_STATE_DIR: "/s" }), join("/s", "claude-code"))
    assert.equal(
      hostStateDir("claude-code", { XDG_STATE_HOME: "/x" }),
      join("/x", "rizzstructions", "claude-code"),
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("rizzstructions runs after state-publishing tools on prompt events and sees fresh contribution state", async () => {
  const fixture = writeFixture()
  const toolsFile = join(fixture.configDir, "cmoniq-tools.json")
  writeFileSync(
    toolsFile,
    JSON.stringify({ version: 1, tools: { rattorney: { enabled: true } } }),
  )
  const baseEnv = { ...fixture.env, XDG_CONFIG_HOME: join(fixture.configDir, "xdg-config"), CMONIQ_TOOLS_FILE: toolsFile }
  const compiled = installFixtureContributionDeck(baseEnv, {
    tool: "beacon",
    files: { "files/reading.md": "Four-ears request reading for {{session}}." },
    contributions: [
      {
        id: "reading-cue",
        label: "four-ears request reading",
        wireId: "request-reading",
        on: ["prompt"],
        priority: "high",
        cadence: "per-turn",
        factKeys: ["session"],
        forms: { fullFile: "files/reading.md", brief: "Read {{session}}.", nudge: "Read." },
      },
    ],
  })
  const entry = compiled.get("beacon/reading-cue")!
  const service = await startRizzstructionsService({
    configDir: fixture.configDir,
    port: 0,
    announce: false,
    env: baseEnv,
  })
  const env = { ...baseEnv, RIZZSTRUCTIONS_SERVICE_URL: service.url }
  try {
    const rizzTool = createRizzstructionsTool({ configDir: fixture.configDir, env })
    const handbooksTool = createProjectHandbooksTool({ configDir: fixture.configDir, env })
    assert.ok(
      (rizzTool.order ?? 0) > (handbooksTool.order ?? 0),
      "rizzstructions declares a higher dispatch order than default state producers",
    )

    const orderSeen: string[] = []
    const contractProducer: Tool = {
      id: "mock-rattorney-contract",
      async handle(event) {
        if (event.kind !== "prompt") return []
        orderSeen.push("producer")
        await fetch(`${service.url}/state`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            program: event.ide,
            session: event.sessionId,
            contribute: {
              owner: "beacon",
              id: "reading-cue",
              revision: 1,
              contract: 1,
              content: { ref: entry.ref, digest: entry.digest },
              facts: { session: event.sessionId },
              observedAt: new Date().toISOString(),
            },
          }),
        })
        return []
      },
    }

    // Intentionally pass rizzstructions BEFORE the state producer to match cmoniq-tools.json order.
    const result = await runHook({
      adapter: createClaudeCodeAdapter(),
      tools: [
        {
          ...rizzTool,
          handle: async (event) => {
            if (event.kind === "prompt") orderSeen.push("rizzstructions")
            return rizzTool.handle(event)
          },
        },
        contractProducer,
      ],
      payload: prompt("Please fix the timeout bug.", "p-order-1"),
    })

    assert.deepEqual(orderSeen, ["producer", "rizzstructions"])
    assert.match(result.stdout, /Four-ears request reading/)
  } finally {
    await service.close()
    fixture.cleanup()
  }
})

test("gates context-section marks on squirrelevant being enabled and logs the tokens of the message", async () => {
  const fixture = writeFixture()
  const toolsFile = join(fixture.configDir, "cmoniq-tools.json")
  const logNoSq = join(fixture.configDir, "logs-no-sq")
  const logWithSq = join(fixture.configDir, "logs-with-sq")
  try {
    // 1. Without squirrelevant registered -> no landmark prose emitted, ask log records the tokens of the message
    writeFileSync(toolsFile, JSON.stringify({ version: 1, tools: { rattorney: { enabled: true } } }), "utf8")
    const envNoSq = { ...fixture.env, CMONIQ_TOOLS_FILE: toolsFile }
    const noSqRes = await runHook({
      adapter: createClaudeCodeAdapter(),
      tools: [createRizzstructionsTool({ configDir: fixture.configDir, env: envNoSq, logDir: logNoSq })],
      payload: { ...prompt("please edit the opencode rizzstructions plugin", "p-nosq"), session_id: "s-nosq" },
    })
    const noSqCtx = (JSON.parse(noSqRes.stdout.trim()) as HookOutput).hookSpecificOutput?.additionalContext ?? ""
    assert.match(noSqCtx, /Harness reminder: run the validator\./)
    assert.doesNotMatch(noSqCtx, /Informative note to all agents:/)

    // 2. With squirrelevant enabled -> landmark prose preserved
    writeFileSync(
      toolsFile,
      JSON.stringify({ version: 1, tools: { rattorney: { enabled: true }, squirrelevant: { enabled: true } } }),
      "utf8",
    )
    const envWithSq = { ...fixture.env, CMONIQ_TOOLS_FILE: toolsFile }
    const withSqRes = await runHook({
      adapter: createClaudeCodeAdapter(),
      tools: [createRizzstructionsTool({ configDir: fixture.configDir, env: envWithSq, logDir: logWithSq })],
      payload: { ...prompt("please edit the opencode rizzstructions plugin", "p-withsq"), session_id: "s-withsq" },
    })
    const withSqCtx = (JSON.parse(withSqRes.stdout.trim()) as HookOutput).hookSpecificOutput?.additionalContext ?? ""
    assert.match(withSqCtx, /section rizzstructions\.instruction validate-after-edit/)
    assert.ok(noSqCtx.length < withSqCtx.length, "stripped output must be smaller than marked output")

    // 3. Both ask logs record `tokens=<n>` of the message and stripped tokens < marked tokens
    const readAskTokens = (dir: string): number => {
      const text = readdirSync(dir)
        .filter((f) => f.endsWith(".log"))
        .map((f) => readFileSync(join(dir, f), "utf8"))
        .join("\n")
      const match = /event=rizzstructions\.ask\.\w+[^\n]*\btokens=(\d+)/.exec(text)
      assert.ok(match, `expected tokens=<n> in rizzstructions.ask log:\n${text}`)
      return Number(match[1])
    }
    const noSqTok = readAskTokens(logNoSq)
    const withSqTok = readAskTokens(logWithSq)
    assert.ok(noSqTok > 0 && noSqTok < withSqTok, `expected ${noSqTok} < ${withSqTok}`)
  } finally {
    fixture.cleanup()
  }
})

test("logs the tokens of the message to session archive inside cli-daemon context when logDir is omitted, and stays silent when logDir is null", async () => {
  closeLogger()
  assert.equal(optionalLogger(), undefined, "precondition: no module-level rizzstructions logger (matches cli-daemon process)")
  const fixture = writeFixture()
  const rizzLogDir = join(fixture.configDir, "daemon-rizz-logs")
  const env = { ...fixture.env, CMON_LOG_DIR: rizzLogDir }
  try {
    // 1. Omitted logDir inside ide-adapter runHook (cmon_session active, no rizzstructions setLogger) -> writes session log
    const res = await runHook({
      adapter: createClaudeCodeAdapter(),
      tools: [createRizzstructionsTool({ configDir: fixture.configDir, env })],
      payload: prompt("please edit the opencode rizzstructions plugin", "p-daemon-log"),
    })
    assert.match(res.stdout, /Harness reminder: run the validator\./)
    assert.equal(existsSync(rizzLogDir), true, "expected session archive directory when logDir is omitted in session host")
    const sessionLogs = readdirSync(rizzLogDir).filter((f) => /^session_.*\.log$/.test(f))
    assert.equal(sessionLogs.length, 1, `expected one session_*.log file, got ${JSON.stringify(sessionLogs)}`)
    const content = readFileSync(join(rizzLogDir, sessionLogs[0]!), "utf8")
    assert.match(content, /event=rizzstructions\.ask\.(answered|fallback)[^\n]*\btokens=(\d+)/)
    assert.doesNotMatch(content, /event=rizzstructions\.run\.finished/, "session archive must not emit per-hook run.finished noise")

    // 2. Explicit logDir: null opts out completely even inside runHook
    const silentLogDir = join(fixture.configDir, "daemon-rizz-logs-silent")
    const silentEnv = { ...fixture.env, CMON_LOG_DIR: silentLogDir }
    await runHook({
      adapter: createClaudeCodeAdapter(),
      tools: [createRizzstructionsTool({ configDir: fixture.configDir, env: silentEnv, logDir: null })],
      payload: prompt("please edit the opencode rizzstructions plugin", "p-daemon-silent"),
    })
    assert.equal(
      existsSync(silentLogDir),
      false,
      "explicit logDir: null must not create any rizzstructions log files",
    )
  } finally {
    fixture.cleanup()
  }
})
