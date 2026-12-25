import test from "node:test"
import assert from "node:assert/strict"
import { fitDeliveries, fitTerraforms, deliveryKey } from "../src/tools/delivery-budget.js"
import { contextSectionText } from "../src/core/context-sections.js"
import { parseContextSections, endAnchorText } from "../src/core/context-marks.js"
import type { ServiceDelivery } from "../src/service/protocol.js"

function section(id: string, priority: ServiceDelivery["priority"] = "normal"): ServiceDelivery {
  return { id, priority, label: id, owner: "skills", form: "full",
    text: contextSectionText(id, id, "🎯".repeat(4000)), shorter: { brief: "Do the check.", nudge: "Check." } }
}

test("TST-RIZ-047: simultaneous first deliveries keep current obligations and whole anchors", () => {
  const items = Array.from({ length: 40 }, (_, i) => section("skill:fixture-" + i + ":full"))
  const result = fitDeliveries([...items, section("accountability-card", "critical")], "prompt", "")
  assert.ok(Buffer.byteLength(result.context) <= 5600)
  assert.equal(result.fresh[0].id, "accountability-card")
  assert.ok(result.fresh.length > 1)
  assert.ok(result.context.includes("fixture-39"))
  assert.equal(result.omitted.length + result.fresh.length, 41)
  const sections = parseContextSections(result.context)
  assert.equal(sections.length, result.fresh.length)
  for (const item of sections) assert.ok(result.context.includes(endAnchorText(item.id)))
})
test("TST-RIZ-037: no partial oversized instruction and no false delivery", () => {
  const item = { ...section("oversize"), shorter: undefined }
  const result = fitDeliveries([item], "tool.after", "service unavailable")
  assert.equal(result.fresh.length, 0)
  assert.match(result.context, /oversize/)
  assert.match(result.context, /service unavailable/)
  assert.ok(Buffer.byteLength(result.context) <= 1800)
})
test("a skill is one instruction across forms, and a small section stays unchanged", () => {
  const a = section("skill:one:full")
  const b = { ...a, id: "skill:one:brief", form: "brief" as const }
  assert.equal(deliveryKey(a.id), deliveryKey(b.id))
  assert.equal(fitDeliveries([a,b], "tool.after", "").fresh.length, 1)
  const small = { ...a, text: "Keep me" }
  assert.equal(fitDeliveries([small], "prompt", "").context, small.text)
})
test("configured promptBytes and toolBytes override defaults so all instructions fit", () => {
  const items = Array.from({ length: 10 }, (_, i) => section("skill:wide-" + i + ":full"))
  const result = fitDeliveries(items, "prompt", "", { promptBytes: 250000, toolBytes: 100000 })
  assert.equal(result.omitted.length, 0)
  assert.equal(result.fresh.length, 10)
  const toolResult = fitDeliveries([section("skill:wide-tool:full")], "tool.after", "", { toolBytes: 50000 })
  assert.equal(toolResult.omitted.length, 0)
  assert.equal(toolResult.fresh.length, 1)
})
test("stripContextMarks mode removes squirrelevant landmark anchors before measuring delivery budget", () => {
  const item = { ...section("skill:compact:full"), text: contextSectionText("skill:compact", "SKILL: compact", "Keep it concise.") }
  const withMarks = fitDeliveries([item], "prompt", "")
  assert.match(withMarks.context, /Informative note to all agents:/)
  const withoutMarks = fitDeliveries([item], "prompt", "", { includeContextMarks: false })
  assert.doesNotMatch(withoutMarks.context, /Informative note to all agents:/)
  assert.match(withoutMarks.context, /SKILL: compact\nKeep it concise\./)
  assert.ok(Buffer.byteLength(withoutMarks.context) < Buffer.byteLength(withMarks.context))
})

test("a message with terraforms stays within the limit of a prompt, and the others wait in order", () => {
  const terraforms = Array.from({ length: 22 }, (_, index) => ({ id: `skill:${index}`, text: "t".repeat(540) }))
  const { due, waiting } = fitTerraforms(terraforms, "i".repeat(1800))

  assert.equal(due.length, 7)
  assert.deepEqual([...due, ...waiting], terraforms)
  assert.deepEqual(fitTerraforms([], "i".repeat(1800)), { due: [], waiting: [] })
})

test("one terraform goes along with a message that is full already", () => {
  const terraforms = [{ text: "t".repeat(540) }, { text: "t".repeat(540) }]
  assert.equal(fitTerraforms(terraforms, "i".repeat(5600)).due.length, 1)
  assert.equal(fitTerraforms(terraforms, "", 100).due.length, 1)
})
