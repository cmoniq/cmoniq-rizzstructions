import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { emptyScopes, HistoryStore, type InjectionStepRecord } from "../src/index.js"

/**
 * The store of the history: one file per session, appended to and never rewritten.
 *
 * The store is the memory of the service: a view that reads a session that is gone reads the
 * same record as a view that watches it live.
 */

/** A directory for the history of the tests. */
function makeHistoryDir(): string {
  return mkdtempSync(join(tmpdir(), "rizz-history-store-"))
}

/** A record of a step, with the fields the store cares about. */
function recordOf(session: string, step: number, moment: string): InjectionStepRecord {
  return {
    seq: 0,
    at: Date.now(),
    program: "opencode",
    session,
    step,
    moment,
    scopes: emptyScopes(),
    activePrompts: [],
    transitions: [],
    deliveries: [],
  }
}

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

test("the archive deletes files older than archive retention and caps archive bytes oldest-first", () => {
  const dir = makeHistoryDir()
  try {
    let clock = 1_700_000_000_000
    const day = 24 * 60 * 60 * 1000
    const store = new HistoryStore({
      dir,
      now: () => clock,
      archiveKeepDays: 14,
      maxArchiveBytes: 500,
    })

    // Seed three histories at different times so all three move into archive/ after 2 days.
    const ancient = { ...recordOf("ancient", 1, "prompt"), at: clock - 20 * day }
    const oldBig = { ...recordOf("old-big", 1, "prompt"), at: clock - 5 * day }
    const recentBig = { ...recordOf("recent-big", 1, "prompt"), at: clock - 3 * day }
    writeFileSync(join(dir, "opencode__ancient.jsonl"), `${JSON.stringify(ancient)}\n`, "utf8")
    writeFileSync(join(dir, "opencode__old-big.jsonl"), `${JSON.stringify(oldBig)}\n${"x".repeat(300)}\n`, "utf8")
    writeFileSync(join(dir, "opencode__recent-big.jsonl"), `${JSON.stringify(recentBig)}\n`, "utf8")

    store.archiveIdle()

    assert.ok(!existsSync(join(dir, "archive", "opencode__ancient.jsonl")), "archived file older than 14 days is deleted")
    assert.ok(!existsSync(join(dir, "archive", "opencode__old-big.jsonl")), "oldest archived file over byte cap is evicted")
    assert.ok(existsSync(join(dir, "archive", "opencode__recent-big.jsonl")), "newest archived file within cap survives")

    // Long-running daemon also archives idle sessions during append() once the interval elapses.
    store.append({ ...recordOf("live", 1, "prompt"), at: clock })
    clock += 3 * day
    store.append({ ...recordOf("later", 1, "prompt"), at: clock })
    assert.ok(!existsSync(join(dir, "opencode__live.jsonl")), "idle live history archived during append()")
    assert.ok(existsSync(join(dir, "archive", "opencode__live.jsonl")), "archived live history moved into archive/")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
