import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

/**
 * The archive of a run: the log files of the directory, read together.
 *
 * The name of the archive of cmon-logging carries the stamp of the run in it, so a
 * directory holds a file per run. The summary of the runs mirrors their lines into a
 * file of its own, so it stays out of the way here.
 */
export function archiveOf(dir: string): string {
  if (!existsSync(dir)) return ""
  return readdirSync(dir)
    .filter((name) => name.endsWith(".log") && !name.endsWith("_csummary.log"))
    .map((name) => readFileSync(join(dir, name), "utf8"))
    .join("\n")
}

/** The lines of an archive that carry the event of a step. */
export function eventLines(archive: string, event: string): string[] {
  return archive.split("\n").filter((line) => line.includes(`event=${event}`))
}
