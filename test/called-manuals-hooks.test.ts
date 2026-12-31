import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createClaudeCodeAdapter, isolatedIdeEnv, runHook } from "@cmoniq/cmoniq-ide-adapter"
import {
  createProjectHandbooksTool,
  createRizzstructionsTool,
  publishServiceState,
  startRizzstructionsService,
  type RizzstructionsService,
  type TargetRegistry,
} from "../src/index.js"
import { factsOfCall } from "../src/tools/call-facts.js"
import { readStatus } from "../src/tools/harness-status.js"

/**
 * The usage manuals that tool calls select, as a session of Claude Code gets and shows them
 * (SRQ-RIZ-003): the hooks tell the service what a call opens, and the badge, the line on the
 * loaded scopes and the MCP servers follow what the service selected.
 */

const REGISTRY: TargetRegistry = {
  targets: {
    billing: {
      description: "The billing service that others use.",
      scopes: {
        use: {
          rules: "targets/billing/USE.md",
          rulesBrief: "Billing brief.",
          rulesNudge: "Billing nudge.",
          match: { keywords: ["billing"], hosts: ["billing.example"] },
          mcpServers: [{ name: "billing-server", command: ["billing-mcp"] }],
        },
      },
    },
  },
}

const MANUAL = /How to use billing\./

/** A session of Claude Code on a machine of its own. */
class ClaudeSession {
  /** The MCP servers that the session registered. */
  readonly servers: string[] = []

  private constructor(
    private readonly root: string,
    private readonly service: RizzstructionsService,
    private readonly env: NodeJS.ProcessEnv,
  ) {}

  /** @param focused Whether the session has a focus from its start. */
  static async start(focused: boolean): Promise<ClaudeSession> {
    const root = mkdtempSync(join(tmpdir(), "rizz-called-"))
    mkdirSync(join(root, "targets", "billing"), { recursive: true })
    writeFileSync(join(root, "targets", "billing", "USE.md"), "How to use billing.")
    writeFileSync(join(root, "targets.json"), JSON.stringify(REGISTRY))
    const machine = {
      ...process.env,
      ...isolatedIdeEnv(root),
      CMONIQ_TOOLS_FILE: join(root, "cmoniq-tools.json"),
      RIZZSTRUCTIONS_STATE_DIR: join(root, "state"),
      RIZZSTRUCTIONS_CONFIG_DIR: root,
      RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
    }
    const service = await startRizzstructionsService({ configDir: root, port: 0, announce: false, env: machine })
    const env = { ...machine, RIZZSTRUCTIONS_SERVICE_URL: service.url }
    const session = new ClaudeSession(root, service, env)
    if (focused) await session.declareFocus()
    return session
  }

  /** The focus of the session, as rattorney publishes it; it names no usage manual. */
  async declareFocus(): Promise<void> {
    const value = { focus: { abilities: ["domain:testing"] } }
    await publishServiceState({ program: "claude-code", session: "s1", namespace: "contract", value }, { env: this.env })
  }

  /** What one hook brings into the session; every hook of Claude Code is a process of its own. */
  async hook(event: string, fields: Record<string, unknown>): Promise<string> {
    const { root, env } = this
    const { stdout } = await runHook({
      adapter: createClaudeCodeAdapter(),
      tools: [
        createProjectHandbooksTool({
          configDir: root,
          env,
          registerMcpServers: async (servers) => {
            this.servers.push(...servers.map(({ name }) => name))
          },
        }),
        createRizzstructionsTool({ configDir: root, env }),
      ],
      payload: { session_id: "s1", cwd: root, hook_event_name: event, ...fields },
    })
    if (!stdout.trim()) return ""
    const output = JSON.parse(stdout) as { hookSpecificOutput?: { additionalContext?: string } }
    return output.hookSpecificOutput?.additionalContext ?? ""
  }

  prompt(id: string, text: string): Promise<string> {
    return this.hook("UserPromptSubmit", { prompt_id: id, prompt: text })
  }

  /** What a call brings into the session before and after it runs. */
  async call(tool: string, input: Record<string, unknown>): Promise<string> {
    const call = { tool_name: tool, tool_input: input }
    return [await this.hook("PreToolUse", call), await this.hook("PostToolUse", { ...call, tool_response: {} })].join("\n")
  }

  shownManuals(): unknown {
    return readStatus("s1", this.env).target?.useTargets
  }

  async close(): Promise<void> {
    await this.service.close()
    rmSync(this.root, { recursive: true, force: true })
  }
}

async function withSession(run: (session: ClaudeSession) => Promise<void>, focused = true): Promise<void> {
  const session = await ClaudeSession.start(focused)
  try {
    await run(session)
  } finally {
    await session.close()
  }
}

test("a call that opens a host of the project brings the manual in, and the session shows it", () =>
  withSession(async (session) => {
    const words = await session.prompt("p1", "Ask billing at https://billing.example for the total.")
    assert.doesNotMatch(words, MANUAL)
    assert.doesNotMatch(words, /Usage manuals/)
    assert.match(await session.call("WebFetch", { url: "https://billing.example/docs", prompt: "Read the page." }), MANUAL)
    assert.match(await session.prompt("p2", "Go on."), /Usage manuals: billing\./)
    assert.deepEqual(session.shownManuals(), [{ id: "billing" }])
    assert.deepEqual(session.servers, ["billing-server"])
  }))

