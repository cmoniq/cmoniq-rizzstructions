/**
 * The deliveries of the rizzes of the rizzplays, counted over all kept histories.
 *
 * The histories of a machine hold hundreds of megabytes, so a count remembers how far it read
 * every file: the next count reads only the bytes that arrived since then.
 */
import { createReadStream, existsSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { parseLine } from "./history-lines.js"

/** How often a rizz was delivered, and when it was delivered last. */
export interface DeliveryCount {
  readonly count: number
  /** The wall clock of the last delivery, in milliseconds since the epoch. */
  readonly lastAt: number
}

/** What a count knows about one file: the bytes it read and the deliveries they hold. */
interface FileCount {
  readonly readUntil: number
  readonly counts: ReadonlyMap<string, DeliveryCount>
}

const NEWLINE = 0x0a

/** The prefix of the id of every rizz of a rizzplay. */
const RIZZPLAY_ID_PREFIX = "rizzplay:"

/** The sign of a record without a delivery: most records are one, and none of them is parsed. */
const NO_DELIVERIES = '"deliveries":[]'

/** What is known about the files of a directory of histories. */
const KNOWN = new Map<string, Map<string, FileCount>>()

/** The files of the histories and of their archive. */
function historyFiles(dir: string): string[] {
  return [dir, join(dir, "archive")].flatMap((folder) =>
    existsSync(folder)
      ? readdirSync(folder).filter((name) => name.endsWith(".jsonl")).map((name) => join(folder, name))
      : [],
  )
}

function addDelivery(counts: Map<string, DeliveryCount>, id: string, delivery: DeliveryCount): void {
  const known = counts.get(id)
  counts.set(id, {
    count: (known?.count ?? 0) + delivery.count,
    lastAt: Math.max(known?.lastAt ?? 0, delivery.lastAt),
  })
}

function countLine(counts: Map<string, DeliveryCount>, line: string): void {
  if (line.includes(NO_DELIVERIES)) return
  const record = parseLine(line)
  for (const { id } of record?.deliveries ?? []) {
    if (id.startsWith(RIZZPLAY_ID_PREFIX)) addDelivery(counts, id, { count: 1, lastAt: record!.at })
  }
}

/** Read the complete lines that a file gained; a line that is still being written waits. */
async function readNewLines(path: string, known: FileCount | undefined): Promise<FileCount> {
  const size = statSync(path).size
  // A file that shrank is another file under the same name: it is read from its start.
  const base = known !== undefined && known.readUntil <= size ? known : { readUntil: 0, counts: new Map() }
  if (base.readUntil === size) return base
  const counts = new Map<string, DeliveryCount>(base.counts)
  let readUntil = base.readUntil
  let parts: Buffer[] = []
  for await (const chunk of createReadStream(path, { start: base.readUntil, end: size - 1 }) as AsyncIterable<Buffer>) {
    let from = 0
    for (let end = chunk.indexOf(NEWLINE, from); end >= 0; end = chunk.indexOf(NEWLINE, from)) {
      parts.push(chunk.subarray(from, end))
      const line = Buffer.concat(parts)
      parts = []
      readUntil += line.length + 1
      countLine(counts, line.toString("utf8"))
      from = end + 1
    }
    parts.push(chunk.subarray(from))
  }
  return { readUntil, counts }
}

/** Count the deliveries of every rizz of a rizzplay in the histories and in their archive. */
export async function countDeliveries(dir: string): Promise<Map<string, DeliveryCount>> {
  const known = KNOWN.get(dir)
  const read = new Map<string, FileCount>()
  const total = new Map<string, DeliveryCount>()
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
    for (const [id, delivery] of file.counts) addDelivery(total, id, delivery)
  }
  KNOWN.set(dir, read)
  return total
}
