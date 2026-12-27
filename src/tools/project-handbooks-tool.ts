import type { Action, Event, McpHost, Tool, ToolHost } from "@cmoniq/cmoniq-ide-adapter"
import { defaultConfigDir } from "../config-dir.js"
import { registerMcpServers } from "../adapters/mcp-servers.js"
import { optionalLogger } from "../logging/logger.js"
import type { StepLog } from "../logging/output.js"
import {
  createProjectHandbooks,
  type ProjectHandbooksEvent,
  type ProjectHandbooksOptions,
} from "../targets/handbooks.js"
import { resolveSecretPath } from "../targets/secret-path.js"
import type { McpServerSpec } from "../targets/types.js"
import { publishInjection, publishStatus, readStatus } from "./harness-status.js"

/**
 * The delivery of the project handbooks as a tool of the agentic IDE adapter interface.
 *
 * The delivery decides which project handbooks fit the work; the interface carries the words
 * to the agent of every program. The host-specific parts - the registration of the MCP
 * servers, the catalogue of the skills - stay injected callbacks: the package names what the
 * host must do, the host does it.
 *
 * Every part of the options has a default of its own, because the registry of the tools of the
 * machine loads a tool without options: it names a factory, not a configuration. The playbook
 * of the machine is the default of the rules, the directory of the session is the default of
 * the paths, and the state of the session is written into the file the badge of the host reads
 * - the same file, in the same format.
 */
export type ProjectHandbooksToolOptions = Partial<ProjectHandbooksOptions>

/** The tool of the project handbooks. */
export function createProjectHandbooksTool(options: ProjectHandbooksToolOptions = {}): Tool {
  const env = options.env ?? process.env
  // The directory of the session: the caller may name it, the events of the session name it
  // too, and the working directory of the process is the last resort. The delivery reads it
  // when it needs it, so a directory that arrives later is the one that counts.
  let cwd = options.cwd ?? process.cwd()
  // The agentic IDE owning the session (`opencode`, `antigravity`, `claude-code`, `codex`):
  // updated from each event so the service keys match `rizzstructions-tool` and `rattorney`.
  let program = options.program ?? "opencode"
  // The host of the agentic IDE: the interface hands it to the tool, and the IDE owns the
  // connection to the MCP servers of a target.
  let host: ToolHost | undefined
  const configDir = options.configDir ?? defaultConfigDir(env)
  const delivery = createProjectHandbooks({
    ...options,
    get cwd(): string {
      return cwd
    },
    get program(): string {
      return program
    },
    // The rules of the machine: the playbook that holds the targets.json.
    configDir,
    // The developer reads the state of the handbooks in the badge and in the status file.
    publishStatus:
      options.publishStatus ??
      ((sessionID: string, patch: Record<string, unknown>): void => {
        publishStatus(sessionID, patch, env)
      }),
    publishInjection:
      options.publishInjection ??
      ((sessionID: string, source: string, id: string, text: string, detail?: string): void => {
        publishInjection(sessionID, source, id, text, detail, undefined, env)
      }),
    // A session that starts again takes its state from the record of the session.
    readStatus:
      options.readStatus ??
      ((sessionID: string) => {
        const status = readStatus(sessionID, env)
        return { history: status.history, injections: status.injections, target: status.target }
      }),
    // The registration of the MCP servers belongs to the host: the IDE owns the connection to
    // a server. A tool that the registry loads gets the host through the interface; a tool
    // without one says so out loud.
    registerMcpServers:
      options.registerMcpServers ??
      (async (servers: readonly McpServerSpec[]): Promise<void> => {
        if (servers.length === 0) return
        const mcp = host?.mcp
        if (!mcp) {
          optionalLogger()?.warn("the MCP servers of the project handbook have no host to register with", {
            event: "rizzstructions.mcp.unregistered",
            servers: servers.map((server) => server.name).join(","),
          })
          return
        }
        await registerMcpServersWithHost(servers, {
          host: mcp,
          configDir,
          log: optionalLogger() ?? { info: () => {}, warn: () => {} },
        })
      }),
  })
  return {
    id: "project-handbooks",
    attach(next: ToolHost): void {
      host = next
    },
    handle: async (event: Event): Promise<readonly Action[]> => {
      if (!options.program && event.ide) program = event.ide
      // The events that name the directory of the session tell the delivery where the signals
      // of the paths are relative to.
      if ("cwd" in event && event.cwd) cwd = event.cwd
      const deliveryEvent = toDeliveryEvent(event)
      if (!deliveryEvent) return []
      const answer = await delivery.handle(deliveryEvent)
      return answer.say ? [{ kind: "say", text: answer.say }] : []
    },
  }
}

/**
 * The registration of the MCP servers of a target with the host of the agentic IDE.
 *
 * The IDE owns the connection to a server: the registration hands the IDE the command and the
 * environment of the server, and the secrets of the server are read from the project of the
 * playbook.
 */
export async function registerMcpServersWithHost(
  servers: readonly McpServerSpec[],
  options: {
    readonly host: McpHost
    readonly configDir: string
    readonly log: StepLog
  },
): Promise<void> {
  await registerMcpServers(servers, {
    host: options.host,
    resolveSecretPath: (ref) => resolveSecretPath(ref, options.configDir),
    log: options.log,
  })
}

/**
 * The event of the interface as the event of the delivery.
 *
 * The delivery answers the prompt of the developer, the tool call before it, the compaction
 * of the session and the end of the session; every other event is none of its business.
 */
function toDeliveryEvent(event: Event): ProjectHandbooksEvent | undefined {
  switch (event.kind) {
    case "prompt":
      // The origin of the interface decides what the delivery hears: the work of the
      // developer is the prompt whose origin is `user`. A prompt a program sent says nothing
      // about that work, and a prompt whose marks name no origin says nothing either — no
      // mark names the developer, or the marks of a program and the marks of the developer
      // disagree, so the prompt may be the one of a program. The handbook of the session
      // stays where it is (SRQ-AIA-016).
      if (event.origin !== "user") return undefined
      return {
        kind: "prompt",
        sessionID: event.sessionId,
        prompt: event.prompt,
      }
    case "tool.before":
      return {
        kind: "tool.before",
        sessionID: event.sessionId,
        tool: event.tool,
        ...(event.path ? { path: event.path } : {}),
        ...(event.command ? { command: event.command } : {}),
        input: event.input,
      }
    case "compaction.after":
      return { kind: "context", sessionID: event.sessionId }
    case "session.end":
      return { kind: "session.end", sessionID: event.sessionId }
    default:
      return undefined
  }
}
