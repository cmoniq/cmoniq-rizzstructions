import test from "node:test"
import assert from "node:assert/strict"
import {
  RizzstructionsEngine,
  createOfflineModeInstruction,
  renderOfflineModeInstruction,
  type DeliverySink,
} from "../src/index.js"
/**
 * Proves TST-RIZ-020 — the system requirements whose proof this suite carries.
 */


test("offline-mode conditional instruction stays silent while the board is online and fires transparently when offline", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", [createOfflineModeInstruction()])
  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (text) => void pushed.push(text) }

  // Online: absent or false -> zero injections.
  engine.setState("ses-1", "contract", { phase: "working" })
  engine.noteUserPrompt("ses-1")
  await engine.evaluate("ses-1", "prompt", {}, sink)
  assert.equal(pushed.length, 0)

  engine.setState("ses-1", "contract", { phase: "validated", offline: false })
  engine.noteUserPrompt("ses-1")
  await engine.evaluate("ses-1", "prompt", {}, sink)
  assert.equal(pushed.length, 0)

  // Board becomes unreachable -> conditional instruction fires across working, validated, and post-commit accepted phases.
  for (const phase of ["working", "validated", "accepted"]) {
    pushed.length = 0
    engine.setState("ses-1", "contract", { phase, offline: true })
    engine.noteUserPrompt("ses-1")
    await engine.evaluate("ses-1", "prompt", {}, sink)
    assert.equal(pushed.length, 1, `expected offline conditional instruction during phase=${phase}`)
    assert.match(pushed[0]!, /CLEAN — safe to close session/)
    assert.match(pushed[0]!, /rattorney land --local/)
    assert.match(pushed[0]!, /single-line notice/)
    assert.match(pushed[0]!, /Do not probe board ports/)
  }

  // Board answers again -> conditional instruction withdraws immediately.
  pushed.length = 0
  engine.setState("ses-1", "contract", { phase: "accepted" })
  engine.noteUserPrompt("ses-1")
  await engine.evaluate("ses-1", "prompt", {}, sink)
  assert.equal(pushed.length, 0)
  assert.equal(renderOfflineModeInstruction(undefined), undefined)
  assert.equal(renderOfflineModeInstruction({ offline: false }), undefined)
})
