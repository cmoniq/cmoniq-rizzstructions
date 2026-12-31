import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { createAntigravityAdapter, runHook } from "@cmoniq/cmoniq-ide-adapter"
import { createRizzstructionsTool } from "../src/index.js"
import { writeFixture } from "./fixtures/cli-instruction.js"

/**
 * rizzstructions as a tool of the agentic IDE adapter interface in Antigravity.
 *
 * The plugin of Antigravity hands the hook payloads to the interface adapter and
 * `createRizzstructionsTool`; the conditional instructions of the moment go into
 * `injectSteps`, and reports of what is missing travel with them (SRQ-RIZ-037).
 */

interface AntigravityOutput {
  injectSteps?: Array<{ systemMessage: { systemMessage: string } }>
  decision?: string
  reason?: string
}

/** Run one Antigravity hook payload through the adapter interface and rizzstructions tool. */
async function runAntigravityHook(
  fixture: ReturnType<typeof writeFixture>,
  payload: Record<string, unknown> | string,
): Promise<{ stdout: string; output: AntigravityOutput | undefined }> {
  const result = await runHook({
    adapter: createAntigravityAdapter(),
    tools: [
      createRizzstructionsTool({
        configDir: fixture.configDir,
        env: {
          ...process.env,
          RIZZSTRUCTIONS_STATE_DIR: fixture.stateDir,
          RIZZSTRUCTIONS_CONFIG_DIR: fixture.configDir,
          // Point at a closed port so the fallback + missing report path is deterministic.
          RIZZSTRUCTIONS_SERVICE_URL: "http://127.0.0.1:9",
          RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
        },
      }),
    ],
    payload,
  })
  const stdout = result.stdout.trim()
  return { stdout, output: stdout ? (JSON.parse(stdout) as AntigravityOutput) : undefined }
}

test("the output of an Antigravity hook carries the conditional instruction into the conversation", async () => {
  const fixture = writeFixture()
  try {
    const { output } = await runAntigravityHook(fixture, {
      hookEventName: "PreInvocation",
      conversationId: "c1",
      invocationNum: 0,
      lastUserInput: "please edit the opencode rizzstructions plugin",
    })

    const text = (output?.injectSteps ?? []).map((step) => step.systemMessage.systemMessage).join("\n")
    // The instruction speaks, and the agent hears that the service of the machine could not
    // be reached — the tool fell back to the deterministic evaluation (SRQ-RIZ-037).
    assert.match(
      text,
      /Harness reminder: run the validator\.\n\n\*\*Follow-up action:\*\* Run the validator\./,
    )
    assert.match(text, /missing="service-unreachable"/)
    assert.doesNotMatch(
      text,
      /Informative note to all agents:/,
      "Antigravity should omit squirrelevant context landmark wrappers",
    )
  } finally {
    fixture.cleanup()
  }
})

test("the text of an Antigravity tool call reaches the agent before the next call of the model, also without the service", async () => {
  const fixture = writeFixture()
  try {
    const session = { conversationId: "c-tool-text" }
    const before = await runAntigravityHook(fixture, {
      ...session,
      hookEventName: "PreToolUse",
      toolCall: { name: "run_command", args: { CommandLine: "git status" } },
    })
    assert.equal(before.stdout, "")

    const after = await runAntigravityHook(fixture, {
      ...session,
      hookEventName: "PostToolUse",
      toolCall: { name: "edit_file", args: { Path: "05_documentation/docs/index.md" } },
      result: "ok",
    })
    assert.equal(after.stdout, "", "Antigravity takes no text at a tool call")

    const next = await runAntigravityHook(fixture, { ...session, hookEventName: "PreInvocation", invocationNum: 3 })
    const text = (next.output?.injectSteps ?? []).map((step) => step.systemMessage.systemMessage).join("\n")
    assert.match(text, /Run the Docusaurus build before pushing\./)

    const later = await runAntigravityHook(fixture, { ...session, hookEventName: "PreInvocation", invocationNum: 4 })
    assert.equal(later.stdout, "", "a text is spoken once")
  } finally {
    fixture.cleanup()
  }
})

