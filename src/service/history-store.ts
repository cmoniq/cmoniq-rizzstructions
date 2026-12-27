import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { DEFAULT_ARCHIVE_KEEP_DAYS, DEFAULT_MAX_ARCHIVE_BYTES, moveIdleHistories, pruneHistoryArchive } from "./history-archive.js"
import { emptyScopes, historyFileName, historyKey, type InjectionStepRecord, type SessionSummary } from "./history-protocol.js"
import { mtimeOf, sizeOf } from "./history-file.js"
import { firstLineOf, lastRecordOf, parseLine } from "./history-lines.js"

/**
 * The store of the injection history: one file per session, appended to and never rewritten.
 *
 * The history is the memory of the service: a view that reads a session that is gone reads the
 * same record as a view that watches it live. The file is appended to, so that a reader of a
 * live session and a reader of a historic one see the same records in the same order.
 */

/** The options of the store of the history. */
export interface HistoryStoreOptions {
  /** The directory the records of the sessions live in. */
  readonly dir: string
  /** The clock of the store — the wall clock of the machine by default. */
  readonly now?: () => number
  /** Days to keep archived history files before deleting them (default: 30; 0 disables). */
  readonly archiveKeepDays?: number
  /** Maximum total bytes retained inside `archive/` (default: 2 GiB; 0 disables). */
  readonly maxArchiveBytes?: number
  /** Open the store for reading only: no archive round, no subscription, no write. */
  readonly readOnly?: boolean
}

/** One session history in the store, read on demand. */
export interface SessionHistory {
  /** When this session history changed last, in milliseconds since the epoch. */
  readonly changedAt: number
  /** The records of this session history that match the filter. */
  read(filter?: HistoryFilter): InjectionStepRecord[]
}

/** The filter a reader of the history uses. */
export interface HistoryFilter {
  /** The program that owns the session. */
  readonly program?: string
  /** The id of the session inside its program. */
  readonly session?: string
  /** The sequence number the reader has seen already. */
  readonly after?: number
  /** Whether the text of the instructions is left out. */
  readonly includeText?: boolean
}

/** How many minutes pass between two rounds of the archive. */
const ARCHIVE_EVERY_MS = 5 * 60 * 1000

/** The directories whose archive ran, with the time it ran. */
const LAST_ARCHIVE = new Map<string, number>()

export class HistoryStore {
  private readonly dir: string
  private readonly now: () => number
  private readonly archiveKeepDays: number
  private readonly maxArchiveBytes: number
  private readonly readOnly: boolean
  /** The sequence number of the last record of every session. */
  private readonly seqs = new Map<string, number>()
  /** The readers that wait for the records of the sessions. */
  private readonly listeners = new Set<(record: InjectionStepRecord) => void>()
  /** The highest sequence number the store has seen of every file. */
  private readonly seen = new Map<string, number>()
  /** The stamp of every file the store has read. */
  private readonly stamps = new Map<string, string>()
  /** The identity of a file, held by the stamp of the file. */
  private readonly identities = new Map<string, { stamp: string; program: string; session: string }>()
  /** The summary of a file, held by the stamp of the file. */
  private readonly summaryCache = new Map<string, { stamp: string; summary: Omit<SessionSummary, "live"> }>()

  constructor(options: HistoryStoreOptions) {
    this.dir = options.dir
    this.now = options.now ?? (() => Date.now())
    this.archiveKeepDays = options.archiveKeepDays ?? DEFAULT_ARCHIVE_KEEP_DAYS
    this.maxArchiveBytes = options.maxArchiveBytes ?? DEFAULT_MAX_ARCHIVE_BYTES
    this.readOnly = options.readOnly === true
    if (!this.readOnly && this.archiveDue()) this.archiveIdle()
  }

  /** The directory the records of the sessions live in. */
  get directory(): string {
    return this.dir
  }

  /**
   * Append the record of one step of a session.
   *
   * The sequence number is the store's own: it grows with every record of the session and
   * survives a restart of the service, so that a reader that reconnects knows what it has
   * seen already.
   */
  append(record: InjectionStepRecord): InjectionStepRecord {
    this.requireWritable("append records")
    const key = historyKey(record.program, record.session)
    const stored: InjectionStepRecord = { ...record, seq: this.nextSeq(key) }
    mkdirSync(this.dir, { recursive: true })
    const file = historyFileName(record.program, record.session)
    appendFileSync(join(this.dir, file), `${JSON.stringify(stored)}\n`, "utf8")
    this.summaryCache.delete(file)
    this.remember(file, stored.seq)
    this.notify(stored)
    if (this.archiveDue()) this.archiveIdle()
    return stored
  }

