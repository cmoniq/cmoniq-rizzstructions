/**
 * The deliveries of the rizzes of the rizzplays, counted idempotently over all kept histories.
 *
 * The histories of a machine hold hundreds of megabytes, so a count remembers how far it read
 * every file: the next count reads only the bytes that arrived since then. Steps are merged by
 * canonical step identity (`stepIdentityOf`) across live and archived files so duplicate lines,
 * delayed/out-of-order deliveries, archive rollover, reconnects and restarts never double count.
 */
import { createReadStream, existsSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { parseLine } from "./history-lines.js"
import {
  recordEvidenceOf,
  stepIdentityOf,
  type DeliveryEvidence,
  type InjectionStepRecord,
} from "./history-protocol.js"

/** How often a rizz was delivered, and when it was delivered last. */
export interface DeliveryCount {
  readonly count: number
  /** The wall clock of the last delivery, in milliseconds since the epoch. */
  readonly lastAt: number
}

/** Per-rizz delivery counts split by evidence quality (confirmed vs legacy selection-only). */
export interface DetailedDeliveryCount extends DeliveryCount {
  readonly confirmedCount: number
  readonly unconfirmedLegacyCount: number
  readonly selectionOnlyCount: number
}

/** One non-withdrawal rizzplay delivery extracted from a history step record. */
interface StepDeliveryItem {
  readonly id: string
  readonly at: number
}

/** Deduplicated per-step delivery summary extracted from one JSONL record. */
interface StepDeliveries {
  readonly evidence: DeliveryEvidence
  readonly items: readonly StepDeliveryItem[]
}

/** What a count knows about one file: the bytes it read, its inode, and its per-step rizzplay deliveries. */
interface FileCount {
  readonly ino: number
  readonly readUntil: number
  readonly steps: ReadonlyMap<string, StepDeliveries>
}

const NEWLINE = 0x0a

/** The prefix of the id of every rizz of a rizzplay. */
const RIZZPLAY_ID_PREFIX = "rizzplay:"

/** The sign of a record without a delivery: most records are one, and none of them is parsed. */
const NO_DELIVERIES = '"deliveries":[]'

/** Precedence when two records share the same canonical step identity across rollover or retries. */
const EVIDENCE_RANK: Readonly<Record<DeliveryEvidence, number>> = {
  confirmed: 3,
  "unconfirmed-legacy": 2,
  "selection-only": 1,
  unknown: 0,
}

/** What is known about the files of a directory of histories. */
const KNOWN = new Map<string, Map<string, FileCount>>()

/** The files of the histories and of their archive, sorted deterministically. */
function historyFiles(dir: string): string[] {
  return [dir, join(dir, "archive")].flatMap((folder) =>
    existsSync(folder)
      ? readdirSync(folder)
          .filter((name) => name.endsWith(".jsonl"))
          .sort()
          .map((name) => join(folder, name))
      : [],
  )
}

function addDetailedDelivery(
  counts: Map<string, DetailedDeliveryCount>,
  id: string,
  at: number,
  evidence: DeliveryEvidence,
): void {
  const known = counts.get(id)
  counts.set(id, {
    count: (known?.count ?? 0) + 1,
    lastAt: Math.max(known?.lastAt ?? 0, at),
    confirmedCount: (known?.confirmedCount ?? 0) + (evidence === "confirmed" ? 1 : 0),
    unconfirmedLegacyCount: (known?.unconfirmedLegacyCount ?? 0) + (evidence === "unconfirmed-legacy" ? 1 : 0),
    selectionOnlyCount: (known?.selectionOnlyCount ?? 0) + (evidence === "selection-only" ? 1 : 0),
  })
}

function mergeStep(target: Map<string, StepDeliveries>, key: string, incoming: StepDeliveries): void {
  const existing = target.get(key)
  if (!existing) {
    target.set(key, incoming)
    return
  }
  if (EVIDENCE_RANK[incoming.evidence] > EVIDENCE_RANK[existing.evidence]) {
    target.set(key, incoming)
  }
}

function extractStepDeliveries(record: InjectionStepRecord): { readonly key: string; readonly step: StepDeliveries } | undefined {
  const evidence = recordEvidenceOf(record)
  if (evidence === "unknown") return undefined
  const items: StepDeliveryItem[] = []
  for (const delivery of record.deliveries ?? []) {
    // Withdrawals (`form: "notice"`) remove prior guidance; they are not deliveries of the rizz.
    if (delivery.form === "notice") continue
    if (!delivery.id.startsWith(RIZZPLAY_ID_PREFIX)) continue
    const at = delivery.emittedAt ?? record.emittedAt ?? record.at
    items.push({ id: delivery.id, at })
  }
  if (items.length === 0) return undefined
  return { key: stepIdentityOf(record), step: { evidence, items } }
}

function countLine(steps: Map<string, StepDeliveries>, line: string): void {
  if (line.includes(NO_DELIVERIES)) return
  const record = parseLine(line)
  if (!record) return
  const extracted = extractStepDeliveries(record)
  if (extracted) mergeStep(steps, extracted.key, extracted.step)
}

/** Read the complete lines that a file gained; a line that is still being written waits. */
async function readNewLines(path: string, known: FileCount | undefined): Promise<FileCount> {
  const st = statSync(path)
  const size = st.size
  const ino = st.ino
  // A file that shrank or was replaced by a new inode is another file under the same name: read from start.
  const base =
    known !== undefined && known.ino === ino && known.readUntil <= size
      ? known
      : { ino, readUntil: 0, steps: new Map<string, StepDeliveries>() }
  if (base.readUntil === size) return base
  const steps = new Map<string, StepDeliveries>(base.steps)
  let readUntil = base.readUntil
  let parts: Buffer[] = []
  for await (const chunk of createReadStream(path, { start: base.readUntil, end: size - 1 }) as AsyncIterable<Buffer>) {
    let from = 0
    for (let end = chunk.indexOf(NEWLINE, from); end >= 0; end = chunk.indexOf(NEWLINE, from)) {
      parts.push(chunk.subarray(from, end))
      const line = Buffer.concat(parts)
      parts = []
      readUntil += line.length + 1
      countLine(steps, line.toString("utf8"))
      from = end + 1
    }
    parts.push(chunk.subarray(from))
  }
  return { ino, readUntil, steps }
}

/** Count deliveries with explicit evidence breakdown across live and archived histories (idempotent). */
export async function countDeliveriesDetailed(dir: string): Promise<Map<string, DetailedDeliveryCount>> {
  const known = KNOWN.get(dir)
  const read = new Map<string, FileCount>()
  const mergedSteps = new Map<string, StepDeliveries>()
  for (const path of historyFiles(dir)) {
    let file: FileCount
    try {
      file = await readNewLines(path, known?.get(path))
    } catch (error) {
      // The service moves and deletes idle histories while the studio reads them.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue
      throw error
    }
    read.set(path, file)
    for (const [key, step] of file.steps) mergeStep(mergedSteps, key, step)
  }
  KNOWN.set(dir, read)
  const total = new Map<string, DetailedDeliveryCount>()
  for (const step of mergedSteps.values()) {
    for (const item of step.items) addDetailedDelivery(total, item.id, item.at, step.evidence)
  }
  return total
}

/** Count the deliveries of every rizz of a rizzplay in the histories and in their archive. */
export async function countDeliveries(dir: string): Promise<Map<string, DeliveryCount>> {
  const detailed = await countDeliveriesDetailed(dir)
  const total = new Map<string, DeliveryCount>()
  for (const [id, entry] of detailed) {
    total.set(id, { count: entry.count, lastAt: entry.lastAt })
  }
  return total
}

/** Clear the incremental file cache (useful for restart simulation in tests). */
export function resetDeliveryCountsCache(dir?: string): void {
  if (dir !== undefined) KNOWN.delete(dir)
  else KNOWN.clear()
}
