/**
 * What every part of the delivery of the project handbooks shares.
 *
 * The delivery is one thing with many parts: the state of the sessions, the domains, the
 * scopes, the identification of the work and the events of the session. Each part is a module
 * of its own, and each part receives this context - the registry of the project handbooks, the
 * signals of the work, the client of the service and the sessions.
 */

import type { ScopedStepLogger } from "../logging/logger.js"
import type { ServiceClientOptions } from "../service/client.js"
import type { ProjectHandbooksOptions } from "./handbook-types.js"
import type { SessionStates } from "./handbook-session.js"
import type { ExtractedTargetSignals, McpServerSpec, TargetRegistry } from "./types.js"

export interface HandbookContext {
  /** The options the caller gave to the delivery. */
  readonly options: ProjectHandbooksOptions
  /** The name of the program in the service. */
  readonly program: string
  /** The client of the service that decides the identification. */
  readonly service: ServiceClientOptions
  /** The way the texts of the badge are wrapped. */
  readonly wrapText: (text: string) => string[]
  /** The logger of the delivery. */
  readonly logger: ScopedStepLogger
  /** The registry of the project handbooks, the usage manuals and the craft domains. */
  readonly registry: TargetRegistry
  /** The directory the registry and the rules of the project handbooks live in. */
  readonly configDir: string
  /** The signals of every project handbook. */
  readonly signalsByTarget: Map<string, ExtractedTargetSignals>
  /** The signals of the `use` scope of every project handbook. */
  readonly useSignalsByTarget: Map<string, ExtractedTargetSignals>
  /** The signals of every craft domain. */
  readonly domainSignals: Map<string, ExtractedTargetSignals>
  /** The sessions the delivery answers for. */
  readonly sessions: SessionStates
  /**
   * Registers the MCP servers of a project handbook with the host.
   *
   * The registration belongs to the host: the delivery names the servers, the host knows
   * how to make them known to the model.
   */
  readonly registerMcpServers: (servers: readonly McpServerSpec[]) => Promise<void>
}
