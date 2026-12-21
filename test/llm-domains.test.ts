import test from "node:test"
import assert from "node:assert/strict"
import { buildLlmClassifierPrompt, parseLlmClassification } from "../src/classifier/llm-classifier.js"
/**
 * Proves TST-RIZ-011 — the system requirements whose proof this suite carries.
 */


test("buildLlmClassifierPrompt includes domain catalogue and domains schema when supplied", () => {
  const prompt = buildLlmClassifierPrompt({
    catalogue: "- reqcoon: Alignment engine",
    domainCatalogue: "- web-design: UI craft\n- technical-writing: Docs craft",
    workText: "Improve contrast and layout of the Cockpit page",
  })
  assert.match(prompt, /The domains \(0\.\.N optional craft overlays\):/)
  assert.match(prompt, /- web-design: UI craft/)
  assert.match(prompt, /"domains":\[\{"id":"<domain id>","confidence":0\.0-1\.0\}\]/)
})

test("parseLlmClassification extracts validated domains and preserves backward compatibility", () => {
  const withDomains = parseLlmClassification(
    JSON.stringify({
      target: "reqcoon",
      confidence: 0.91,
      phrase: "polish cockpit layout",
      domains: [
        { id: "web-design", confidence: 0.88 },
        { id: "unknown-domain", confidence: 0.99 },
        { id: "WEB-DESIGN", confidence: 0.5 },
        "technical-writing",
      ],
    }),
    ["reqcoon", "marvin"],
    ["web-design", "technical-writing"],
  )

  assert.equal(withDomains.target, "reqcoon")
  assert.equal(withDomains.confidence, 0.91)
  assert.deepEqual(withDomains.domains, [
    { id: "web-design", confidence: 0.88 },
    { id: "technical-writing", confidence: 0.85 },
  ])

  // Legacy JSON without domains still works identically
  const legacy = parseLlmClassification(
    JSON.stringify({ target: "marvin", confidence: 0.82, phrase: "check calendar" }),
    ["reqcoon", "marvin"],
  )
  assert.equal(legacy.target, "marvin")
  assert.equal(legacy.domains, undefined)
})
