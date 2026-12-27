import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
} from "node:fs"
import { join } from "node:path"
import { mtimeOf } from "./history-file.js"
import { lastRecordOf } from "./history-lines.js"

/**
 * The archive of the histories: the histories that received no record for a while.
 *
 * The age of a history is the time of its last record — the moment the session was last
 * alive. A file that holds no record at all falls back to the moment it was written.
 */

/** How many days a history waits before it moves into the archive. */
export const ARCHIVE_AFTER_DAYS = 2

/** How many days an archived history is kept before it is deleted (0 disables). */
export const DEFAULT_ARCHIVE_KEEP_DAYS = 30

/** Maximum total bytes kept inside `archive/` (0 disables). */
export const DEFAULT_MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 * 1024

/** Milliseconds in one day. */
export const MS_PER_DAY = 24 * 60 * 60 * 1000

/** Move histories idle longer than 2 days into `archive/`, returning the names moved. */
export function moveIdleHistories(dir: string, files: readonly string[], nowMs: number): string[] {
  const limit = nowMs - ARCHIVE_AFTER_DAYS * MS_PER_DAY
  const archive = join(dir, "archive")
  const moved: string[] = []
  for (const file of files) {
    const path = join(dir, file)
    const touched = mtimeOf(path)
    if (touched === undefined) continue
    // A file that was not written for a while holds older records still, so it is idle
    // without being read; a file that was written recently is judged by its last record.
    const seen = touched < limit ? touched : (lastRecordOf(path)?.at ?? touched)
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
  const surviving: { name: string; path: string; size: number; seen: number }[] = []
  let totalBytes = 0
  for (const name of names) {
    const path = join(archiveDir, name)
    let size: number
    let touched: number
    try {
      const st = statSync(path)
      size = st.size
      touched = st.mtimeMs
    } catch {
      continue
    }
    const seen = lastRecordOf(path)?.at ?? touched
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
