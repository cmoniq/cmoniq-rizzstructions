/**
 * The fields of the outcome line of an event are the fields that SRQ-RIZ-064 names.
 *
 * The library marks a field of the list that the code never gave, but it cannot know a field
 * that is missing from the list itself. This test ties the list to the row: a field added to
 * the row fails the build until the code names it, and a field the row does not name fails too.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { EVENT_FIELDS, resolveIdentifiedBy } from "../src/service/event-outcome.js"

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const REQUIREMENTS = join(PACKAGE_ROOT, ".specify", "system-requirements", "rizzstructions.md")

/** The field names that a row names in the form "(`name`)", in their order. */
function fieldsOfRow(page: string, id: string): string[] {
  const row = page.split("\n").find((line) => line.startsWith(`| ${id} |`))
  assert.ok(row, `the page ${REQUIREMENTS} has no row ${id}`)
  const requirement = row.split(" | ")[1] ?? ""
  return [...requirement.matchAll(/\(`([a-z_]+)`\)/g)].map((match) => match[1])
}

test("TST-RIZ-064: the outcome line of an event names exactly the fields of the row", () => {
  const named = fieldsOfRow(readFileSync(REQUIREMENTS, "utf8"), "SRQ-RIZ-064")
  // The library measures the duration itself; the code does not name it.
  assert.deepEqual([...EVENT_FIELDS, "duration_ms"].sort(), [...named].sort())
})

test("TST-RIZ-064: identified_by resolves to paths, focus, or null and never legacy signals/model/fallback labels", () => {
  const matched = {
    target: "shop",
    layer: "deterministic" as const,
    confidence: 1,
    reason: "matched path",
    handbooks: ["shop"],
  }
  const llmMatched = {
    target: "shop",
    layer: "llm" as const,
    confidence: 0.9,
    reason: "matched",
    handbooks: ["shop"],
  }
  const unmatched = {
    target: "",
    layer: "fallback" as const,
    confidence: 0,
    reason: "none",
    unmatched: true,
    handbooks: [],
  }

  assert.equal(resolveIdentifiedBy({ identified: undefined }), null)
  assert.equal(resolveIdentifiedBy({ identified: unmatched }), null)
  assert.equal(resolveIdentifiedBy({ identified: matched }), "paths")
  assert.equal(resolveIdentifiedBy({ identified: llmMatched }), "paths")
  assert.equal(
    resolveIdentifiedBy({ identified: unmatched, focus: { abilities: ["domain:testing"] }, pathMatched: false }),
    "focus",
  )
  assert.equal(
    resolveIdentifiedBy({ identified: matched, focus: { abilities: ["domain:testing"] }, pathMatched: false }),
    "focus",
  )
  assert.equal(
    resolveIdentifiedBy({ identified: matched, focus: { abilities: ["domain:testing"] }, pathMatched: true }),
    "paths",
  )
})
