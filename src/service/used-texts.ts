import { createHash } from "node:crypto"
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { xdgDataHome } from "@cmoniq/cmoniq-config"
import { stripContextMarks } from "../core/context-marks.js"
import { USED_TEXT_NOT_KEPT } from "../logging/events.js"
import { reportWarning } from "../logging/output.js"
import { parseLine } from "./history-lines.js"
import { stepIdentityOf, type InjectionDelivery, type InjectionReason, type InjectionStepRecord } from "./history-protocol.js"

/**
 * The collection of used texts: which skills, handbooks, manuals and domains the agents
 * received, and in which session (`SRQ-RIZ-083`).
 *
 * The history repeats a text with every delivery and is deleted after a while. The collection
 * keeps every text once in `texts/` and one line per session and text in `uses.jsonl`, so it
 * stays small enough to be kept for good: nothing here deletes anything.
 */

/** One line of `uses.jsonl`: a session received a text for the first time. */
export interface UsedTextLine {
  /** The moment of the delivery, as an ISO time. */
  readonly at: string
  /** The agentic IDE of the session. */
  readonly program: string
  readonly session: string
  /** The project handbooks that were active. */
  readonly projectHandbooks: readonly string[]
  /** The id of the prompt. */
  readonly id: string
  readonly reason: InjectionReason
  /** The name of the text in `texts/`. */
  readonly text: string
}

const USED_TEXT_ID = /^(?:skill:|rizzplay:[^:]+:skill:|rule:(?:target|use|domain):)/
const HASH_DIGITS = 16
const HASH_IN_TEXT_NAME = new RegExp(`--([0-9a-f]{${HASH_DIGITS}})\\.md$`)
const NEWLINE = 0x0a

/** The folder of the collection of the user. */
export function usedTextsDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(xdgDataHome(env), "rizzstructions", "used-texts")
}

export class UsedTexts {
  private readonly textsDir: string
  private readonly usesPath: string
  /** The uses that are in the collection, as session and hash of the text. */
  private readonly uses = new Set<string>()
  /** The name of every text, by its hash. */
  private readonly textNames = new Map<string, string>()
  /** How far `uses.jsonl` was read; another process may append to it too. */
  private readBytes = 0
  /** Whether the file ends with a line that a crash cut off. */
  private endsInsideLine = false

  constructor(dir: string) {
    this.textsDir = join(dir, "texts")
    this.usesPath = join(dir, "uses.jsonl")
  }

  /** Add the used texts of a record that the session did not receive before. */
  add(record: InjectionStepRecord): void {
    if (record.evidence === "unknown") return
    for (const delivery of record.deliveries) {
      if (delivery.form !== "full" || !delivery.text || !USED_TEXT_ID.test(delivery.id)) continue
      try {
        this.addUse(record, delivery, stripContextMarks(delivery.text))
      } catch (error) {
        // The delivery to the agent matters more than its record: the service goes on.
        reportWarning(
          `WARNING: the used text ${delivery.id} was not added to ${this.usesPath}; the delivery goes on.`,
          USED_TEXT_NOT_KEPT,
          { id: delivery.id, session: record.session, err: error instanceof Error ? error : new Error(String(error)) },
        )
      }
    }
  }

  /**
   * Idempotently index every eligible full delivery across live and archived JSONL history files.
   *
   * Reads history folders strictly read-only, deduplicating by canonical step identity and content
   * hash so rollover, restarts, duplicate lines, and out-of-order files never double-add uses.
   */
  syncFromHistoryDir(historyDir: string): void {
    const folders = [historyDir, join(historyDir, "archive")]
    const byStep = new Map<string, InjectionStepRecord>()
    for (const folder of folders) {
      if (!existsSync(folder)) continue
      for (const name of readdirSync(folder).filter((file) => file.endsWith(".jsonl")).sort()) {
        let raw: string
        try {
          raw = readFileSync(join(folder, name), "utf8")
        } catch {
          continue
        }
        for (const line of raw.split("\n")) {
          if (!line.trim()) continue
          const record = parseLine(line)
          if (!record || record.evidence === "unknown") continue
          const key = stepIdentityOf(record)
          const prior = byStep.get(key)
          if (!prior || (prior.evidence !== "confirmed" && record.evidence === "confirmed")) {
            byStep.set(key, record)
          }
        }
      }
    }
    const ordered = [...byStep.values()].sort(
      (a, b) => (a.emittedAt ?? a.at) - (b.emittedAt ?? b.at) || a.seq - b.seq,
    )
    for (const record of ordered) this.add(record)
  }

  private addUse(record: InjectionStepRecord, delivery: InjectionDelivery, text: string): void {
    this.readNewUses()
    const hash = createHash("sha256").update(text).digest("hex").slice(0, HASH_DIGITS)
    const use = useKey(record.program, record.session, hash)
    if (this.uses.has(use)) return
    const name = this.textNames.get(hash) ?? `${delivery.id.replace(/[^A-Za-z0-9-]+/g, "-")}--${hash}.md`
    this.keepText(name, text)
    const deliveredAt = delivery.emittedAt ?? record.emittedAt ?? record.at
    const line: UsedTextLine = {
      at: new Date(deliveredAt).toISOString(),
      program: record.program,
      session: record.session,
      projectHandbooks: record.scopes.projectHandbooks,
      id: delivery.id,
      reason: delivery.reason,
      text: name,
    }
    appendFileSync(this.usesPath, `${this.endsInsideLine ? "\n" : ""}${JSON.stringify(line)}\n`, "utf8")
    this.endsInsideLine = false
    this.uses.add(use)
    this.textNames.set(hash, name)
  }

  /** Write the text under a temporary name first, so that a crash never leaves half a text. */
  private keepText(name: string, text: string): void {
    const path = join(this.textsDir, name)
    if (existsSync(path)) return
    mkdirSync(this.textsDir, { recursive: true })
    const unfinished = `${path}.${process.pid}.tmp`
    writeFileSync(unfinished, text, "utf8")
    renameSync(unfinished, path)
  }

  private readNewUses(): void {
    if (!existsSync(this.usesPath)) return
    const file = openSync(this.usesPath, "r")
    try {
      const size = fstatSync(file).size
      if (size < this.readBytes) {
        this.readBytes = 0
        this.uses.clear()
        this.textNames.clear()
        this.endsInsideLine = false
      }
      const unread = Buffer.alloc(size - this.readBytes)
      if (unread.length === 0) return
      readSync(file, unread, 0, unread.length, this.readBytes)
      const complete = unread.lastIndexOf(NEWLINE) + 1
      this.endsInsideLine = complete < unread.length
      this.readBytes += complete
      for (const line of unread.subarray(0, complete).toString("utf8").split("\n")) this.rememberLine(line)
    } finally {
      closeSync(file)
    }
  }

  private rememberLine(line: string): void {
    let use: UsedTextLine
    try {
      use = JSON.parse(line) as UsedTextLine
    } catch {
      // An empty line, or one that a crash cut off: its use is added again with the next delivery.
      return
    }
    const hash = HASH_IN_TEXT_NAME.exec(use.text)?.[1]
    if (!hash) return
    this.uses.add(useKey(use.program, use.session, hash))
    this.textNames.set(hash, use.text)
  }
}

function useKey(program: string, session: string, hash: string): string {
  return `${program}/${session}/${hash}`
}
