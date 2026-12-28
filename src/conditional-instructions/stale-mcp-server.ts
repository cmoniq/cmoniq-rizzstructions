import { readFileSync } from "node:fs"
import type { PromptPriority } from "../core/prompt.js"
import type { ConditionalInstruction } from "../core/types.js"

/** State namespace carrying stale MCP server entries scoped to the session's IDE process. */
export const MCP_SERVERS_STATE_NAMESPACE = "mcp-servers"

/** Environment variable stamped into `/proc/<pid>/environ` when an MCP server self-reloads via execve. */
const MCP_BUILD_IDENTITY_ENV = "CMONIQ_MCP_BUILD_IDENTITY"

/** One stale MCP server process reported by wotter. */
export interface StaleMcpServerEntry {
  readonly tool: string
  readonly pid: number
  readonly idePid: number | null
  readonly desiredIdentity?: string | null
}

/** Per-session snapshot of stale MCP servers belonging to that session's IDE process. */
export interface McpServersStateSnapshot {
  readonly stale?: readonly StaleMcpServerEntry[]
}

/** Check whether a PID refers to an existing process on this host. */
export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM"
  }
}

/** Read a single environment variable from Linux `/proc/<pid>/environ`, or null when absent. */
function readProcEnvVar(pid: number, name: string): string | null {
  if (process.platform !== "linux" || !Number.isInteger(pid) || pid <= 0) return null
  try {
    const entries = readFileSync(`/proc/${pid}/environ`, "utf8").split("\0")
    const prefix = `${name}=`
    const found = entries.find((entry) => entry.startsWith(prefix))
    return found ? found.slice(prefix.length) : null
  } catch {
    return null
  }
}

/**
 * Verify that a previously reported stale MCP server process is still stale right now.
 *
 * When the process was alive at report time (production / live tests), exiting (e.g. `/mcp`
 * reconnect) or self-reloading onto `desiredIdentity` clears the stale status immediately
 * without waiting for the next wotter poll cycle. Synthetic non-existent PIDs used in unit
 * tests stay active until wotter publishes an updated snapshot.
 */
export function isReportedMcpServerStillStale(
  entry: StaleMcpServerEntry,
  aliveAtReport: boolean,
): boolean {
  if (!aliveAtReport) return true
  if (!isPidAlive(entry.pid)) return false
  if (entry.desiredIdentity) {
    const loadedEnvIdentity = readProcEnvVar(entry.pid, MCP_BUILD_IDENTITY_ENV)
    if (loadedEnvIdentity === entry.desiredIdentity) return false
  }
  return true
}

/** Distinct non-empty tool names from a stale MCP server snapshot, preserving order. */
function staleToolsOf(snapshot: McpServersStateSnapshot | undefined): string[] {
  const entries = snapshot?.stale ?? []
  const tools: string[] = []
  for (const entry of entries) {
    const tool = typeof entry?.tool === "string" ? entry.tool.trim() : ""
    if (tool && !tools.includes(tool)) tools.push(tool)
  }
  return tools
}

/** Render the conditional instruction warning that one or more MCP servers for this IDE are outdated. */
export function renderStaleMcpServerInstruction(
  snapshot: McpServersStateSnapshot | undefined,
): { readonly full: string; readonly brief: string; readonly nudge: string; readonly tools: readonly string[] } | undefined {
  const tools = staleToolsOf(snapshot)
  if (tools.length === 0) return undefined
  const briefLines = tools.map(
    (tool) => `Your ${tool} MCP server runs an outdated build - use the \`${tool}\` CLI, and ask the user to reconnect it via \`/mcp\`.`,
  )
  const full = `${briefLines.join("\n")}\nUntil reconnected, prefer the CLI so calls run on the current build.`
  const brief = briefLines.join(" ")
  const nudge = tools
    .map((tool) => `${tool} MCP server outdated: use \`${tool}\` CLI and ask the user for \`/mcp\` reconnect.`)
    .join(" ")
  return { full, brief, nudge, tools }
}

/**
 * Create the conditional instruction that warns a session whenever its IDE process owns a
 * stale MCP server, and stops as soon as the server is current.
 */
export function createStaleMcpServerInstruction(opts?: {
  owner?: string
  namespace?: string
  priority?: PromptPriority
}): ConditionalInstruction {
  const owner = opts?.owner ?? "rizzstructions"
  const namespace = opts?.namespace ?? MCP_SERVERS_STATE_NAMESPACE

  return {
    id: "stale-mcp-server",
    owner,
    label: "stale MCP server",
    purpose:
      "Tells a session when its IDE process runs an outdated MCP server so the agent uses the tool CLI instead and asks the user to reconnect it via /mcp until current.",
    surface: "contract",
    on: ["prompt", "tool.before", "compaction"],
    priority: opts?.priority ?? "high",
    trigger: {
      when: {},
      followUpAction: "Use the tool CLI instead of the stale MCP server and ask the user to reconnect it via /mcp.",
    },
    until: "turn-end",
    when: (ctx) => staleToolsOf(ctx.state<McpServersStateSnapshot>(namespace)).length > 0,
    render: (ctx) => {
      const rendered = renderStaleMcpServerInstruction(ctx.state<McpServersStateSnapshot>(namespace))
      if (!rendered) return undefined
      return {
        forms: {
          full: rendered.full,
          brief: rendered.brief,
          nudge: rendered.nudge,
        },
        detail: `stale MCP server(s): ${rendered.tools.join(", ")}`,
        summary: rendered.brief,
      }
    },
  }
}