  /** The records of the sessions that match the filter. */
  read(filter: HistoryFilter = {}): InjectionStepRecord[] {
    return this.filesOf(filter).flatMap((file) => this.readFile(file, filter))
  }

  /**
   * The session histories of the store, newest first, without reading their records yet.
   *
   * Each handle carries when its file changed last and reads its records on demand, so a
   * reader looking for the tail of a large history can stop before older files are opened.
   */
  recentHistories(): SessionHistory[] {
    return this.files()
      .map((file) => ({ file, changedAt: mtimeOf(join(this.dir, file)) }))
      .filter((entry): entry is { file: string; changedAt: number } => entry.changedAt !== undefined)
      .sort((a, b) => b.changedAt - a.changedAt)
      .map(({ file, changedAt }) => ({ changedAt, read: (filter: HistoryFilter = {}) => this.readFile(file, filter) }))
  }

  /**
   * The summaries of the sessions, live ones included.
   *
   * A session that the service still keeps is live; a session that only its file knows is
   * historic. The scopes of a session are the scopes of its last step: the scope of a session
   * changes when the work moves.
   */
  summaries(live: (program: string, session: string) => boolean = () => false): SessionSummary[] {
    const summaries: SessionSummary[] = []
    for (const file of this.files()) {
      const summary = this.summaryOf(file)
      if (!summary) continue
      summaries.push({ ...summary, live: live(summary.program, summary.session) })
    }
    return summaries.sort((a, b) => b.lastAt - a.lastAt)
  }

  /** The reader that waits for the records of the sessions. */
  subscribe(listener: (record: InjectionStepRecord) => void): () => void {
    this.requireWritable("accept subscriptions")
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Look at the history again and tell the readers about the records that appeared.
   *
   * The service writes the history itself and knows every record as it is written; a reader
   * that only has the disk — the studio without its service — has to look for the records
   * that appeared there.
   */
  poll(): void {
    this.requireWritable("poll for new records")
    for (const [file, seen] of this.seen) {
      const stamp = this.stampOf(file)
      if (stamp === this.stamps.get(file)) continue
      this.stamps.set(file, stamp)
      for (const record of this.recordsOf(file)) {
        if (record.seq <= seen) continue
        this.remember(file, record.seq)
        this.notify(record)
      }
    }
  }

  /** Remember the highest sequence number the store has seen of a file. */
  private remember(file: string, seq: number): void {
    const known = this.seen.get(file)
    if (known === undefined || seq > known) this.seen.set(file, seq)
  }

  /** Tell every reader about a record. */
  private notify(record: InjectionStepRecord): void {
    for (const listener of this.listeners) {
      try {
        listener(record)
      } catch {
        // A reader that fails never breaks the service that writes the history.
      }
    }
  }

  /**
   * Move the histories that received no record for two days into the archive,
   * then prune archived files past retention age or the archive byte cap.
   */
  archiveIdle(): number {
    this.requireWritable("archive histories")
    const nowMs = this.now()
    const moved = moveIdleHistories(this.dir, this.files(), nowMs)
    for (const file of moved) {
      this.identities.delete(file)
      this.summaryCache.delete(file)
    }
    pruneHistoryArchive(this.dir, nowMs, this.archiveKeepDays, this.maxArchiveBytes)
    LAST_ARCHIVE.set(this.dir, nowMs)
    return moved.length
  }

  /** Whether the archive of this history is due: it ran a moment ago. */
  private archiveDue(): boolean {
    const last = LAST_ARCHIVE.get(this.dir)
    if (last === undefined) return true
    return this.now() - last >= ARCHIVE_EVERY_MS
  }

  /** The sequence number the next record of a session gets. */
  private nextSeq(key: string): number {
    const known = this.seqs.get(key)
    if (known !== undefined) {
      const next = known + 1
      this.seqs.set(key, next)
      return next
    }
    const file = this.fileOf(key)
    const last = file ? lastRecordOf(join(this.dir, file)) : undefined
    const next = (last?.seq ?? 0) + 1
    this.seqs.set(key, next)
    return next
  }

  /** The file of a session — the name of the file is derived from the program and the session. */
  private fileOf(key: string): string | undefined {
    const separator = key.indexOf("/")
    if (separator < 0) return undefined
    const name = historyFileName(key.slice(0, separator), key.slice(separator + 1))
    return this.files().includes(name) ? name : undefined
  }

  /** The files of the history. */
  private files(): string[] {
    if (!existsSync(this.dir)) return []
    return readdirSync(this.dir).filter((name) => name.endsWith(".jsonl"))
  }

  /**
   * The files a reader has to look at.
   *
   * A reader that names the program and the session reads the one file of that session; a
   * reader that names less reads every file of the history.
   */
  private filesOf(filter: HistoryFilter): string[] {
    if (!filter.program || !filter.session) return this.files()
    const name = historyFileName(filter.program, filter.session)
    return this.files().includes(name) ? [name] : []
  }

  /** Refuse a mutating or subscribing operation when the store is open for reading only. */
  private requireWritable(action: string): void {
    if (this.readOnly) {
      throw new Error(`REFUSED: HistoryStore for "${this.dir}" is open read-only and cannot ${action}. Open HistoryStore without readOnly: true instead.`)
    }
  }

  /** The records of one file of the history that match the filter. */
  private readFile(file: string, filter: HistoryFilter): InjectionStepRecord[] {
    if (filter.program !== undefined || filter.session !== undefined) {
      const { program, session } = this.identitiesOf(file)
      if (filter.program !== undefined && filter.program !== program) return []
      if (filter.session !== undefined && filter.session !== session) return []
    }
    const own = this.recordsOf(file)
    if (!this.readOnly) this.stamps.set(file, this.stampOf(file))
    const records: InjectionStepRecord[] = []
    for (const record of own) {
      if (!this.readOnly) this.remember(file, record.seq)
      if (filter.after !== undefined && record.seq <= filter.after) continue
      records.push(filter.includeText ? record : withoutText(record))
    }
    return records
  }

  /** The records of one file of the history. */
  private recordsOf(file: string): InjectionStepRecord[] {
    let raw: string
    try {
      raw = readFileSync(join(this.dir, file), "utf8")
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
      throw error
    }
    const records: InjectionStepRecord[] = []
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue
      const record = parseLine(line)
      if (record) records.push(record)
    }
    return records
  }

