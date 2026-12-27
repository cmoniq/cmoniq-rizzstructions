import test from "node:test"
import assert from "node:assert/strict"
import {
  BOARD_HEALTH_CHECK_COMMAND,
  DEFAULT_MIN_OUTAGE_MS,
  RizzstructionsEngine,
  createOfflineModeInstruction,
  renderOfflineModeInstruction,
  renderOfflineRecoveryInstruction,
  type DeliverySink,
} from "../src/index.js"
/**
 * Proves TST-RIZ-020 — the system requirements whose proof this suite carries.
 */

test("an outage of a few seconds injects no offline instruction and clears quietly on recovery", async () => {
  let now = Date.parse("2026-12-22T12:00:00.000Z")
  const engine = new RizzstructionsEngine({ now: () => now })
  engine.replaceOwnerRules("request-contract", [createOfflineModeInstruction()])
  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (text) => void pushed.push(text) }

  // Online: zero injections.
  engine.setState("ses-brief", "contract", { phase: "working" })
  engine.noteUserPrompt("ses-brief")
  await engine.evaluate("ses-brief", "prompt", {}, sink)
  assert.equal(pushed.length, 0)

  // Board briefly offline for 5 seconds (explicit offlineSince) -> still silent.
  const blipStart = new Date(now).toISOString()
  now += 5_000
  engine.setState("ses-brief", "contract", { phase: "working", offline: true, offlineSince: blipStart })
  engine.noteUserPrompt("ses-brief")
  await engine.evaluate("ses-brief", "prompt", {}, sink)
  assert.equal(pushed.length, 0, "a 5-second outage must inject no offline instruction")

  // Still under DEFAULT_MIN_OUTAGE_MS (20 s total) -> still silent.
  now += 15_000
  engine.noteUserPrompt("ses-brief")
  await engine.evaluate("ses-brief", "prompt", {}, sink)
  assert.equal(pushed.length, 0)

  // Recovers before threshold was ever crossed -> no recovery notice needed either.
  now += 5_000
  engine.setState("ses-brief", "contract", { phase: "working", offline: false })
  engine.noteUserPrompt("ses-brief")
  await engine.evaluate("ses-brief", "prompt", {}, sink)
  assert.equal(pushed.length, 0)
})

test("a sustained outage injects offline guidance naming since when and how to check, and recovery announces on the next prompt", async () => {
  let now = Date.parse("2026-12-22T12:00:00.000Z")
  const outageStart = new Date(now).toISOString()
  const engine = new RizzstructionsEngine({ now: () => now })
  engine.replaceOwnerRules("request-contract", [createOfflineModeInstruction()])
  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (text) => void pushed.push(text) }

  // Past the sustained-outage threshold the guidance fires in every phase: in full first, and with
  // every later message in its nudge form, because the context holds the full one.
  now += DEFAULT_MIN_OUTAGE_MS + 5_000
  for (const [index, phase] of ["working", "validated", "accepted"].entries()) {
    pushed.length = 0
    engine.setState("ses-real", "contract", { phase, offline: true, offlineSince: outageStart })
    engine.noteUserPrompt("ses-real")
    await engine.evaluate("ses-real", "prompt", {}, sink)
    assert.equal(pushed.length, 1, `expected offline conditional instruction during phase=${phase}`)
    assert.match(pushed[0]!, /rattorney land/)
    assert.doesNotMatch(pushed[0]!, /rattorney land --local/)
    if (index === 0) {
      assert.match(pushed[0]!, /local SQLite/)
      assert.match(pushed[0]!, /rattorney worktree create <next> --from <current-branch>/)
      assert.match(pushed[0]!, /single-line notice/)
    } else {
      assert.match(pushed[0]!, /^Offline mode \(down since [^\n]+$/, "one line is enough while the context holds the guidance")
    }
    assert.ok(pushed[0]!.includes(outageStart), "instruction must name since when the board is down")
    assert.ok(pushed[0]!.includes(BOARD_HEALTH_CHECK_COMMAND), "instruction must name how to check the board")
  }

  // Board answers again -> the VERY NEXT prompt announces recovery once.
  pushed.length = 0
  now += 10_000
  engine.setState("ses-real", "contract", { phase: "accepted" })
  engine.noteUserPrompt("ses-real")
  await engine.evaluate("ses-real", "prompt", {}, sink)
  assert.equal(pushed.length, 1, "first prompt after outage must tell the agent the board answers again")
  assert.match(pushed[0]!, /The board answers again/)
  assert.ok(pushed[0]!.includes(outageStart), "recovery notice names the outage that ended")
  assert.ok(pushed[0]!.includes(BOARD_HEALTH_CHECK_COMMAND))

  // Subsequent online prompt pays zero tokens again.
  pushed.length = 0
  now += 10_000
  engine.noteUserPrompt("ses-real")
  await engine.evaluate("ses-real", "prompt", {}, sink)
  assert.equal(pushed.length, 0, "after the one-shot recovery notice, online prompts stay silent")

  assert.equal(renderOfflineModeInstruction(undefined), undefined)
  assert.equal(renderOfflineModeInstruction({ offline: false }), undefined)
  assert.match(renderOfflineRecoveryInstruction(outageStart), /The board answers again/)
})

