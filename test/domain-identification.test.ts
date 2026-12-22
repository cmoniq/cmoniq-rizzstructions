/**
 * The craft domains the model names.
 *
 * The model may name a domain when the work is about it, even when the words of the request
 * carry none of the hints of the domain.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { said } from "./service-harness.js"
import { LLM_REGISTRY, llmAnswerWith, startHarness, stop } from "./domain-harness.js"

test("the domain the model names in its first answer joins the session", async () => {
  const h = await startHarness(LLM_REGISTRY, llmAnswerWith([{ id: "web-design", confidence: 0.9 }]))
  try {
    await h.say("the cockpit of the reqcoon web ui")

    assert.deepEqual(h.status.get("s1").target.domains, [{ id: "web-design", source: "llm" }])
    assert.match(said(h.transcript), /# Web design rules/)
  } finally { await stop(h) }
})

test("the domain the model names joins beside the identified project handbook", async () => {
  const h = await startHarness(LLM_REGISTRY, llmAnswerWith([{ id: "web-design", confidence: 0.9 }], "noble"))
  try {
    await h.say("the cockpit of the reqcoon web ui")

    const domains = h.status.get("s1").target.domains
    assert.ok(
      domains.some((d: { id: string; source: string }) => d.id === "web-design" && d.source === "llm"),
      "the domain the model named did not join the session",
    )
    assert.match(said(h.transcript), /# Web design rules/)
    assert.equal(h.status.get("s1").target.id, "noble")

    const snapshot = (await h.service.stateOf<any>("s1", "target")) ?? {}
    const named = snapshot.activeDomains.find((d: { id: string }) => d.id === "web-design")
    assert.equal(named?.source, "llm")
  } finally { await stop(h) }
})

test("a domain the model names below the threshold stays off", async () => {
  const h = await startHarness(LLM_REGISTRY, llmAnswerWith([{ id: "web-design", confidence: 0.5 }]))
  try {
    await h.say("the cockpit of the reqcoon web ui")

    assert.deepEqual(h.status.get("s1").target.domains, [])
    assert.doesNotMatch(said(h.transcript), /# Web design rules/)
  } finally { await stop(h) }
})

test("a domain without hints stays off even when the model names it with full confidence", async () => {
  const h = await startHarness(LLM_REGISTRY, llmAnswerWith([{ id: "silent", confidence: 1 }]))
  try {
    await h.say("the cockpit of the reqcoon web ui")

    assert.deepEqual(h.status.get("s1").target.domains, [])
    assert.doesNotMatch(said(h.transcript), /# Silent rules/)
  } finally { await stop(h) }
})
