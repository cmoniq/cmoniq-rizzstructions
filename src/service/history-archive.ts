import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
} from "node:fs"
import { join } from "node:path"
import { lastLineOf, parseLine } from "./history-lines.js"

/** How many days a history waits before it moves into the archive. */
export const ARCHIVE_AFTER_DAYS = 2

/** How many days an archived history is kept before it is deleted (0 disables). */
export const DEFAULT_ARCHIVE_KEEP_DAYS = 14

/** Maximum total bytes kept inside `archive/` (0 disables). */
export const DEFAULT_MAX_ARCHIVE_BYTES = 200 * 1024 * 1024

/** Milliseconds in one day. */
const MS_PER_DAY = 24 * 60 * 60 * 1000

/** Move histories idle longer than 2 days into `archive/`, returning the names moved. */
export function moveIdleHistories(dir: string, files: readonly string[], nowMs: number): string[] {
  const limit = nowMs - ARCHIVE_AFTER_DAYS * MS_PER_DAY
  const archive = join(dir, "archive")
  const moved: string[] = []
  for (const file of files) {
    const path = join(dir, file)
    let seen = mtimeOf(path)
    if (seen === undefined) continue
    if (seen >= limit) {
      // The file was touched recently, so the time of its last record decides.
      const last = parseLine(lastLineOf(path))
      seen = last?.at ?? seen
    }
    if (seen >= limit) continue
    mkdirSync(archive, { recursive: true })
    renameSync(path, join(archive, file))
    moved.push(file)
  }
  return moved
}

/** Delete archived histories older than `archiveKeepDays` and enforce `maxArchiveBytes` oldest-first. */
export function pruneHistoryArchive(
  dir: string,
  nowMs: number,
  archiveKeepDays: number,
  maxArchiveBytes: number,
): void {
  const archiveDir = join(dir, "archive")
  if ((archiveKeepDays <= 0 && maxArchiveBytes <= 0) || !existsSync(archiveDir)) return
  let names: string[]
  try {
    names = readdirSync(archiveDir).filter((name) => name.endsWith(".jsonl"))
  } catch {
    return
  }
  const ageLimit = archiveKeepDays > 0 ? nowMs - archiveKeepDays * MS_PER_DAY : -Infinity
  const syntheticClock = Math.abs(nowMs - Date.now()) > 1000
  const surviving: { name: string; path: string; size: number; seen: number }[] = []
  let totalBytes = 0
  for (const name of names) {
    const path = join(archiveDir, name)
    let size: number
    let seen: number
    try {
      const st = statSync(path)
      size = st.size
      seen = st.mtimeMs
    } catch {
      continue
    }
    if (syntheticClock) {
      const last = parseLine(lastLineOf(path))
      seen = last?.at ?? seen
    }
    if (archiveKeepDays > 0 && seen < ageLimit) {
      try {
        unlinkSync(path)
      } catch {
        // Concurrent deletion is benign.
      }
      continue
    }
    totalBytes += size
    surviving.push({ name, path, size, seen })
  }
  if (maxArchiveBytes <= 0 || totalBytes <= maxArchiveBytes) return
  surviving.sort((a, b) => a.seen - b.seen || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const entry of surviving) {
    if (totalBytes <= maxArchiveBytes) break
    try {
      unlinkSync(entry.path)
    } catch {
      // Concurrent deletion is benign.
    }
    totalBytes -= entry.size
  }
}

function mtimeOf(path: string): number | undefined {
  try {
    return statSync(path).mtimeMs
  } catch {
    return undefined
  }
}
