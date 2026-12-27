import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { startRizzstructionsService, type TargetRegistry } from "../src/index.js"
import { FOCUS_STATE_NAMESPACE } from "../src/core/focus.js"
import { ContractStore } from "../src/service/contract-store.js"
import { ServiceSessions } from "../src/service/sessions.js"
import { FocusedSession, runSession, type PublishedContract, type TestPlaybook } from "./focused-session.js"

/**
 * The open requests of a session outlive a compaction and a restart of the service.
 *
 * The summary of a compaction drops what the agent works on, and a service that starts again holds
 * nothing in its memory. In both cases the session goes on, so the agent needs its open requests.
 */

const REGISTRY: TargetRegistry = { general: { description: "The rules that hold everywhere." }, skills: {}, targets: {}, domains: {} }
const PLAYBOOK: TestPlaybook = { registry: REGISTRY, ruleFolders: [], skillFolders: {}, hasRattorney: true }
const inSession = (run: (session: FocusedSession) => Promise<void>) => runSession(PLAYBOOK, undefined, run)

/** The contract of a session with one open request, the way rattorney publishes it. */
const withOpenRequest = (phase: string): PublishedContract => ({
  phase,
  isChatOnly: false,
  requests: [],
  activeRequests: [{ meaning: "Repair the heartbeat", expectedResult: "the test of the heartbeat passes", phase: "working" }],
  settled: [],
})

const summarize = (session: FocusedSession) => session.hookMessage("PreCompact", { trigger: "auto" })
const continueAfterSummary = (session: FocusedSession) => session.hookMessage("SessionStart", { source: "compact", cwd: "/work" })

/** Every state that the newest message of a session can have in rattorney. */
const STATES_OF_THE_NEWEST_MESSAGE = [
  "reading", "working", "unvalidated", "validated", "reported", "blocked", "question", "accepted", "superseded", "complete",
]

test("a compaction brings the open requests back, whatever the newest message waits for", async () => {
  await inSession(async (session) => {
    for (const state of STATES_OF_THE_NEWEST_MESSAGE) {
      await session.publishContract(withOpenRequest(state))
      const message = await continueAfterSummary(session)
      assert.match(message, /Repair the heartbeat → expected: the test of the heartbeat passes/, `the newest message is in the state ${state}`)
    }
  })
})

test("a compaction brings no list of requests when none is open", async () => {
  await inSession(async (session) => {
    await session.publishContract({ ...withOpenRequest("reading"), activeRequests: [] })
    assert.doesNotMatch(await continueAfterSummary(session), /ACTIVE REQUESTS CARD/)
  })
})

test("a session that has only a focus goes through a compaction without a list of requests", async () => {
  await inSession(async (session) => {
    await session.focusOn("skill:none")
    const message = await continueAfterSummary(session)
    assert.doesNotMatch(message, /ACTIVE REQUESTS CARD/)
    assert.doesNotMatch(message, /missing|failed/i)
  })
})

test("the summary of a compaction still names the open requests after a restart of the service", async () => {
  await inSession(async (session) => {
    await session.publishContract(withOpenRequest("working"))
    await session.restart()
    assert.match(await summarize(session), /- the active requests: Repair the heartbeat \(working\)/)
    assert.match(await continueAfterSummary(session), /Repair the heartbeat → expected/)
  })
})

test("after a restart of the service only the files that the session changes from then on are new", async () => {
  await inSession(async (session) => {
    const edit = (path: string) => session.hookMessage("PostToolUse", { tool_name: "Edit", tool_input: { file_path: path }, tool_response: "ok" })
    const known = ["src/heartbeat.ts", "test/heartbeat.test.ts"]
    // One message for each file: a message that names both again would be a new text after the restart.
    for (const count of [1, 2]) {
      await session.publishContract({ ...withOpenRequest("working"), paths: known.slice(0, count) })
      assert.match(await edit(known[count - 1]!), /newly modified/)
    }
    await session.restart()
    assert.doesNotMatch(await edit(known[0]!), /newly modified/)
    await session.publishContract({ paths: [...known, "docs/heartbeat.md"] })
    const message = await edit("docs/heartbeat.md")
    assert.match(message, /newly modified file\(s\): docs\/heartbeat\.md\./)
  })
})

