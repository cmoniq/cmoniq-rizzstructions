import { closeSync, fstatSync, openSync, readSync } from "node:fs"
import type { InjectionStepRecord } from "./history-protocol.js"

/**
 * The lines of a file of the history.
 *
 * A record of a session can be longer than a chunk of bytes, because it carries the text of the
 * instructions that were delivered. A reader that takes a chunk for a line reads half a record
 * and knows nothing: the identity of a session and the moment of its last record are lost.
 */

/** The bytes read at once to know the first line of a file. */
const HEAD_CHUNK = 4096

/** The bytes read at once to know the last records of a file. */
const TAIL_CHUNK = 65536

/** The byte that ends a line of a file of the history. */
const NEWLINE = 0x0a

/** The record of a line of a file of the history, or nothing when the line is broken. */
export function parseLine(line: string): InjectionStepRecord | undefined {
  if (!line.trim()) return undefined
  try {
    return JSON.parse(line) as InjectionStepRecord
  } catch {
    // A line that was cut in half by a crash is skipped; the rest of the file still counts.
    return undefined
  }
}

/**
 * The first line of a file, read without reading the rest of it.
 *
 * The identity of a session sits in the first line, and a file of a session with thousands of
 * records must not be read whole to learn who it belongs to. A record with the text of its
 * instructions is longer than a chunk, so the line is read chunk by chunk until it ends.
 */
export function firstLineOf(path: string): string {
  const fd = openSync(path, "r")
  try {
    const size = fstatSync(fd).size
    const parts: Buffer[] = []
    let read = 0
    while (read < size) {
      const chunk = Buffer.alloc(HEAD_CHUNK)
      const count = readSync(fd, chunk, 0, HEAD_CHUNK, read)
      if (count === 0) break
      const newline = chunk.subarray(0, count).indexOf(NEWLINE)
      if (newline >= 0) {
        parts.push(chunk.subarray(0, newline))
        break
      }
      parts.push(chunk.subarray(0, count))
      read += count
    }
    // The bytes are joined before they are read as text: a character of two bytes may lie
    // across the border of two chunks.
    return Buffer.concat(parts).toString("utf8")
  } finally {
    closeSync(fd)
  }
}

/**
 * The last record of a file, read without reading the rest of it.
 *
 * The time of the last record of a session and its sequence number are what the archive and
 * a restarted service need, and a crash in the middle of an append can leave a broken line at
 * the end of the file. The lines are therefore read from the end backwards until one of them
 * holds a record.
 */
export function lastRecordOf(path: string): InjectionStepRecord | undefined {
  const fd = openSync(path, "r")
  try {
    const size = fstatSync(fd).size
    let end = size
    // The part of the line that reaches over the border into the chunk read before this one.
    let rest: Buffer = Buffer.alloc(0)
    while (end > 0) {
      const length = Math.min(end, TAIL_CHUNK)
      const start = end - length
      const window = Buffer.alloc(length)
      readSync(fd, window, 0, length, start)
      const lines = splitLines(window)
      // The last piece of the chunk is the head of a line that reaches over the border into
      // the chunk read after, the first piece the tail of a line that reaches over the
      // border into the chunk read before.
      const tail = lines.pop() ?? Buffer.alloc(0)
      const head = lines.shift() ?? Buffer.alloc(0)
      // The line that reaches over the border holds its head in this chunk and its tail in
      // the chunk read before.
      const overBorder = recordOf(Buffer.concat([tail, rest]))
      if (overBorder) return overBorder
      for (let i = lines.length - 1; i >= 0; i--) {
        const record = recordOf(lines[i])
        if (record) return record
      }
      if (start === 0) {
        // The first line of the file reaches over no border.
        const first = recordOf(head)
        if (first) return first
      }
      rest = head
      end = start
    }
    return undefined
  } finally {
    closeSync(fd)
  }
}

/** The lines of a chunk of bytes, without the newline that ends them. */
function splitLines(chunk: Buffer): Buffer[] {
  const lines: Buffer[] = []
  let from = 0
  for (let i = 0; i < chunk.length; i++) {
    if (chunk[i] !== NEWLINE) continue
    lines.push(chunk.subarray(from, i))
    from = i + 1
  }
  lines.push(chunk.subarray(from))
  return lines
}

/** The record a line holds, or nothing when the line is broken or holds no record. */
function recordOf(line: Buffer): InjectionStepRecord | undefined {
  const parsed: unknown = parseLine(line.toString("utf8"))
  if (typeof parsed !== "object" || parsed === null) return undefined
  const at = (parsed as { at?: unknown }).at
  return typeof at === "number" ? (parsed as InjectionStepRecord) : undefined
}
