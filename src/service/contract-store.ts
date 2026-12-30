import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import { FILES_BEFORE_RESTART_NAMESPACE } from "../conditional-instructions/accountability.js"
import { CONTRACT_STATE_NAMESPACE } from "../conditional-instructions/contract-snapshot.js"
import type { RizzstructionsEngine } from "../core/engine.js"
import { ARCHIVE_AFTER_DAYS, MS_PER_DAY } from "./history-archive.js"

/** A contract, and the moment it was published. */
interface KeptContract {
  readonly publishedAt: number
  readonly value: unknown
}

/** How long a contract is kept: a session without a publication for this long is idle, as its history is. */
const KEEP_MS = ARCHIVE_AFTER_DAYS * MS_PER_DAY

/** A contract holds what the developer asked for, so nobody else on the machine reads the file. */
const FILE_MODE = 0o600

/**
 * The contracts of the sessions, in a file that outlives the service.
 *
 * rattorney publishes a contract when the contract changes, and a restart of the service changes
 * nothing in it. Without the file a session would stand without its open requests and its focus
 * until the next change.
 */
export class ContractStore {
  private readonly contracts: Map<string, KeptContract>

  constructor(
    /** The file of the contracts; without one they live as long as the service. */
    private readonly file: string | undefined,
    private readonly now: () => number = Date.now,
  ) {
    this.contracts = file === undefined ? new Map() : readContracts(file)
  }

  /** The contract of a session, as it was published last. */
  of(key: string): unknown {
    const kept = this.contracts.get(key)
    return kept === undefined || this.isIdle(kept) ? undefined : kept.value
  }

  /** Keep the contract that was just published for a session. */
  keep(key: string, value: unknown): void {
    this.contracts.set(key, { publishedAt: this.now(), value })
    this.write()
  }

  /** A deleted session has no contract any more. */
  forget(key: string): void {
    if (this.contracts.delete(key)) this.write()
  }

  private isIdle(kept: KeptContract): boolean {
    return this.now() - kept.publishedAt > KEEP_MS
  }

  private write(): void {
    if (this.file === undefined) return
    for (const [key, kept] of this.contracts) {
      if (this.isIdle(kept)) this.contracts.delete(key)
    }
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      const temporary = `${this.file}.${process.pid}.tmp`
      writeFileSync(temporary, JSON.stringify(Object.fromEntries(this.contracts)), { encoding: "utf8", mode: FILE_MODE })
      renameSync(temporary, this.file)
    } catch {
      // The service goes on with the contracts in its memory: only a restart would miss them.
    }
  }
}

/** The contracts that the file holds. A missing or damaged file holds none: the next publication writes it anew. */
function readContracts(file: string): Map<string, KeptContract> {
  const contracts = new Map<string, KeptContract>()
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"))
  } catch {
    return contracts
  }
  for (const [key, entry] of Object.entries(parsed ?? {})) {
    const kept = entry as Partial<KeptContract> | null
    if (typeof kept?.publishedAt === "number") contracts.set(key, { publishedAt: kept.publishedAt, value: kept.value })
  }
  return contracts
}

/** Let a session go on with the contract it had before the service started again. */
export function restoreContract(engine: RizzstructionsEngine, key: string, contract: unknown): void {
  if (contract === undefined) return
  engine.setState(key, CONTRACT_STATE_NAMESPACE, contract)
  engine.setState(key, FILES_BEFORE_RESTART_NAMESPACE, (contract as { paths?: unknown } | null)?.paths)
}
