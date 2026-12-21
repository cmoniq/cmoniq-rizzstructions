import { readFileSync } from "node:fs"
import { hostname } from "node:os"

/**
 * The environment of the machine the service runs on.
 *
 * The environment is detected once, at the start of the service: a prompt or a scope may
 * declare the environments it belongs to, so that the rules of a WSL machine do not leak onto
 * a native Linux one and the other way round.
 */

/** Whether the machine is a WSL distribution. */
function isWsl(): boolean {
  if (process.env.WSL_DISTRO_NAME) return true
  if (process.env.WSL_INTEROP) return true
  try {
    return /microsoft/i.test(readFileSync("/proc/version", "utf8"))
  } catch {
    return false
  }
}

/**
 * The environment of this machine: the operating system and the name of the host.
 *
 * The operating system is `wsl` on a WSL distribution and `linux` on a native Linux machine;
 * the name of the host is there so that a prompt can belong to one machine only.
 */
export function detectMachineEnv(): readonly string[] {
  const os = process.platform === "linux" ? (isWsl() ? "wsl" : "linux") : process.platform
  return [os, hostname()]
}