test("fallback without offlineSince tracks first-seen time on the engine clock", async () => {
  let now = Date.parse("2026-12-22T12:10:00.000Z")
  const firstSeen = new Date(now).toISOString()
  const engine = new RizzstructionsEngine({ now: () => now })
  engine.replaceOwnerRules("request-contract", [createOfflineModeInstruction()])
  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (text) => void pushed.push(text) }

  // First observation without offlineSince: under threshold -> silent.
  engine.setState("ses-fallback", "contract", { phase: "working", offline: true })
  engine.noteUserPrompt("ses-fallback")
  await engine.evaluate("ses-fallback", "prompt", {}, sink)
  assert.equal(pushed.length, 0)

  // Still offline after threshold -> fires naming first-seen timestamp.
  now += DEFAULT_MIN_OUTAGE_MS
  engine.noteUserPrompt("ses-fallback")
  await engine.evaluate("ses-fallback", "prompt", {}, sink)
  assert.equal(pushed.length, 1)
  assert.ok(pushed[0]!.includes(firstSeen))
  assert.ok(pushed[0]!.includes(BOARD_HEALTH_CHECK_COMMAND))
})

test("session.deleted clears per-session offline state without emitting text", async () => {
  let now = Date.parse("2026-12-22T12:20:00.000Z")
  const outageStart = new Date(now).toISOString()
  const sharedRule = createOfflineModeInstruction()
  const engine = new RizzstructionsEngine({ now: () => now })
  engine.replaceOwnerRules("request-contract", [sharedRule])
  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (text) => void pushed.push(text) }

  now += DEFAULT_MIN_OUTAGE_MS + 1_000
  engine.setState("ses-drop", "contract", { phase: "working", offline: true, offlineSince: outageStart })
  engine.noteUserPrompt("ses-drop")
  await engine.evaluate("ses-drop", "prompt", {}, sink)
  assert.equal(pushed.length, 1)

  // Deleting the session emits nothing and forgets its prior outage state in the shared rule closure.
  pushed.length = 0
  await engine.evaluate("ses-drop", "session.deleted", {}, sink)
  assert.equal(pushed.length, 0)

  // A fresh session with the same id while online must not receive a stale recovery notice.
  const freshEngine = new RizzstructionsEngine({ now: () => now })
  freshEngine.replaceOwnerRules("request-contract", [sharedRule])
  freshEngine.setState("ses-drop", "contract", { phase: "working", offline: false })
  freshEngine.noteUserPrompt("ses-drop")
  await freshEngine.evaluate("ses-drop", "prompt", {}, sink)
  assert.equal(pushed.length, 0, "deleted session state must not leak a stale recovery notice into a new session")
})