/** A folder for the files of a service, removed after the test. */
async function inFolder(run: (folder: string) => Promise<void> | void): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), "rizz-contracts-"))
  try {
    writeFileSync(join(folder, "targets.json"), JSON.stringify(REGISTRY))
    await run(folder)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

const SESSION = { program: "claude-code", session: "ses-1" }

test("a restarted service answers with the contract before the first event of the session", async () => {
  // rattorney reads the contract back before it publishes a new focus: an empty answer would make
  // it publish the focus alone, and the open requests would be gone.
  await inFolder((folder) => {
    const start = () => new ServiceSessions({ configDir: folder, contractFile: join(folder, "contracts.json"), env: { HOME: folder } })
    start().publish({ ...SESSION, namespace: "contract", value: withOpenRequest("working") })
    assert.deepEqual(start().stateOf(SESSION, "contract"), withOpenRequest("working"))
    assert.equal(start().stateOf(SESSION, "target"), undefined)
    assert.equal(start().stateOf({ ...SESSION, program: "codex" }, "contract"), undefined, "a session of another program is another session")
  })
})

test("a session keeps its focus over a restart of the service", async () => {
  await inFolder(async (folder) => {
    const start = () => new ServiceSessions({ configDir: folder, contractFile: join(folder, "contracts.json"), env: { HOME: folder } })
    const focus = { abilities: ["skill:none"] }
    start().publish({ ...SESSION, namespace: "contract", value: { ...withOpenRequest("working"), focus } })
    const restarted = start()
    await restarted.evaluate({ ...SESSION, moments: ["prompt"] })
    assert.deepEqual(restarted.stateOf(SESSION, FOCUS_STATE_NAMESPACE), focus)
  })
})

test("the service of the machine keeps the contracts in its state directory, for the user alone", async () => {
  await inFolder(async (folder) => {
    const service = await startRizzstructionsService({ configDir: folder, port: 0, env: { HOME: folder, RIZZSTRUCTIONS_STATE_DIR: folder } })
    try {
      const body = JSON.stringify({ ...SESSION, namespace: "contract", value: withOpenRequest("working") })
      const answer = await fetch(`${service.url}/state`, { method: "POST", headers: { "content-type": "application/json" }, body })
      assert.equal(answer.status, 200)
    } finally {
      await service.close()
    }
    const file = join(folder, "contracts.json")
    assert.match(readFileSync(file, "utf8"), /Repair the heartbeat/)
    assert.equal(statSync(file).mode & 0o777, 0o600)
  })
})

test("a session that ended leaves no contract behind", async () => {
  await inFolder(async (folder) => {
    const contractFile = join(folder, "contracts.json")
    const service = new ServiceSessions({ configDir: folder, contractFile, env: { HOME: folder } })
    service.publish({ ...SESSION, namespace: "contract", value: withOpenRequest("working") })
    assert.equal(service.sessionCount(), 1)
    assert.deepEqual(service.liveSessions(), [SESSION])
    await service.evaluate({ ...SESSION, moments: ["session-deleted"] })
    assert.equal(service.stateOf(SESSION, "contract"), undefined)
    assert.equal(service.sessionCount(), 0)
    assert.deepEqual(service.liveSessions(), [])
    assert.doesNotMatch(readFileSync(contractFile, "utf8"), /Repair the heartbeat/)
  })
})

test("a contract is kept for two days after its last publication", async () => {
  await inFolder((folder) => {
    const file = join(folder, "contracts.json")
    const day = 24 * 60 * 60 * 1000
    const published = Date.UTC(2026, 11, 26)
    const storeAt = (now: number) => new ContractStore(file, () => now)
    storeAt(published).keep("claude-code/ses-1", withOpenRequest("working"))
    assert.deepEqual(storeAt(published + 2 * day).of("claude-code/ses-1"), withOpenRequest("working"))
    assert.equal(storeAt(published + 2 * day + 1).of("claude-code/ses-1"), undefined)
    // The next publication of any session takes the old one out of the file too.
    storeAt(published + 3 * day).keep("claude-code/ses-2", withOpenRequest("working"))
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, "utf8"))), ["claude-code/ses-2"])
  })
})

test("a damaged file of the contracts does not keep the service from starting", async () => {
  await inFolder((folder) => {
    const file = join(folder, "contracts.json")
    for (const damaged of ["", "{", "[]", "null", '{"claude-code/ses-1":null}', '{"claude-code/ses-1":{"value":1}}']) {
      writeFileSync(file, damaged)
      const store = new ContractStore(file)
      assert.equal(store.of("claude-code/ses-1"), undefined, `the file holds ${damaged || "nothing"}`)
      store.keep("claude-code/ses-1", withOpenRequest("working"))
      assert.deepEqual(new ContractStore(file).of("claude-code/ses-1"), withOpenRequest("working"))
    }
  })
})