test("a manual that only a word brought in leaves the session with the first focus", () =>
  withSession(async (session) => {
    assert.match(await session.prompt("p1", "Ask billing for the total."), /Usage manuals: billing\./)
    assert.deepEqual(session.shownManuals(), [{ id: "billing" }])
    await session.declareFocus()
    assert.doesNotMatch(await session.prompt("p2", "Ask billing for the total."), /Usage manuals: billing/)
    assert.deepEqual(session.shownManuals(), [])
  }, false))

for (const [name, tool, input] of [
  ["a list of addresses", "mcp__browser__open", { urls: ["https://other.example", "https://billing.example/a"] }],
  ["an address in an inner argument", "mcp__http__send", { request: { url: "https://billing.example/a" } }],
  ["a long address", "WebFetch", { url: `https://billing.example/a?page=${"x".repeat(5_000)}` }],
] as const) {
  test(`${name} selects the manual`, () =>
    withSession(async (session) => assert.match(await session.call(tool, input), MANUAL)))
}

test("a text, a search, a file and a content name a host without opening it", () =>
  withSession(async (session) => {
    for (const [tool, input] of [
      ["WebFetch", { url: "https://other.example", prompt: "Compare it with https://billing.example/docs" }],
      ["Grep", { pattern: "billing.example", path: "docs" }],
      ["mcp__search__find", { query: "billing.example" }],
      ["Read", { file_path: "billing.example/readme.md" }],
      ["Write", { file_path: "notes.md", content: "billing.example" }],
      ["Bash", { command: "ls", description: "billing.example" }],
    ] as const) {
      assert.doesNotMatch(await session.call(tool, input), MANUAL, tool)
    }
  }))

test("a call with many long arguments sends the service a short list of addresses", () => {
  const links = Array.from({ length: 200 }, (_, index) => `https://billing.example/${index}/${"x".repeat(5_000)}`)
  const { addresses = [] } = factsOfCall({ tool: "mcp__browser__open", input: { links, note: "" } })
  assert.equal(addresses.length, 20)
  assert.ok(addresses.every((address) => address.length === 300 && address.startsWith("https://billing.example/")))
})

test("SRQ-RIZ-003: Claude Code emits the handbook status line only when it says something new across hook processes", async () => {
  const root = mkdtempSync(join(tmpdir(), "rizz-claude-status-"))
  mkdirSync(join(root, "targets", "board"), { recursive: true })
  mkdirSync(join(root, "targets", "billing"), { recursive: true })
  writeFileSync(join(root, "targets", "board", "AGENTS.md"), "# Board rules")
  writeFileSync(join(root, "targets", "billing", "USE.md"), "How to use billing.")
  const registry: TargetRegistry = {
    targets: {
      board: {
        description: "The remote server host.",
        scopes: {
          develop: {
            rules: "targets/board/AGENTS.md",
            rulesBrief: "Board brief.",
            rulesNudge: "Board nudge.",
            match: { hosts: ["192.0.2.10"] },
          },
        },
      },
      billing: REGISTRY.targets!.billing,
    },
  }
  writeFileSync(join(root, "targets.json"), JSON.stringify(registry))
  const machine = {
    ...process.env,
    ...isolatedIdeEnv(root),
    CMONIQ_TOOLS_FILE: join(root, "cmoniq-tools.json"),
    RIZZSTRUCTIONS_STATE_DIR: join(root, "state"),
    RIZZSTRUCTIONS_CONFIG_DIR: root,
    RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
  }
  const service = await startRizzstructionsService({ configDir: root, port: 0, announce: false, env: machine })
  const env = { ...machine, RIZZSTRUCTIONS_SERVICE_URL: service.url }
  const runClaudeHook = async (event: string, fields: Record<string, unknown>): Promise<string> => {
    const { stdout } = await runHook({
      adapter: createClaudeCodeAdapter(),
      tools: [
        createProjectHandbooksTool({ configDir: root, env }),
        createRizzstructionsTool({ configDir: root, env }),
      ],
      payload: { session_id: "s-claude", cwd: root, hook_event_name: event, ...fields },
    })
    if (!stdout.trim()) return ""
    const output = JSON.parse(stdout) as { hookSpecificOutput?: { additionalContext?: string } }
    return output.hookSpecificOutput?.additionalContext ?? ""
  }

  try {
    // Prompt 1: selects board and announces it once.
    const first = await runClaudeHook("UserPromptSubmit", { prompt_id: "p1", prompt: "check 192.0.2.10" })
    assert.match(first, /Project handbook loaded: board\./)

    // Prompt 2 in a fresh hook process: same status line must not repeat.
    const second = await runClaudeHook("UserPromptSubmit", { prompt_id: "p2", prompt: "continue the work" })
    assert.doesNotMatch(second, /Project handbook loaded:/)

    // Prompt 3 in another fresh hook process: still silent when nothing changed.
    const third = await runClaudeHook("UserPromptSubmit", { prompt_id: "p3", prompt: "anything else?" })
    assert.doesNotMatch(third, /Project handbook loaded:/)

    // Prompt 4 adds the billing usage manual: status line says something new, so it speaks once.
    const fourth = await runClaudeHook("UserPromptSubmit", { prompt_id: "p4", prompt: "check billing too" })
    assert.match(fourth, /Project handbook loaded: board\. Usage manuals: billing\./)

    // Prompt 5 with the same handbook and usage manual: silent again.
    const fifth = await runClaudeHook("UserPromptSubmit", { prompt_id: "p5", prompt: "check billing again" })
    assert.doesNotMatch(fifth, /Project handbook loaded:/)
  } finally {
    await service.close()
    rmSync(root, { recursive: true, force: true })
  }
})
