import { existsSync } from "node:fs"
import { cmoniqToolsPath } from "@cmoniq/cmoniq-config"
import {
  FOCUS_WORK_ARGUMENT_SCHEMA,
  FOCUS_WORK_DESCRIPTION,
  FOCUS_WORK_TOOL_NAME,
  agentSessionOf,
  focusWorkDescription,
  focusWorkOwner,
  formatUnknownSessionInstruction,
} from "@cmoniq/cmoniq-ide-adapter"
import { createInterface } from "node:readline"
import type { Readable, Writable } from "node:stream"
import { VERSION } from "../cli-help.js"
import { setFocusOfSession } from "../tools/focus-command.js"

/**
 * The MCP server of rizzstructions.
 *
 * The server offers the tool that names the work of a session: a host that does not carry
 * rattorney serves the focus itself. The implementation behind the tool is the one of the CLI,
 * so a focus that is set through the server is the same focus the CLI would set.
 */

/** The version of the MCP protocol the server speaks. */
const PROTOCOL_VERSION = "2024-11-05"

/** The tools the rizzstructions MCP server offers. */
export const RIZZSTUCTIONS_MCP_TOOLS = [
  {
    name: FOCUS_WORK_TOOL_NAME,
    description: FOCUS_WORK_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        session: { type: "string", description: "The session the focus belongs to." },
        ...FOCUS_WORK_ARGUMENT_SCHEMA.properties,
      },
      required: [...FOCUS_WORK_ARGUMENT_SCHEMA.required],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
] as const

/** A request of the MCP protocol. */
export interface McpRequest {
  readonly jsonrpc?: string
  readonly id?: string | number | null
  readonly method: string
  readonly params?: Record<string, unknown>
}

/** A response of the MCP protocol. */
export interface McpResponse {
  readonly jsonrpc: "2.0"
  readonly id: string | number | null
  readonly result?: unknown
  readonly error?: { readonly code: number; readonly message: string }
}

/** The session of the call: the call names it, or the environment names it. */
function sessionOfCall(args: Record<string, unknown>, env: NodeJS.ProcessEnv): string | undefined {
  const named = args.session
  if (typeof named === "string" && named.trim()) return named.trim()
  const fromAdapter = agentSessionOf(env)
  if (fromAdapter) return fromAdapter
  const fromEnv = env.RIZZSTUCTIONS_SESSION_ID?.trim()
  return fromEnv || undefined
}

/**
 * Whether rizzstructions should advertise `focus_work` on MCP `tools/list` (SRQ-AIA-014).
 *
 * When a `cmoniq-tools.json` registry exists, `focus_work` is advertised here ONLY when
 * `focusWorkOwner(env) === "rizzstructions"` (rattorney absent or disabled, rizzstructions enabled).
 * When no registry file exists at all, standalone rizzstructions still advertises `focus_work`.
 */
export function rizzstructionsOffersFocusWork(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!existsSync(cmoniqToolsPath(env))) return true
  return focusWorkOwner(env) === "rizzstructions"
}

/** The strings of an argument. */
function stringList(args: Record<string, unknown>, name: string): string[] {
  const raw = args[name]
  if (!Array.isArray(raw)) return []
  return raw.filter((entry): entry is string => typeof entry === "string")
}

/** The answer of a tool call. */
function textResult(text: string): McpResponse["result"] {
  return { content: [{ type: "text", text }] }
}

/**
 * Answer a request of the MCP protocol.
 *
 * `undefined` for a notification: a notification has no id and gets no answer.
 */
export function handleRizzstructionsMcpRequest(
  request: McpRequest,
  env: NodeJS.ProcessEnv = process.env,
): McpResponse | undefined {
  const id = request.id ?? null
  if (request.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "rizzstructions", version: VERSION },
      },
    }
  }
  if (request.method === "tools/list") {
    const tools = rizzstructionsOffersFocusWork(env)
      ? RIZZSTUCTIONS_MCP_TOOLS.map((tool) => ({
          ...tool,
          description: focusWorkDescription(env),
        }))
      : []
    return { jsonrpc: "2.0", id, result: { tools } }
  }
  if (request.method === "tools/call") {
    const params = request.params ?? {}
    const name = params.name
    const args = (params.arguments ?? {}) as Record<string, unknown>
    if (name !== FOCUS_WORK_TOOL_NAME) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Unknown tool "${String(name)}".` },
      }
    }
    const session = sessionOfCall(args, env)
    if (!session) {
      return {
        jsonrpc: "2.0",
        id,
        result: textResult(formatUnknownSessionInstruction("pass session: \"<session-id>\"")),
      }
    }
    const answer = setFocusOfSession(
      {
        session,
        ...(typeof args.profile === "string" ? { profile: args.profile } : {}),
        ...(Array.isArray(args.abilities) ? { abilities: stringList(args, "abilities") } : {}),
        ...(typeof args.none === "boolean" ? { none: args.none } : {}),
        requests: stringList(args, "requests"),
      },
      env,
    )
    return { jsonrpc: "2.0", id, result: textResult(answer.text) }
  }
  if (request.id === undefined) return undefined
  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Unknown method "${request.method}".` },
  }
}

/**
 * Run the MCP server over newline-delimited JSON-RPC 2.0 stdio.
 *
 * The server answers what the host asks and says nothing else: the output of the process is
 * the protocol, and a line that is not JSON-RPC is refused with an answer, not with a crash.
 */
export async function runRizzstructionsMcpServer(
  input: Readable,
  output: Writable,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const lines = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY })
  for await (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    let request: McpRequest
    try {
      request = JSON.parse(trimmed) as McpRequest
    } catch {
      output.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "The frame is not JSON." } })}\n`)
      continue
    }
    const response = handleRizzstructionsMcpRequest(request, env)
    if (!response) continue
    output.write(`${JSON.stringify(response)}\n`)
  }
}
