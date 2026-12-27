import test from "node:test"
import assert from "node:assert/strict"
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, truncateSync, unlinkSync, utimesSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { HistoryStore, type InjectionStepRecord } from "../src/index.js"
import { readHistoryTrace } from "../src/service/history-trace.js"
import { makeHistoryDir, recordOf } from "./history-harness.js"

/**
 * The store of the history: one file per session, appended to and never rewritten.
 *
 * The store is the memory of the service: a view that reads a session that is gone reads the
 * same record as a view that watches it live. The archive of the histories is part of the
 * store, so its tests live here too.
 */

test("the store appends one record per step of a session", () => {
  const dir = makeHistoryDir()
  try {
    const store = new HistoryStore({ dir })
    const first = store.append(recordOf("s1", 1, "prompt"))
    const second = store.append(recordOf("s1", 2, "post-tool"))

    assert.equal(first.seq, 1)
    assert.equal(second.seq, 2)
    const file = join(dir, "opencode__s1.jsonl")
    assert.ok(existsSync(file), "the records of the session live in one file")
    const lines = readFileSync(file, "utf8").trim().split("\n")
    assert.equal(lines.length, 2)
    assert.equal((JSON.parse(lines[0]) as InjectionStepRecord).moment, "prompt")
    assert.equal((JSON.parse(lines[1]) as InjectionStepRecord).moment, "post-tool")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the sequence number of a session survives a restart of the service", () => {
  const dir = makeHistoryDir()
  try {
    new HistoryStore({ dir }).append(recordOf("s1", 1, "prompt"))

    const record = new HistoryStore({ dir }).append(recordOf("s1", 2, "prompt"))
    assert.equal(record.seq, 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the sequence number of a session survives a broken line at the end of its history", () => {
  const dir = makeHistoryDir()
  try {
    const first = { ...recordOf("s1", 1, "prompt"), seq: 1 }
    writeFileSync(join(dir, "opencode__s1.jsonl"), `${JSON.stringify(first)}\n{"seq":2,"at":`, "utf8")

    const record = new HistoryStore({ dir }).append(recordOf("s1", 2, "prompt"))
    assert.equal(record.seq, 2, "the sequence number follows the last record of the file")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the sequence number of a session survives a record that a crash left broken", () => {
  const dir = makeHistoryDir()
  try {
    const store = new HistoryStore({ dir })
    store.append(recordOf("s1", 1, "prompt"))
    store.append(recordOf("s1", 2, "prompt"))
    // A crash in the middle of an append leaves a half record at the end of the file.
    appendFileSync(join(dir, "opencode__s1.jsonl"), '{"seq":3,"at":', "utf8")

    const record = new HistoryStore({ dir }).append(recordOf("s1", 3, "prompt"))
    assert.equal(record.seq, 3, "the sequence number follows the last record that is whole")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the store moves a history without a record for two days into the archive", () => {
  const dir = makeHistoryDir()
  try {
    const old = { ...recordOf("old", 1, "prompt"), at: Date.now() - 3 * 24 * 60 * 60 * 1000 }
    writeFileSync(join(dir, "opencode__old.jsonl"), `${JSON.stringify(old)}\n`, "utf8")

    const store = new HistoryStore({ dir })

    assert.equal(store.archiveIdle(), 0, "the history is already in the archive")
    assert.ok(
      !existsSync(join(dir, "opencode__old.jsonl")),
      "the history of an idle session is not in the history of the machine any more",
    )
    const archived = join(dir, "archive", "opencode__old.jsonl")
    assert.ok(existsSync(archived), "the history is kept in the archive")
    assert.equal((JSON.parse(readFileSync(archived, "utf8").trim()) as InjectionStepRecord).session, "old")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the session list leaves out the archive", () => {
  const dir = makeHistoryDir()
  try {
    const old = { ...recordOf("old", 1, "prompt"), at: Date.now() - 3 * 24 * 60 * 60 * 1000 }
    writeFileSync(join(dir, "opencode__old.jsonl"), `${JSON.stringify(old)}\n`, "utf8")
    const store = new HistoryStore({ dir })
    store.append(recordOf("s1", 1, "prompt"))

    const summaries = store.summaries()
    assert.equal(summaries.length, 1, "the archived session is not in the list")
    assert.equal(summaries[0].session, "s1")
    assert.equal(store.read({ program: "opencode" }).length, 1, "the archived records are not read any more")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the store keeps a history that received a record today", () => {
  const dir = makeHistoryDir()
  try {
    const store = new HistoryStore({ dir })
    store.append(recordOf("s1", 1, "prompt"))

    assert.equal(store.archiveIdle(), 0)
    assert.ok(existsSync(join(dir, "opencode__s1.jsonl")), "the history of a live session stays")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the text of the instructions is only read when it is asked for", () => {
  const dir = makeHistoryDir()
  try {
    const store = new HistoryStore({ dir })
    const record = {
      ...recordOf("s1", 1, "prompt"),
      deliveries: [
        {
          id: "precise",
          form: "full" as const,
          reason: "trigger" as const,
          tokens: 42,
          text: "the full rule",
        },
      ],
    }
    store.append(record)

    const withoutText = store.read({ program: "opencode" })
    assert.equal(withoutText[0].deliveries[0].text, undefined, "the text is left out unless it is asked for")

    const withText = store.read({ program: "opencode", includeText: true })
    assert.equal(withText[0].deliveries[0].text, "the full rule")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the store keeps the sessions of the programs apart", () => {
  const dir = makeHistoryDir()
  try {
    const store = new HistoryStore({ dir })
    store.append({ ...recordOf("s1", 1, "prompt"), program: "opencode" })
    store.append({ ...recordOf("s1", 1, "prompt"), program: "claude-code" })

    assert.equal(store.read({ program: "opencode" }).length, 1)
    assert.equal(store.read({ program: "claude-code" }).length, 1)
    assert.equal(store.read().length, 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the store reads the file of the session that is asked for", () => {
  const dir = makeHistoryDir()
  try {
    const store = new HistoryStore({ dir })
    store.append(recordOf("s1", 1, "prompt"))
    store.append(recordOf("s2", 1, "prompt"))

    const records = store.read({ program: "opencode", session: "s2" })
    assert.equal(records.length, 1, "only the records of the session that is asked for are read")
    assert.equal(records[0].session, "s2")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the identity of a session comes from its first record", () => {
  const dir = makeHistoryDir()
  try {
    const record = { ...recordOf("s1", 1, "prompt"), program: "opencode", session: "s1" }
    writeFileSync(join(dir, "misc.jsonl"), `${JSON.stringify(record)}\n`, "utf8")

    const store = new HistoryStore({ dir })
    const summaries = store.summaries()
    assert.equal(summaries.length, 1)
    assert.equal(summaries[0].program, "opencode", "the program of a session comes from its first record")
    assert.equal(summaries[0].session, "s1", "the session of a session comes from its first record")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the summary of a session follows the records that arrived", () => {
  const dir = makeHistoryDir()
  try {
    const store = new HistoryStore({ dir })
    store.append(recordOf("s1", 1, "prompt"))
    assert.equal(store.summaries()[0].steps, 1)

    store.append(recordOf("s1", 2, "prompt"))
    assert.equal(store.summaries()[0].steps, 2, "the summary of a file that grew is built again")
    assert.equal(store.summaries()[0].steps, 2, "the summary of a file that did not change stands")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the summaries of the store name the live and the historic sessions", () => {
  const dir = makeHistoryDir()
  try {
    const store = new HistoryStore({ dir })
    store.append(recordOf("s1", 1, "prompt"))

    const summaries = store.summaries((program, session) => program === "opencode" && session === "s1")
    assert.equal(summaries.length, 1)
    assert.equal(summaries[0].live, true)
    assert.equal(summaries[0].steps, 1)
    assert.equal(summaries[0].totalDeliveries, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the identity of a session survives a first record that is longer than a chunk", () => {
  const dir = makeHistoryDir()
  try {
    const record = {
      ...recordOf("s1", 1, "prompt"),
      deliveries: [
        {
          id: "precise",
          form: "full" as const,
          reason: "trigger" as const,
          tokens: 42,
          text: "the full rule, over and over".repeat(200),
        },
      ],
    }
    writeFileSync(join(dir, "opencode__s1.jsonl"), `${JSON.stringify(record)}\n`, "utf8")

    const store = new HistoryStore({ dir })
    const summaries = store.summaries()
    assert.equal(summaries.length, 1)
    assert.equal(summaries[0].session, "s1", "a record that is longer than a chunk still names its session")
    assert.equal(
      store.read({ program: "opencode", session: "s1" }).length,
      1,
      "the records of a session are found by the ids of its first record",
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the identity of a session survives a record whose character lies across a chunk", () => {
  const dir = makeHistoryDir()
  try {
    const delivery = { id: "precise", form: "full" as const, reason: "trigger" as const, tokens: 42, text: "" }
    const record = { ...recordOf("s1", 1, "prompt"), deliveries: [delivery] }
    // The text is placed so that its character of two bytes lies across the border of the first chunk.
    const marker = "@@"
    const at = JSON.stringify({ ...record, deliveries: [{ ...delivery, text: marker }] }).indexOf(marker)
    const text = "x".repeat(4095 - at) + "ä"
    writeFileSync(
      join(dir, "misc.jsonl"),
      `${JSON.stringify({ ...record, deliveries: [{ ...delivery, text }] })}\n`,
      "utf8",
    )

    const store = new HistoryStore({ dir })
    assert.equal(store.summaries()[0].session, "s1", "a character across the border of a chunk is still read")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the sequence number of a session survives a last record that is longer than the window", () => {
  const dir = makeHistoryDir()
  try {
    const store = new HistoryStore({ dir })
    store.append(recordOf("s1", 1, "prompt"))
    store.append({
      ...recordOf("s1", 2, "prompt"),
      deliveries: [
        {
          id: "precise",
          form: "full" as const,
          reason: "trigger" as const,
          tokens: 42,
          text: "the full rule, over and over".repeat(4000),
        },
      ],
    })

    const record = new HistoryStore({ dir }).append(recordOf("s1", 3, "prompt"))
    assert.equal(record.seq, 3, "the sequence number of a session follows a record that is longer than the window")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the archive deletes a history that was archived longer than the retention", () => {
  const dir = makeHistoryDir()
  try {
    const clock = 1_700_000_000_000
    const day = 24 * 60 * 60 * 1000
    const store = new HistoryStore({ dir, now: () => clock, archiveKeepDays: 14, maxArchiveBytes: 0 })

    // Two histories that are idle for more than two days: one of them is older than the
    // retention of the archive, the other one is not.
    const ancient = { ...recordOf("ancient", 1, "prompt"), at: clock - 20 * day }
    const recent = { ...recordOf("recent", 1, "prompt"), at: clock - 10 * day }
    writeFileSync(join(dir, "opencode__ancient.jsonl"), `${JSON.stringify(ancient)}\n`, "utf8")
    writeFileSync(join(dir, "opencode__recent.jsonl"), `${JSON.stringify(recent)}\n`, "utf8")

    store.archiveIdle()

    assert.ok(!existsSync(join(dir, "archive", "opencode__ancient.jsonl")), "the history older than the retention is deleted")
    assert.ok(existsSync(join(dir, "archive", "opencode__recent.jsonl")), "the history within the retention stays in the archive")
    assert.ok(!existsSync(join(dir, "opencode__ancient.jsonl")), "the deleted history left the live directory")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the archive evicts the oldest history when the archive grows over its byte cap", () => {
  const dir = makeHistoryDir()
  try {
    const clock = 1_700_000_000_000
    const day = 24 * 60 * 60 * 1000
    // A history of a session that received a lot of text, followed by a line that a crash
    // left behind: the record of the session still decides when the history was alive.
    const historyOf = (session: string, at: number): string =>
      `${JSON.stringify({ ...recordOf(session, 1, "prompt"), at })}\n${"x".repeat(300)}\n`
    const oldest = historyOf("oldest", clock - 6 * day)
    const middle = historyOf("middle", clock - 5 * day)
    const newest = historyOf("newest", clock - 4 * day)
    // The cap holds the two newer histories, but not the third.
    const cap = Buffer.byteLength(oldest) + Buffer.byteLength(middle) + 10
    const store = new HistoryStore({ dir, now: () => clock, archiveKeepDays: 0, maxArchiveBytes: cap })

    writeFileSync(join(dir, "opencode__oldest.jsonl"), oldest, "utf8")
    writeFileSync(join(dir, "opencode__middle.jsonl"), middle, "utf8")
    writeFileSync(join(dir, "opencode__newest.jsonl"), newest, "utf8")

    store.archiveIdle()

    assert.ok(!existsSync(join(dir, "opencode__oldest.jsonl")), "the oldest history left the live directory")
    assert.ok(!existsSync(join(dir, "archive", "opencode__oldest.jsonl")), "the oldest history was archived and then evicted")
    assert.ok(existsSync(join(dir, "archive", "opencode__middle.jsonl")), "the second oldest history survives the cap")
    assert.ok(existsSync(join(dir, "archive", "opencode__newest.jsonl")), "the newest history survives the cap")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a store without limits of its own keeps the archive for 30 days and up to 2 GB", () => {
  const day = 24 * 60 * 60 * 1000
  const gigabyte = 1024 ** 3
  const clock = 1_700_000_000_000
  const survivorsOf = (histories: ReadonlyArray<{ readonly name: string; readonly ageDays: number; readonly bytes: number }>): string[] => {
    const dir = makeHistoryDir()
    try {
      const archive = join(dir, "archive")
      mkdirSync(archive, { recursive: true })
      for (const { name, ageDays, bytes } of histories) {
        const path = join(archive, `opencode__${name}.jsonl`)
        // A sparse file takes no room on the disk; its record stands at the end.
        const line = `\n${JSON.stringify({ ...recordOf(name, 1, "prompt"), at: clock - ageDays * day })}\n`
        writeFileSync(path, "", "utf8")
        truncateSync(path, Math.max(0, bytes - Buffer.byteLength(line)))
        appendFileSync(path, line, "utf8")
      }
      new HistoryStore({ dir, now: () => clock }).archiveIdle()
      return readdirSync(archive).map((file) => file.replace(/^opencode__|\.jsonl$/g, "")).sort()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  assert.deepEqual(
    survivorsOf([{ name: "day30", ageDays: 30, bytes: 0 }, { name: "day31", ageDays: 31, bytes: 0 }]),
    ["day30"],
  )
  assert.deepEqual(
    survivorsOf([{ name: "newer", ageDays: 4, bytes: gigabyte }, { name: "older", ageDays: 5, bytes: gigabyte }]),
    ["newer", "older"],
    "exactly 2 GB stay",
  )
  assert.deepEqual(
    survivorsOf([{ name: "newer", ageDays: 4, bytes: gigabyte }, { name: "older", ageDays: 5, bytes: gigabyte + 1 }]),
    ["newer"],
    "one byte more evicts the oldest history",
  )
})

test("the archive sweeps the idle histories while the service appends", () => {
  const dir = makeHistoryDir()
  try {
    let clock = 1_700_000_000_000
    const day = 24 * 60 * 60 * 1000
    const store = new HistoryStore({ dir, now: () => clock })

    store.append({ ...recordOf("live", 1, "prompt"), at: clock })
    clock += 3 * day
    store.append({ ...recordOf("later", 1, "prompt"), at: clock })

    assert.ok(!existsSync(join(dir, "opencode__live.jsonl")), "the idle history left the live directory")
    assert.ok(existsSync(join(dir, "archive", "opencode__live.jsonl")), "the idle history moved into the archive")
    assert.ok(existsSync(join(dir, "opencode__later.jsonl")), "the history that received a record stays live")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

/** Every file and folder under `dir` with its exact bytes, sorted by relative path. */
function snapshotFolder(dir: string, prefix = ""): Array<[string, string | Buffer]> {
  const entries: Array<[string, string | Buffer]> = []
  for (const dirent of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix ? `${prefix}/${dirent.name}` : dirent.name
    const full = join(dir, dirent.name)
    if (dirent.isDirectory()) {
      entries.push([rel, "dir"])
      entries.push(...snapshotFolder(full, rel))
    } else {
      entries.push([rel, readFileSync(full)])
    }
  }
  return entries
}

test("a store opened for reading runs no archive round and leaves the folder byte for byte the same", () => {
  const dir = makeHistoryDir()
  try {
    const clock = 1_700_000_000_000
    const day = 24 * 60 * 60 * 1000
    const idle = { ...recordOf("idle", 1, "prompt"), at: clock - 3 * day }
    const active = { ...recordOf("active", 1, "prompt"), at: clock }
    const ancient = { ...recordOf("ancient", 1, "prompt"), at: clock - 40 * day }
    writeFileSync(join(dir, "opencode__idle.jsonl"), `${JSON.stringify(idle)}\n`, "utf8")
    writeFileSync(join(dir, "opencode__active.jsonl"), `${JSON.stringify(active)}\n`, "utf8")
    mkdirSync(join(dir, "archive"), { recursive: true })
    writeFileSync(join(dir, "archive", "opencode__ancient.jsonl"), `${JSON.stringify(ancient)}\n`, "utf8")
    const before = snapshotFolder(dir)

    const reader = new HistoryStore({
      dir,
      readOnly: true,
      now: () => clock,
      archiveKeepDays: 14,
      maxArchiveBytes: 1,
    })

    assert.equal(reader.read().length, 2, "the idle history stays readable because no archive round ran")
    assert.equal(reader.summaries().length, 2)
    assert.equal(reader.recentHistories().flatMap((history) => history.read()).length, 2)
    assert.deepEqual(snapshotFolder(dir), before, "the folder is byte for byte the same after reading")

    // A read-only open does not consume the archive cooldown of a writable store on the same folder.
    new HistoryStore({ dir, now: () => clock, archiveKeepDays: 14, maxArchiveBytes: 0 })
    assert.ok(!existsSync(join(dir, "opencode__idle.jsonl")), "a writable store still archives the idle history")
    assert.ok(existsSync(join(dir, "archive", "opencode__idle.jsonl")))
    assert.ok(!existsSync(join(dir, "archive", "opencode__ancient.jsonl")), "a writable store still prunes expired archives")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a store opened for reading refuses writes, archival, and subscriptions without creating files", () => {
  const root = makeHistoryDir()
  const missing = join(root, "missing")
  try {
    const reader = new HistoryStore({ dir: missing, readOnly: true })

    assert.deepEqual(reader.read(), [])
    assert.deepEqual(reader.summaries(), [])
    assert.deepEqual(reader.recentHistories(), [])
    assert.equal(existsSync(missing), false, "opening and reading a missing folder creates nothing")

    assert.throws(() => reader.append(recordOf("s1", 1, "prompt")), /REFUSED:.*read-only/)
    assert.throws(() => reader.archiveIdle(), /REFUSED:.*read-only/)
    assert.throws(() => reader.subscribe(() => undefined), /REFUSED:.*read-only/)
    assert.throws(() => reader.poll(), /REFUSED:.*read-only/)
    assert.equal(existsSync(missing), false, "refused calls leave the missing folder uncreated")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("recentHistories orders newest first and the trace keeps its early stop through the store", () => {
  const dir = makeHistoryDir()
  try {
    const now = 1_700_000_010_000
    const delivery = (id: string) => ({
      id,
      form: "full" as const,
      reason: "activation" as const,
      tokens: 10,
      text: "THE FULL TEXT",
    })
    const newerPath = join(dir, "opencode__newer.jsonl")
    const olderPath = join(dir, "opencode__older.jsonl")
    writeFileSync(
      newerPath,
      [
        JSON.stringify({ ...recordOf("newer", 1, "prompt"), at: now - 100, deliveries: [delivery("first")] }),
        JSON.stringify({ ...recordOf("newer", 2, "prompt"), at: now, deliveries: [delivery("second")] }),
      ].join("\n") + "\n",
      "utf8",
    )
    // An artificially newer record timestamp inside an older-mtime file can only surface if the
    // older file is actually opened and read, proving whether the early stop fired.
    writeFileSync(
      olderPath,
      `${JSON.stringify({ ...recordOf("older", 1, "prompt"), at: now + 1000, deliveries: [delivery("sentinel")] })}\n`,
      "utf8",
    )
    utimesSync(newerPath, new Date(now), new Date(now))
    utimesSync(olderPath, new Date(now - 5000), new Date(now - 5000))
    const before = snapshotFolder(dir)

    const reader = new HistoryStore({ dir, readOnly: true })
    const histories = reader.recentHistories()
    assert.equal(histories.length, 2)
    assert.ok(histories[0]!.changedAt > histories[1]!.changedAt, "histories are ordered newest first")
    assert.deepEqual(histories[1]!.read({ session: "newer" }), [])
    assert.equal(histories[0]!.read()[0]?.deliveries[0]?.text, undefined, "instruction text is omitted by default")
    assert.equal(histories[0]!.read({ includeText: true })[0]?.deliveries[0]?.text, "THE FULL TEXT")

    const stopped = readHistoryTrace(dir, { tail: 2 })
    assert.deepEqual(
      stopped?.map((entry) => entry.ruleId),
      ["first", "second"],
      "early stop skips files whose mtime is older than the oldest kept entry",
    )

    const continued = readHistoryTrace(dir, { tail: 3 })
    assert.deepEqual(
      continued?.map((entry) => entry.ruleId),
      ["first", "second", "sentinel"],
      "when the tail needs more entries, older files are read",
    )

    const filtered = readHistoryTrace(dir, { session: "older", tail: 2 })
    assert.deepEqual(
      filtered?.map((entry) => entry.ruleId),
      ["sentinel"],
    )
    assert.deepEqual(snapshotFolder(dir), before, "tracing leaves the folder byte for byte the same")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a read-only store tolerates a history file archived between listing and reading", () => {
  const dir = makeHistoryDir()
  try {
    const file = join(dir, "opencode__s1.jsonl")
    writeFileSync(file, `${JSON.stringify(recordOf("s1", 1, "prompt"))}\n`, "utf8")
    const reader = new HistoryStore({ dir, readOnly: true })
    const [handle] = reader.recentHistories()
    assert.ok(handle)

    unlinkSync(file)

    assert.deepEqual(handle.read(), [])
    assert.deepEqual(handle.read({ session: "s1" }), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
