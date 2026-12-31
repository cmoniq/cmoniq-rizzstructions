/**
 * Session-history file discovery, live+archive basename merging, canonical step deduplication,
 * and evidence-bucket accounting shared by `evaluateAdherence` (`t-c7aad1`, `SRQ-RIZ-086`).
 */
import { createReadStream, existsSync, readdirSync, statSync } from "node:fs"
import { basename, join } from "node:path"
import { createInterface } from "node:readline"
import { deduplicateStepRecords } from "../service/history-dedup.js"
import { parseLine } from "../service/history-lines.js"
import {
  recordEvidenceOf,
  type DeliveryEvidence,
  type InjectionStepRecord,
} from "../service/history-protocol.js"

/** Per-evidence-tier delivery adherence counts separating confirmed emissions from legacy estimates. */
export interface AdherenceOutcomeCounts {
  readonly deliveries: number
  readonly followed: number
  readonly notFollowed: number
  readonly notNeeded: number
  readonly unmeasurable: number
}

/** Explicit evidence-quality breakdown reported alongside `AdherenceReport` (`t-c7aad1`). */
export interface AdherenceEvidenceSummary {
  readonly confirmed: AdherenceOutcomeCounts & { readonly steps: number }
  readonly legacyEstimates: AdherenceOutcomeCounts & {
    readonly steps: number
    readonly selectionOnlySteps: number
    readonly unconfirmedLegacySteps: number
  }
  readonly unknown: {
    readonly steps: number
  }
  readonly checks: {
    readonly confirmedDeliveredSessions: number
    readonly legacyEstimateDeliveredSessions: number
  }
}

export interface MutableEvidenceSummary {
  confirmed: { steps: number; deliveries: number; followed: number; notFollowed: number; notNeeded: number; unmeasurable: number }
  legacyEstimates: {
    steps: number
    selectionOnlySteps: number
    unconfirmedLegacySteps: number
    deliveries: number
    followed: number
    notFollowed: number
    notNeeded: number
    unmeasurable: number
  }
  unknown: { steps: number }
  checks: { confirmedDeliveredSessions: number; legacyEstimateDeliveredSessions: number }
}

/** Create a zeroed mutable evidence tracker. */
export function emptyMutableEvidence(): MutableEvidenceSummary {
  return {
    confirmed: { steps: 0, deliveries: 0, followed: 0, notFollowed: 0, notNeeded: 0, unmeasurable: 0 },
    legacyEstimates: {
      steps: 0,
      selectionOnlySteps: 0,
      unconfirmedLegacySteps: 0,
      deliveries: 0,
      followed: 0,
      notFollowed: 0,
      notNeeded: 0,
      unmeasurable: 0,
    },
    unknown: { steps: 0 },
    checks: { confirmedDeliveredSessions: 0, legacyEstimateDeliveredSessions: 0 },
  }
}

/** Record one step's evidence tier into `evidence`. */
export function noteStepEvidence(evidence: MutableEvidenceSummary, tier: DeliveryEvidence): void {
  if (tier === "confirmed") {
    evidence.confirmed.steps += 1
  } else if (tier === "unknown") {
    evidence.unknown.steps += 1
  } else {
    evidence.legacyEstimates.steps += 1
    if (tier === "selection-only") evidence.legacyEstimates.selectionOnlySteps += 1
    else evidence.legacyEstimates.unconfirmedLegacySteps += 1
  }
}

/** Return the mutable outcome bucket (`confirmed` or `legacyEstimates`) for one delivery's evidence. */
export function evidenceBucketFor(
  evidence: MutableEvidenceSummary,
  tier: DeliveryEvidence,
): { deliveries: number; followed: number; notFollowed: number; notNeeded: number; unmeasurable: number } {
  return tier === "confirmed" ? evidence.confirmed : evidence.legacyEstimates
}

/**
 * Group `.jsonl` files across live `historyDir/` and `historyDir/archive/` by session basename so
 * temporary live+archive rollover overlaps never double-count steps or split a session timeline.
 */