test("a conditional instruction that spoke in this turn does not speak twice", async () => {
  const fixture = writeFixture()
  try {
    const first = await runAntigravityHook(fixture, {
      hookEventName: "PreInvocation",
      conversationId: "c1",
      invocationNum: 0,
      lastUserInput: "please edit the opencode rizzstructions plugin",
    })
    assert.equal(first.output?.injectSteps?.length, 1)

    const second = await runAntigravityHook(fixture, {
      hookEventName: "PreInvocation",
      conversationId: "c1",
      invocationNum: 0,
      lastUserInput: "please edit the opencode rizzstructions plugin",
    })
    assert.equal(second.stdout, "")

    // A new prompt opens a new turn: the conditional instruction may speak again.
    const third = await runAntigravityHook(fixture, {
      hookEventName: "PreInvocation",
      conversationId: "c1",
      invocationNum: 0,
      lastUserInput: "another turn about the opencode rizzstructions plugin",
    })
    assert.equal(third.output?.injectSteps?.length, 1)
  } finally {
    fixture.cleanup()
  }
})

/** The hook script of the Antigravity plugin of the interface. */
const PLUGIN_SCRIPT = fileURLToPath(
  new URL(
    "../../../ide-adapter/programs/antigravity/scripts/agentic-ide-hook.mjs",
    import.meta.url,
  ),
)

test("the hook script of the plugin speaks the conditional instruction into the conversation", (t) => {
  if (!existsSync(PLUGIN_SCRIPT)) {
    t.skip("the plugin of the repository is not in place")
    return
  }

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
    const spoken = spawnSync(process.execPath, [PLUGIN_SCRIPT], {
      encoding: "utf8",
      input: JSON.stringify({
        hookEventName: "PreInvocation",
        conversationId: "c1",
        lastUserInput: "please edit the opencode rizzstructions plugin",
        invocationNum: 0,
      }),
      env: {
        ...process.env,
        CMONIQ_TOOLS_FILE: toolsFile,
        RATTORNEY_STORE: "memory",
        RIZZSTRUCTIONS_STATE_DIR: fixture.stateDir,
        RIZZSTRUCTIONS_CONFIG_DIR: fixture.configDir,
        RIZZSTRUCTIONS_SERVICE_URL: "http://127.0.0.1:9",
        RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
      },
    })

    assert.equal(spoken.status, 0)
    const parsed = JSON.parse(spoken.stdout) as AntigravityOutput
    const text = (parsed.injectSteps ?? []).map((step) => step.systemMessage.systemMessage).join("\n")
    assert.match(
      text,
      /Harness reminder: run the validator\.\n\n\*\*Follow-up action:\*\* Run the validator\./,
    )
    assert.match(text, /missing="service-unreachable"/)
    assert.doesNotMatch(
      text,
      /Informative note to all agents:/,
      "Antigravity should omit squirrelevant context landmark wrappers",
    )
  } finally {
    fixture.cleanup()
  }
})

test("the hook script of the plugin fails soft on a payload that is not JSON", (t) => {
  if (!existsSync(PLUGIN_SCRIPT)) {
    t.skip("the plugin of the repository is not in place")
    return
  }

  const fixture = writeFixture()
  try {
    const result = spawnSync(process.execPath, [PLUGIN_SCRIPT], {
      encoding: "utf8",
      input: "{not json at all",
      env: {
        ...process.env,
        RATTORNEY_STORE: "memory",
        RIZZSTRUCTIONS_STATE_DIR: fixture.stateDir,
        RIZZSTRUCTIONS_CONFIG_DIR: fixture.configDir,
        RIZZSTRUCTIONS_SERVICE_URL: "http://127.0.0.1:9",
        RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
      },
    })

    assert.equal(result.status, 0)
    assert.equal(result.stdout.trim(), "")
  } finally {
    fixture.cleanup()
  }
})
