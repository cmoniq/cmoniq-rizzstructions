/**
 * The shape of the delivery of the project handbooks.
 *
 * The types live apart from the delivery itself because every part of it - the state of the
 * sessions, the domains, the scopes, the events - names them.
 */

import type { McpServerSpec } from "./types.js"

/**
 * The events the delivery of the project handbooks answers: the work of the developer. The
 * caller names the work — the tool of the project handbooks reads the origin of the interface.
 */
export interface ProjectHandbooksEvent {
  /** What happened. */
  readonly kind: "prompt" | "context" | "tool.before" | "session.end"
  /** The session the event belongs to. */
  readonly sessionID: string
  /** The text of the prompt of the developer. */
  readonly prompt?: string
  /** The name of the tool that is about to run. */
  readonly tool?: string
  /** Normalized file path touched by the tool call, when provided by the adapter. */
  readonly path?: string
  /** Normalized shell command executed by the tool call, when provided by the adapter. */
  readonly command?: string
  /** The arguments of the tool call. */
  readonly input?: Record<string, unknown>
}

/** What the delivery says to the agent. */
export interface ProjectHandbooksAnswer {
  /** The text the turn carries. */
  readonly say?: string
}

/** The delivery of the project handbooks. */
export interface ProjectHandbooks {
  /** Answers an event of the session. */
  handle(event: ProjectHandbooksEvent): Promise<ProjectHandbooksAnswer>
}

export interface ProjectHandbooksOptions {
  configDir: string
  /** The name of the program in the service (`opencode`). */
  program?: string
  /** The url of the service; the address file is read when the client names none. */
  serviceUrl?: string
  /** Whether the client may start the service when it is not there (the default). */
  startOnDemand?: boolean
  /** The environment the state directory of the service is taken from. */
  env?: NodeJS.ProcessEnv
  /** How long the client waits for the service. */
  timeoutMs?: number
  publishStatus?: (sessionID: string, patch: Record<string, unknown>) => void
  publishInjection?: (sessionID: string, source: string, id: string, text: string, detail?: string) => void
  readStatus?: (sessionID: string) => {
    history?: Record<string, Array<Record<string, unknown>>>
    /** What each plugin last injected into the session (used to restore the last spoken status line). */
    injections?: Record<string, { text?: string }>
    /**
     * The state of the session, as the record of the session states it.
     *
     * The record outlives a reload of the host, so it is where a session that starts
     * again takes its state from.
     */
    target?: {
      id?: string
      handbooks?: readonly string[]
      derived?: boolean
      lastPrompt?: string
      recentPaths?: readonly string[]
      useTargets?: readonly { id: string }[]
      domains?: readonly { id: string; source?: string }[]
    }
  }
  wrapText?: (text: string) => string[]
  logDir?: string
  /** The working directory of the session - the signals of the paths are relative to it. */
  cwd?: string
  /**
   * Registers the MCP servers of a project handbook with the host.
   *
   * The registration belongs to the host: the delivery names the servers, the host knows
   * how to make them known to the model.
   */
  registerMcpServers?: (servers: readonly McpServerSpec[]) => Promise<void> | void
}

