/**
 * The layers of the identification of the work.
 *
 * Layer 1 scores the work against the signals of every project handbook, layer 2 asks the model
 * when the signals do not decide.
 */
import test from "node:test"
import assert from "node:assert/strict"
import {
  extractAllTargetSignals,
  parseLlmClassification,
  scoreDeterministicTargets,
  synthesizeTargetDescription,
} from "../src/index.js"
import { SAMPLE_REGISTRY } from "./target-registry-double.js"

test("Layer 1 auto-extraction + deterministic scoring resolves repo/path/host/2+kw without LLM", () => {
  const signals = extractAllTargetSignals(SAMPLE_REGISTRY)
  assert.equal(signals.get("portal")?.hosts.includes("tracker.example.invalid"), true)
  assert.equal(signals.get("board")?.hosts.includes("192.0.2.10"), true)

  // Host IP -> deterministic win
  const byHost = scoreDeterministicTargets({ text: "Check docker on 192.0.2.10" }, signals)
  assert.equal(byHost.winner?.target, "board")
  assert.equal(byHost.winner?.layer, "deterministic")

  // File path -> deterministic win
  const byPath = scoreDeterministicTargets(
    { paths: ["/workspace/projects/portal-app/src/App.java"] },
    signals,
  )
  assert.equal(byPath.winner?.target, "portal")

  // Single keyword alone -> hint only (does NOT hijack session)
  const singleKw = scoreDeterministicTargets({ text: "check redmine" }, signals)
  assert.equal(singleKw.winner, undefined)
  assert.equal(singleKw.scores[0]?.id, "portal")

  // 2 keywords -> deterministic win
  const twoKw = scoreDeterministicTargets({ text: "open the portal redmine ticket" }, signals)
  assert.equal(twoKw.winner?.target, "portal")

  // Description synthesis includes Layer 1 signals
  const desc = synthesizeTargetDescription("board", SAMPLE_REGISTRY.targets!.board, signals.get("board")!)
  assert.match(desc, /repos: homelab-host-docker/)
  assert.match(desc, /hosts: 192\.0\.2\.10/)
})

test("Layer 2 LLM parser handles structured JSON and legacy 2-line format", () => {
  const ids = ["board", "portal"]
  const jsonRes = parseLlmClassification('{"target":"portal","confidence":0.91,"phrase":"portal spec review"}', ids)
  assert.equal(jsonRes.target, "portal")
  assert.equal(jsonRes.confidence, 0.91)
  assert.equal(jsonRes.phrase, "portal spec review")

  const legacyRes = parseLlmClassification("board\nboard config edited", ids)
  assert.equal(legacyRes.target, "board")
  assert.equal(legacyRes.phrase, "board config edited")

  const unmatchedRes = parseLlmClassification('{"target":"mars","confidence":0.8}', ids)
  assert.equal(unmatchedRes.unmatched, true)
  assert.equal(unmatchedRes.target, "general")
})
