import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { CONTRIBUTION_CONTRACT_VERSION } from "../contributions/contribution-types.js"

/**
 * Where the service of this machine is found.
 *
 * The service listens on the loopback interface with a port of its own; the address file is
 * the only way in, so no port has to be reserved and the service of a second program never
 * meets the service of the first.
 */

/** The address of the service: where it listens and which process serves it. */
export interface ServiceAddress {
  /** The url of the service. */
  readonly url: string
  /** The process that serves it — a client that finds a dead process starts a new service. */
  readonly pid: number
  /** When the service started. */
  readonly startedAt: string
  /** Supported generic contribution contract version advertised to publishers (`SRQ-RIZ-111`). */
  readonly contributionContract?: number
}

/** The directory the state of the service lives in. */
export function serviceStateDir(env: NodeJS.ProcessEnv = process.env): string {
  const state = env.RIZZSTRUCTIONS_STATE_DIR?.trim()
  if (state) return state
  const xdg = env.XDG_STATE_HOME?.trim()
  if (xdg) return join(xdg, "rizzstructions")
  const home = env.HOME?.trim()
  if (home) return join(home, ".local", "state", "rizzstructions")
  return join(process.cwd(), ".rizzstructions-state")
}

/** The file the address of the service is written in. */
export function serviceAddressPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(serviceStateDir(env), "service.json")
}

/** The address of the service — nothing when no service announced itself. */
export function readServiceAddress(env: NodeJS.ProcessEnv = process.env): ServiceAddress | undefined {
  try {
    const parsed = JSON.parse(readFileSync(serviceAddressPath(env), "utf8")) as Partial<ServiceAddress>
    if (typeof parsed.url !== "string" || !parsed.url) return undefined
    return {
      url: parsed.url,
      pid: typeof parsed.pid === "number" ? parsed.pid : 0,
      startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : "",
      ...(typeof parsed.contributionContract === "number"
        ? { contributionContract: parsed.contributionContract }
        : {}),
    }
  } catch {
    return undefined
  }
}

/** Write the address of the service, so that the clients find it. */
export function writeServiceAddress(address: ServiceAddress, env: NodeJS.ProcessEnv = process.env): void {
  const path = serviceAddressPath(env)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(address, null, 2))
}

/**
 * Remove the address of the service — it is used when the service stops.
 *
 * Only the service that owns the address may remove it: a service that is displaced by a newer
 * one must not take the address of the newer one away from the clients.
 */
export function clearServiceAddress(
  env: NodeJS.ProcessEnv = process.env,
  pid: number = process.pid,
): void {
  const address = readServiceAddress(env)
  if (address?.pid && address.pid !== pid) return
  rmSync(serviceAddressPath(env), { force: true })
}

/**
 * The file that names the client that is starting the service.
 *
 * The machine has one service for every program, so only one client may start it: the lock
 * names the client that took the turn, and the others wait for the address of the service.
 */
export function serviceStartLockPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(serviceStateDir(env), "service.start.lock")
}

/** Is the process of an address still alive? */
export function addressIsAlive(address: ServiceAddress | undefined): boolean {
  if (!address || !address.pid) return false
  try {
    process.kill(address.pid, 0)
    return true
  } catch {
    return false
  }
}

/** Whether a running service announced support for the requested generic contribution contract version. */
export function supportsContributionContract(
  address: ServiceAddress | undefined,
  requiredVersion: number = CONTRIBUTION_CONTRACT_VERSION,
): boolean {
  return address?.contributionContract === requiredVersion
}
