import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import type { McpHost } from "@cmoniq/cmoniq-ide-adapter"
import type { StepLog } from "../logging/output.js"
import type { McpServerSpec } from "../targets/types.js"

/** Returns true when file text carries SOPS metadata markers (dotenv, JSON/binary, YAML, or INI). */
function isSopsEncryptedContent(content: string): boolean {
  if (/^sops_mac=ENC\[/m.test(content) && /^sops_version=/m.test(content)) return true
  if (/"sops"\s*:/.test(content) && /"mac"\s*:\s*"ENC\[/.test(content)) return true
  if (/^sops:/m.test(content) && /mac:\s*ENC\[/.test(content)) return true
  if (/^\[sops\]/m.test(content) && /^mac\s*=\s*ENC\[/m.test(content)) return true
  return false
}

/** The program that decrypts, or the one that the machine names instead. */
function resolveSopsBinary(): string {
  return process.env.LOCKODILE_SOPS_BIN?.trim() || "sops"
}

/** Reads a local secret file, transparently decrypting SOPS-encrypted files via the SOPS CLI without a shell. */
function readLocalSecretFile(path: string): string {
  const raw = readFileSync(path, "utf8")
  if (!isSopsEncryptedContent(raw)) return raw.trim()
  try {
    // connection: outside — sops
    return execFileSync(resolveSopsBinary(), ["--decrypt", path], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim()
  } catch (err) {
    const stderr =
      err && typeof err === "object" && "stderr" in err
        ? String((err as { stderr?: unknown }).stderr ?? "").trim()
        : err instanceof Error
          ? err.message
          : String(err)
    throw new Error(`sops failed to decrypt ${path}: ${stderr || "unknown error"}`)
  }
}

/**
 * The MCP servers of a session, given to the host.
 *
 * The registration lives in its own file: the secrets of the servers are read here and
 * nowhere else, so that the adapter that drives the session keeps to the session.
 */

/** The MCP part of the host of the session - the interface names it. */
export type { McpHost }

/** What the registration needs from the adapter that drives the session. */
export interface McpRegistrationDeps {
  /** The host of the session; a session without MCP support registers nothing. */
  readonly host?: McpHost
  /** Optional direct secret value resolver (e.g. lockodile for sops://, env://, file://). */
  readonly resolveSecretValue?: (secretRef: string) => string | undefined
  /** The path of a secret file on the machine; nothing when the file is not there. */
  readonly resolveSecretPath?: (secretRel: string) => string | undefined
  /** Writes the events of the steps of the registration into the log of the program. */
  readonly log: StepLog
}

/**
 * Registers the MCP servers of the session with the host.
 *
 * A secret file that is missing or unreadable is logged and left out: a server without one
 * of its variables still starts, and the session is not held up by a file of the machine.
 */
export async function registerMcpServers(
  servers: readonly McpServerSpec[],
  deps: McpRegistrationDeps,
): Promise<void> {
  if (servers.length === 0 || !deps.host) return
  try {
    await deps.host.transform((editor) => {
      for (const server of servers) {
        const environment: Record<string, string> = { ...(server.environment ?? {}) }
        for (const [key, ref] of Object.entries(server.secretEnvironment ?? {})) {
          if (deps.resolveSecretValue) {
            try {
              const value = deps.resolveSecretValue(ref)
              if (value !== undefined) {
                environment[key] = value
                continue
              }
            } catch (err) {
              deps.log.warn("the secret of a server cannot be resolved", {
                event: "rizzstructions.secret.unreadable",
                server: server.name,
                variable: key,
                ref,
                err,
              })
              continue
            }
          }
          const path = deps.resolveSecretPath?.(ref)
          if (!path) {
            deps.log.warn("the secret of a server is not there", {
              event: "rizzstructions.secret.missing",
              server: server.name,
              variable: key,
              file: ref,
            })
            continue
          }
          try {
            environment[key] = readLocalSecretFile(path)
          } catch (err) {
            deps.log.warn("the secret of a server cannot be read", {
              event: "rizzstructions.secret.unreadable",
              server: server.name,
              file: ref,
              err,
            })
          }
        }
        editor.set(server.name, { type: "local", command: [...server.command], environment })
      }
    })
    await deps.host.reload()
  } catch (err) {
    deps.log.warn("the servers of the session cannot be registered", {
      event: "rizzstructions.mcp.failed",
      err,
    })
  }
}
