import type { RizzstructionsEngine } from "../core/engine.js"
import {
  isPidAlive,
  isReportedMcpServerStillStale,
  MCP_SERVERS_STATE_NAMESPACE,
  type StaleMcpServerEntry,
} from "../conditional-instructions/stale-mcp-server.js"
import type { MachineStatePublication } from "./protocol.js"

interface TrackedStaleServer {
  readonly entry: StaleMcpServerEntry
  readonly aliveAtReport: boolean
}

/**
 * Tracks session-to-IDE PID mappings and machine-wide stale MCP server publications.
 *
 * Kept separate from `ServiceSessions` so session routing stays focused and within the
 * module size budget.
 */
export class SessionIdeMcpState {
  private readonly sessionIdePids = new Map<string, number>()
  private readonly machineState = new Map<string, unknown>()
  private reportedStale: TrackedStaleServer[] = []

  /** Record a session's IDE host PID when valid (positive integer). */
  recordIdePid(sessionKey: string, pid: unknown): void {
    if (typeof pid === "number" && Number.isInteger(pid) && pid > 0) {
      this.sessionIdePids.set(sessionKey, pid)
    }
  }

  /** Forget a deleted session's IDE host PID. */
  deleteSession(sessionKey: string): void {
    this.sessionIdePids.delete(sessionKey)
  }

  /** Store machine-wide state (such as wotter's stale MCP server list) without creating a session. */
  publishMachineState(publication: MachineStatePublication): void {
    this.machineState.set(publication.namespace, publication.value)
    if (publication.namespace !== MCP_SERVERS_STATE_NAMESPACE) return
    const raw = (publication.value as { stale?: unknown } | undefined)?.stale
    const entries = Array.isArray(raw) ? raw : []
    this.reportedStale = entries
      .filter((item): item is StaleMcpServerEntry => {
        if (!item || typeof item !== "object") return false
        const rec = item as Partial<StaleMcpServerEntry>
        return (
          typeof rec.tool === "string" &&
          rec.tool.trim().length > 0 &&
          typeof rec.pid === "number" &&
          Number.isInteger(rec.pid) &&
          rec.pid > 0
        )
      })
      .map((entry) => ({
        entry: {
          tool: entry.tool.trim(),
          pid: entry.pid,
          idePid:
            typeof entry.idePid === "number" && Number.isInteger(entry.idePid) && entry.idePid > 0
              ? entry.idePid
              : null,
          ...(typeof entry.desiredIdentity === "string" ? { desiredIdentity: entry.desiredIdentity } : {}),
        },
        aliveAtReport: isPidAlive(entry.pid),
      }))
  }

  /** Read the latest machine-wide state stored under `namespace`. */
  machineStateOf(namespace: string): unknown {
    return this.machineState.get(namespace)
  }

  /** Sync a session engine's `ide` and `mcp-servers` namespaces before evaluating rules. */
  syncForEvaluation(engine: RizzstructionsEngine, sessionKey: string, idePid?: number): void {
    if (typeof idePid === "number" && Number.isInteger(idePid) && idePid > 0) {
      this.sessionIdePids.set(sessionKey, idePid)
      engine.setState(sessionKey, "ide", { pid: idePid })
    }
    const ownerPid = this.sessionIdePids.get(sessionKey)
    const stale =
      ownerPid === undefined
        ? []
        : this.reportedStale
            .filter(
              ({ entry, aliveAtReport }) =>
                entry.idePid === ownerPid && isReportedMcpServerStillStale(entry, aliveAtReport),
            )
            .map(({ entry }) => entry)
    engine.setState(sessionKey, MCP_SERVERS_STATE_NAMESPACE, { stale })
  }
}
