import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { RizzstructionsEngine } from "../src/index.js"
import { SessionMemory } from "../src/service/session-memory.js"
import { pruneStaleSessionStates, writeSessionState } from "../src/tools/session-state.js"
import { publishStatus, statusDir } from "../src/tools/harness-status.js"

/** The file that remembers a session over a restart of the service (SRQ-RIZ-012). */

const KEY = "claude-code/ses-1"
const DAY = 24 * 60 * 60 * 1000

/** Run a test in a folder of its own. */
function inFolder(run: (folder: string) => void): void {
  const folder = mkdtempSync(join(tmpdir(), "rizz-memory-"))
  try {
    run(folder)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/** Write down a session that called one usage manual, and name its file. */
function keepSession(folder: string, now = Date.now()): string {
  const engine = new RizzstructionsEngine()
  engine.noteUserPrompt(KEY)
  const memory = new SessionMemory(folder, () => now)
  memory.calledManuals.set(KEY, new Set(["billing"]))
  memory.keep(engine, KEY)
  const files = readdirSync(folder)
  assert.equal(files.length, 1, "a session has one file")
  const file = join(folder, files[0]!)
  // The clock of the files runs apart from the one of the test.
  utimesSync(file, now / 1000, now / 1000)
  return file
}

test("a session goes on with its counters and its manuals", () =>
  inFolder((folder) => {
    keepSession(folder)
    const engine = new RizzstructionsEngine()
    const memory = new SessionMemory(folder)
    memory.recall(engine, KEY)
    assert.equal(engine.turnOf(KEY), 1)
    assert.deepEqual([...memory.calledManuals.get(KEY)!], ["billing"])
    assert.equal(memory.holds("codex/ses-1"), false, "a session of another program is another session")
  }))

test("a session goes on with everything that the service noted about it", () =>
  inFolder((folder) => {
    const seenChains = ["chain:surfaced-links", ["src/invoice.ts"]] as const
    const before = new RizzstructionsEngine()
    before.importSessions([{ sessionID: KEY, createdAt: 1, turn: 2, toolCalls: 3, steps: 5, state: [], notes: [seenChains], rules: [] }])
    const kept = new SessionMemory(folder)
    kept.recentPaths.set(KEY, ["src/invoice.ts"])
    kept.reported.set(KEY, new Set(["model-unavailable"]))
    kept.joinedSkills.set(KEY, new Set(["plan-work"]))
    kept.advisedTargets.set(KEY, "claude/general")
    kept.pendingCompaction.add(KEY)
    kept.keep(before, KEY)

    const after = new RizzstructionsEngine()
    const recalled = new SessionMemory(folder)
    recalled.recall(after, KEY)
    assert.deepEqual(after.exportSessions(), before.exportSessions())
    assert.deepEqual(recalled.recentPaths, kept.recentPaths)
    assert.deepEqual(recalled.reported, kept.reported)
    assert.deepEqual(recalled.joinedSkills, kept.joinedSkills)
    assert.deepEqual(recalled.advisedTargets, kept.advisedTargets)
    assert.deepEqual(recalled.pendingCompaction, kept.pendingCompaction)
  }))

test("a session is remembered for two days after its last event", () =>
  inFolder((folder) => {
    const lastEvent = Date.UTC(2026, 11, 26)
    keepSession(folder, lastEvent)
    const holdsAt = (now: number) => new SessionMemory(folder, () => now).holds(KEY)
    assert.equal(holdsAt(lastEvent + 2 * DAY), true)
    let now = lastEvent + 2 * DAY
    const running = new SessionMemory(folder, () => now)
    now += 1
    assert.equal(running.holds(KEY), false, "the file grew old while the service ran")
    new SessionMemory(folder, () => lastEvent + 3 * DAY)
    assert.deepEqual(readdirSync(folder), [], "the next start of the service removes the file")
  }))

test("nobody else on the machine reads the file", () =>
  inFolder((folder) => assert.equal(statSync(keepSession(folder)).mode & 0o777, 0o600)))

test("a file that is damaged, or that belongs to another session or another build, is not recalled", () =>
  inFolder((folder) => {
    const file = keepSession(folder)
    const kept = JSON.parse(readFileSync(file, "utf8"))
    const foreign = [
      { ...kept, schema: kept.schema + 1 },
      { ...kept, runtime: { ...kept.runtime, sessionID: "claude-code/ses-2" } },
    ].map((content) => JSON.stringify(content))
    for (const content of ["", "{", "null", "[]", "{}", ...foreign]) {
      writeFileSync(file, content)
      assert.equal(new SessionMemory(folder).holds(KEY), false, content.slice(0, 60) || "an empty file")
    }
    writeFileSync(file, JSON.stringify(kept))
    assert.equal(new SessionMemory(folder).holds(KEY), true)
  }))

test("a session that is forgotten leaves no file behind", () =>
  inFolder((folder) => {
    keepSession(folder)
    new SessionMemory(folder).forget(KEY)
    assert.deepEqual(readdirSync(folder), [])
  }))

test("something that cannot be removed does not keep the service from starting", () =>
  inFolder((folder) => {
    const stuck = join(folder, "stuck.json")
    mkdirSync(stuck)
    utimesSync(stuck, 0, 0)
    assert.doesNotThrow(() => new SessionMemory(folder))
  }))

test("without a directory the memory writes nothing and holds nothing", () => {
  const memory = new SessionMemory(undefined)
  const engine = new RizzstructionsEngine()
  engine.noteUserPrompt(KEY)
  memory.keep(engine, KEY)
  assert.equal(memory.holds(KEY), false)
})

test("per-IDE session-state and harness-status writers prune idle files older than 7 days", () =>
  inFolder((folder) => {
    const env = { XDG_STATE_HOME: folder } as NodeJS.ProcessEnv
    const oldSec = (Date.now() - 10 * DAY) / 1000

    // Per-IDE session state
    const ideDir = join(folder, "rizzstructions", "antigravity")
    mkdirSync(ideDir, { recursive: true })
    const staleState = join(ideDir, "ses-stale.json")
    writeFileSync(staleState, "{}", "utf8")
    utimesSync(staleState, oldSec, oldSec)
    writeSessionState(
      "antigravity",
      "ses-fresh",
      {
        turnKey: "t1",
        prompt: "hi",
        cwd: folder,
        injected: [],
        counts: {},
        told: [],
        waiting: [],
        arriving: [],
        missedCompaction: false,
        hasNonProgramPrompt: true,
        ignoredPromptIds: [],
      },
      env,
    )
    assert.equal(existsSync(staleState), false, "stale IDE session state is pruned")
    assert.equal(existsSync(join(ideDir, "ses-fresh.json")), true, "fresh IDE session state is preserved")
    assert.equal(pruneStaleSessionStates(ideDir), 0, "subsequent sweep within interval is throttled")

    // OpenCode harness status
    const hDir = statusDir(env)
    mkdirSync(hDir, { recursive: true })
    const staleStatus = join(hDir, "ses-old-status.json")
    writeFileSync(staleStatus, '{"prompts":[],"updated":0}', "utf8")
    utimesSync(staleStatus, oldSec, oldSec)
    publishStatus("ses-live-status", { prompts: [] }, env)
    assert.equal(existsSync(staleStatus), false, "stale harness status file is pruned")
    assert.equal(existsSync(join(hDir, "ses-live-status.json")), true, "fresh harness status file is preserved")
  }))
