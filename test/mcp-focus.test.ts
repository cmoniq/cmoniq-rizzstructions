import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Readable } from "node:stream"
import { readFocus, writeAbilityCatalog } from "@cmoniq/cmoniq-ide-adapter"
import {
  handleRizzstructionsMcpRequest,
  runRizzstructionsMcpServer,
} from "../src/mcp/focus-mcp-server.js"

/** The state of a test: a folder of the test, never the state of the machine. */
function testEnv(): NodeJS.ProcessEnv {
  const dir = mkdtempSync(join(tmpdir(), "focus-mcp-"))
  return {
    CMONIQ_WORK_FOCUS_STATE_DIR: join(dir, "work-focus"),
    // The registry of the tools of the machine: a folder of the test, so that the tools that
    // are registered on the machine do not decide what the server does.
    CMONIQ_TOOLS_FILE: join(dir, "cmoniq-tools.json"),
  } as NodeJS.ProcessEnv
}

/** The text of the first content block of a tool result. */
function toolText(response: { result?: unknown }): string {
  const result = response.result as { content?: Array<{ type: string; text?: string }> }
  const first = result.content?.[0]
  assert.ok(first, "the tool answered with content")
  return first.text ?? ""
}

test("the server offers the tool that names the work of the session (WF-RIZ-05)", () => {
  const env = testEnv()
  const list = handleRizzstructionsMcpRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" }, env)
  assert.ok(list)
  const tools = (list.result as { tools: Array<{ name: string }> }).tools
  assert.deepEqual(tools.map((tool) => tool.name), ["focus_work"])
})

test("the tool sets the focus of the session", () => {
  const env = testEnv()
  writeAbilityCatalog(["domain:general-development"], env)
  const answer = handleRizzstructionsMcpRequest(
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "focus_work",
        arguments: { session: "ses-mcp", abilities: ["domain:general-development"] },
      },
    },
    env,
  )
  assert.ok(answer)
  assert.match(toolText(answer), /domain:general-development/)
  assert.deepEqual(readFocus("ses-mcp", env)?.abilities, ["domain:general-development"])
})

test("the tool refuses a name that the catalog does not hold", () => {
  const env = testEnv()
  writeAbilityCatalog(["domain:general-development"], env)
  const answer = handleRizzstructionsMcpRequest(
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "focus_work", arguments: { session: "ses-mcp", abilities: ["domain:made-up"] } },
    },
    env,
  )
  assert.ok(answer)
  assert.match(toolText(answer), /do not exist/)
  assert.equal(readFocus("ses-mcp", env), undefined)
})

test("the tool takes the session from the environment when the call names none", () => {
  const env = { ...testEnv(), OPENCODE_SESSION_ID: "ses-env" }
  writeAbilityCatalog(["domain:general-development"], env)
  const answer = handleRizzstructionsMcpRequest(
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "focus_work", arguments: { abilities: ["domain:general-development"] } },
    },
    env,
  )
  assert.ok(answer)
  assert.deepEqual(readFocus("ses-env", env)?.abilities, ["domain:general-development"])
})

test("the server refuses an unknown tool", () => {
  const env = testEnv()
  const answer = handleRizzstructionsMcpRequest(
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "nope" } },
    env,
  )
  assert.ok(answer)
  assert.equal(answer.error?.code, -32601)
})

test("the stdio server answers a frame with a single JSON-RPC response", async () => {
  const env = testEnv()
  const input = Readable.from([`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })}\n`])
  const written: string[] = []
  const output = { write: (chunk: string) => { written.push(chunk); return true } } as unknown as NodeJS.WritableStream
  await runRizzstructionsMcpServer(input, output as never, env)
  assert.equal(written.length, 1)
  const answer = JSON.parse(written[0]) as { result: { tools: Array<{ name: string }> } }
  assert.deepEqual(answer.result.tools.map((tool) => tool.name), ["focus_work"])
})

test("SRQ-AIA-014: rizzstructions MCP offers focus_work only when rattorney is absent or disabled and rizzstructions is enabled", () => {
  const dir = mkdtempSync(join(tmpdir(), "focus-mcp-owner-"))
  try {
    const registryPath = join(dir, "cmoniq-tools.json")
    const env = {
      CMONIQ_WORK_FOCUS_STATE_DIR: join(dir, "work-focus"),
      CMONIQ_TOOLS_FILE: registryPath,
    } as NodeJS.ProcessEnv

    // 1. Both rattorney and rizzstructions enabled -> rattorney owns focus_work, rizzstructions hides it.
    writeFileSync(
      registryPath,
      JSON.stringify({
        version: 1,
        tools: {
          rattorney: { package: "@cmoniq/cmoniq-rattorney", enabled: true },
          rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions", enabled: true },
        },
      }),
    )
    let list = handleRizzstructionsMcpRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" }, env)
    assert.deepEqual((list?.result as { tools: Array<{ name: string }> }).tools, [])

    // 2. rattorney disabled + rizzstructions enabled -> rizzstructions offers focus_work.
    writeFileSync(
      registryPath,
      JSON.stringify({
        version: 1,
        tools: {
          rattorney: { package: "@cmoniq/cmoniq-rattorney", enabled: false },
          rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions", enabled: true },
        },
      }),
    )
    list = handleRizzstructionsMcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/list" }, env)
    assert.deepEqual(
      (list?.result as { tools: Array<{ name: string }> }).tools.map((tool) => tool.name),
      ["focus_work"],
    )

    // 3. rattorney absent + rizzstructions enabled -> rizzstructions offers focus_work.
    writeFileSync(
      registryPath,
      JSON.stringify({
        version: 1,
        tools: {
          rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
        },
      }),
    )
    list = handleRizzstructionsMcpRequest({ jsonrpc: "2.0", id: 3, method: "tools/list" }, env)
    assert.deepEqual(
      (list?.result as { tools: Array<{ name: string }> }).tools.map((tool) => tool.name),
      ["focus_work"],
    )

    // 4. Both disabled -> neither offers focus_work.
    writeFileSync(
      registryPath,
      JSON.stringify({
        version: 1,
        tools: {
          rattorney: { package: "@cmoniq/cmoniq-rattorney", enabled: false },
          rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions", enabled: false },
        },
      }),
    )
    list = handleRizzstructionsMcpRequest({ jsonrpc: "2.0", id: 4, method: "tools/list" }, env)
    assert.deepEqual((list?.result as { tools: Array<{ name: string }> }).tools, [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