  /**
   * The program and the session a file of the history belongs to.
   *
   * The ids come from the records and not from the name of the file: the name carries the ids
   * in a shape a path can hold, and the records carry the ids as they are. Only the first line
   * of the file is read, because the ids of a session never change.
   */
  private identitiesOf(file: string): { program: string; session: string } {
    const stamp = this.stampOf(file)
    const known = this.identities.get(file)
    if (known && known.stamp === stamp) return { program: known.program, session: known.session }
    let firstLine: string
    try {
      firstLine = firstLineOf(join(this.dir, file))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { program: "", session: "" }
      throw error
    }
    const first = parseLine(firstLine)
    const program = first?.program ?? ""
    const session = first?.session ?? ""
    this.identities.set(file, { stamp, program, session })
    return { program, session }
  }

  /**
   * The summary of one file of the history.
   *
   * The summary is held by the stamp of the file: a file that grew has a new stamp and its
   * summary is built again.
   */
  private summaryOf(file: string): Omit<SessionSummary, "live"> | undefined {
    const { program, session } = this.identitiesOf(file)
    const records = this.recordsOf(file)
    if (records.length === 0) return undefined
    const stamp = this.stampOf(file)
    const known = this.summaryCache.get(file)
    if (known && known.stamp === stamp) return known.summary
    const last = records[records.length - 1]
    let deliveries = 0
    let tokens = 0
    for (const record of records) {
      deliveries += record.deliveries.length
      for (const delivery of record.deliveries) tokens += delivery.tokens
    }
    const summary: Omit<SessionSummary, "live"> = {
      program,
      session,
      startedAt: records[0].at,
      lastAt: last.at,
      steps: records.length,
      totalDeliveries: deliveries,
      totalTokens: tokens,
      scopes: last.scopes ?? emptyScopes(),
    }
    this.summaryCache.set(file, { stamp, summary })
    return summary
  }

  /** The stamp of a file: the moment it changed and its size. */
  private stampOf(file: string): string {
    return `${mtimeOf(join(this.dir, file)) ?? 0}:${sizeOf(join(this.dir, file))}`
  }
}

/** The record without the text of its instructions — the fast shape of a heatmap. */
function withoutText(record: InjectionStepRecord): InjectionStepRecord {
  if (!record.deliveries || record.deliveries.length === 0) return record
  return {
    ...record,
    deliveries: record.deliveries.map((delivery) => {
      const { text: _text, ...rest } = delivery
      return rest
    }),
  }
}