export function collectSessionHistoryFileGroups(
  historyDir: string,
  explicitHistoryDir: boolean,
  onDirectoryError: (dir: string, reason: string) => never,
): string[][] {
  if (!existsSync(historyDir)) {
    if (explicitHistoryDir) onDirectoryError(historyDir, "directory does not exist")
    return []
  }
  let rootEntries: string[]
  try {
    if (!statSync(historyDir).isDirectory()) onDirectoryError(historyDir, "path is not a directory")
    rootEntries = readdirSync(historyDir)
  } catch (error) {
    if (error instanceof Error && error.name === "AdherenceDirectoryError") throw error
    onDirectoryError(historyDir, error instanceof Error ? error.message : String(error))
  }

  const byBasename = new Map<string, string[]>()
  const addPath = (fullPath: string): void => {
    const key = basename(fullPath)
    const list = byBasename.get(key) ?? []
    list.push(fullPath)
    byBasename.set(key, list)
  }

  // Add archived files first so chronological order naturally progresses archive -> live.
  const archiveDir = join(historyDir, "archive")
  if (existsSync(archiveDir)) {
    try {
      if (statSync(archiveDir).isDirectory()) {
        for (const name of readdirSync(archiveDir).filter((entry) => entry.endsWith(".jsonl")).sort()) {
          addPath(join(archiveDir, name))
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        onDirectoryError(archiveDir, error instanceof Error ? error.message : String(error))
      }
    }
  }

  for (const name of rootEntries.filter((entry) => entry.endsWith(".jsonl")).sort()) {
    addPath(join(historyDir, name))
  }

  return [...byBasename.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, paths]) => paths)
}

/** Read and parse every valid record from one `.jsonl` file, tolerating concurrent archival (`ENOENT`). */
async function readRecordsFromFile(filePath: string): Promise<InjectionStepRecord[]> {
  let stream: ReturnType<typeof createReadStream>
  try {
    stream = createReadStream(filePath, { encoding: "utf8" })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
    throw error
  }
  const reader = createInterface({ input: stream, crlfDelay: Infinity })
  const records: InjectionStepRecord[] = []
  try {
    for await (const line of reader) {
      const record = parseLine(line)
      if (record) records.push(record)
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
    throw error
  } finally {
    reader.close()
  }
  return records
}

/**
 * Load all records for one session's file group (live and/or archive), deduplicated by canonical
 * `stepIdentityOf` (preferring higher evidence rank) and ordered deterministically.
 */
export async function loadDeduplicatedSessionRecords(
  filePaths: readonly string[],
): Promise<InjectionStepRecord[]> {
  const raw: InjectionStepRecord[] = []
  for (const path of filePaths) {
    raw.push(...(await readRecordsFromFile(path)))
  }
  const unique = deduplicateStepRecords(raw)
  return unique.sort((a, b) => {
    if (a.seq > 0 && b.seq > 0 && a.seq !== b.seq) return a.seq - b.seq
    return a.at - b.at
  })
}

/** Effective event timestamp used for `--since` filtering (actual emission time when confirmed). */
export function effectiveStepTimeOf(record: InjectionStepRecord): number {
  return record.emittedAt ?? record.at
}

/** Whether `record` occurred strictly after `openDelivery`'s actual emission timestamp. */
export function isRecordAfterEmission(
  record: InjectionStepRecord,
  openDelivery: {
    readonly selectedAt: number
    readonly emittedAt: number
    readonly hasExplicitEmittedAt: boolean
  },
): boolean {
  if (record.at < openDelivery.emittedAt) return false
  if (openDelivery.hasExplicitEmittedAt && openDelivery.emittedAt > openDelivery.selectedAt) {
    return record.at > openDelivery.emittedAt
  }
  return true
}

/** Re-export `recordEvidenceOf` for adherence evaluators. */
export { recordEvidenceOf }
