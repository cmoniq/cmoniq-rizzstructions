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

/** The bytes read at once to know the last line of a file. */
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
 * The last line of a file, read without reading the rest of it.
 *
 * The time of the last record of a session sits in the last line, and the archive needs
 * nothing else of the file. A record with the text of its instructions is longer than a chunk,
 * so the file is read backwards until the start of the line is found.
 */
export function lastLineOf(path: string): string {
  const fd = openSync(path, "r")
  try {
    const size = fstatSync(fd).size
    if (size === 0) return ""
    const window = Buffer.alloc(Math.min(size, TAIL_CHUNK))
    const read = readSync(fd, window, 0, window.length, size - window.length)
    // The newline that closes the last record is not part of it.
    let end = read
    while (end > 0 && window[end - 1] === NEWLINE) end -= 1
    const newline = window.subarray(0, end).lastIndexOf(NEWLINE)
    if (newline >= 0) {
      return window.subarray(newline + 1, end).toString("utf8")
    }
    // The window holds no end of a line: the last line is longer than the window, so the file
    // is read backwards until the start of the line is found.
    const line: Buffer[] = [window.subarray(0, end)]
    let start = size - window.length
    while (start > 0) {
      const chunk = Buffer.alloc(Math.min(TAIL_CHUNK, start))
      const count = readSync(fd, chunk, 0, chunk.length, start - chunk.length)
      const cut = chunk.subarray(0, count).lastIndexOf(NEWLINE)
      if (cut >= 0) {
        line.unshift(chunk.subarray(cut + 1, count))
        break
      }
      line.unshift(chunk.subarray(0, count))
      start -= chunk.length
    }
    return Buffer.concat(line).toString("utf8")
  } finally {
    closeSync(fd)
  }
}
