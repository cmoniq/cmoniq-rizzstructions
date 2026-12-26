import test from "node:test"
import assert from "node:assert/strict"
import { contextSectionText } from "../src/core/context-sections.js"
import { endAnchorText, parseContextSections } from "../src/core/context-marks.js"
import type { ServiceDelivery, ServiceMissing } from "../src/service/protocol.js"
import { collectDue, deliveryKey, fillMessage } from "../src/tools/fill-message.js"

/**
 * What one message brings, and what waits for the next one.
 * Proves TST-RIZ-037 — the system requirement whose proof this suite carries.
 */

/** The bytes that rizzstructions may take in one message, as SRQ-RIZ-037 names them. */
const ROOM_AT_TOOL_CALL = 9_500
const ROOM_AT_PROMPT = 7_500
/** The blank line between two texts of a message: it is counted with every text. */
const SEPARATOR_BYTES = 2

/** A prompt whose section takes the given number of bytes. */
function section(id: string, bytes: number, extra: Partial<ServiceDelivery> = {}): ServiceDelivery {
  const origin = deliveryKey(id)
  const frame = Buffer.byteLength(contextSectionText(origin, id, "x")) - 1
  return {
    id,
    owner: "skills",
    label: id,
    form: "full",
    priority: "normal",
    text: contextSectionText(origin, id, "x".repeat(bytes - frame)),
    brief: `The brief form of ${origin}.`,
    source: `/playbook/${origin}.md`,
    ...extra,
  }
}

interface Withdrawal {
  readonly id: string
  readonly text: string
}

/** Fill one message; everything that is not named is empty. */
function fill(
  event: string,
  prompts: readonly ServiceDelivery[],
  extra: {
    readonly waited?: readonly ServiceDelivery[]
    readonly withdrawals?: readonly Withdrawal[]
    readonly reports?: readonly ServiceMissing[]
    readonly includeContextMarks?: boolean
  } = {},
) {
  return fillMessage(
    event,
    { prompts, withdrawals: extra.withdrawals ?? [], reports: extra.reports ?? [] },
    { waited: extra.waited ?? [], includeContextMarks: extra.includeContextMarks ?? true },
  )
}

const formsOf = (message: { readonly prompts: readonly ServiceDelivery[] }) => message.prompts.map(({ form }) => form)
const idsOf = (prompts: readonly ServiceDelivery[]) => prompts.map(({ id }) => id)

for (const { event, room, expectedMessages } of [
  { event: "tool.after", room: ROOM_AT_TOOL_CALL, expectedMessages: 3 },
  { event: "prompt", room: ROOM_AT_PROMPT, expectedMessages: 4 },
]) {
  test(`TST-RIZ-037: a message at "${event}" takes whole sections up to ${room} bytes, the strongest first, and the others wait`, () => {
    const skills = Array.from({ length: 12 }, (_, index) => section(`skill:s${index}:full`, 2_000))
    const card = section("accountability-card", 600, { priority: "critical" })
    const all = [...skills, card]

    const messages = [fill(event, all)]
    while (messages.at(-1)!.waitingPrompts.length > 0 && messages.length < all.length) {
      const waited = messages.at(-1)!.waitingPrompts
      messages.push(fill(event, waited, { waited }))
    }

    assert.equal(messages.length, expectedMessages)
    for (const { text, prompts } of messages) {
      assert.ok(Buffer.byteLength(text) <= room, `${Buffer.byteLength(text)} bytes`)
      const sections = parseContextSections(text)
      assert.equal(sections.length, prompts.length)
      for (const { id } of sections) assert.ok(text.includes(endAnchorText(id)), "the section is whole")
    }
    assert.equal(messages[0].prompts[0].id, card.id)
    assert.deepEqual(idsOf(messages.flatMap(({ prompts }) => prompts)).sort(), idsOf(all).sort())
  })
}

test("TST-RIZ-037: a prompt that fills the message exactly comes in full, and one byte more makes it brief", () => {
  const largest = ROOM_AT_TOOL_CALL - SEPARATOR_BYTES
  assert.deepEqual(formsOf(fill("tool.after", [section("skill:wide:full", largest)])), ["full"])
  assert.deepEqual(formsOf(fill("tool.after", [section("skill:wide:full", largest + 1)])), ["brief"])
})

test("TST-RIZ-037: a prompt that no message can hold comes in brief, with the file of its full form", () => {
  const { prompts, waitingPrompts, text } = fill("tool.after", [section("skill:wide:full", 20_000)])

  assert.deepEqual(prompts.map(({ id, form }) => [id, form]), [["skill:wide:brief", "brief"]])
  assert.match(text, /SKILL: wide \(brief\)\nThe brief form of skill:wide\.\n/)
  assert.match(text, /The full text is too long for a message\. Read it before you go on: \/playbook\/skill:wide\.md/)
  assert.doesNotMatch(text, /xxx/)
  assert.deepEqual(waitingPrompts, [])
})

test("TST-RIZ-037: a prompt whose brief form is too long as well is named as missing, and waits no longer", () => {
  const wide = section("skill:wide:full", 20_000, { brief: "b".repeat(10_000) })
  const { prompts, waitingPrompts, reports, text } = fill("prompt", [wide])

  assert.deepEqual([prompts, waitingPrompts], [[], []])
  assert.deepEqual(reports.map(({ id, reason }) => [id, reason]), [[wide.id, "too-long"]])
  assert.match(text, /REFUSED: the instruction "skill:wide:full" is left out of this session/)
  assert.match(text, /read \/playbook\/skill:wide\.md, and shorten the brief form there/)
})

test("a prompt that only fits a tool call waits for one, and comes in brief when no tool call takes it", () => {
  const wide = section("skill:wide:full", 8_500)
  const first = fill("prompt", [wide])

  assert.deepEqual([first.prompts, first.waitingPrompts], [[], [wide]])
  assert.deepEqual(formsOf(fill("tool.after", [wide], { waited: [wide] })), ["full"])
  assert.deepEqual(formsOf(fill("prompt", [wide], { waited: [wide] })), ["brief"])
})

test("a prompt is due once, whatever the form it speaks in", () => {
  const full = section("skill:one:full", 500)
  const nudge: ServiceDelivery = { ...full, id: "skill:one:nudge", form: "nudge" }
  const newer: ServiceDelivery = { ...full, text: "The newer wording." }

  assert.equal(deliveryKey(full.id), deliveryKey(nudge.id))
  assert.deepEqual(collectDue([full], [newer], new Set()), [newer])
  assert.deepEqual(collectDue([], [nudge], new Set()), [nudge])
  // The full form that is still on its way says more than the nudge form.
  assert.deepEqual(collectDue([full], [nudge], new Set()), [full])
  // A prompt that left the session waits no longer.
  assert.deepEqual(collectDue([full], [], new Set(["skill:one"])), [])
})

test("without squirrelevant the marks are left out before the message is measured", () => {
  const item = section("skill:compact:full", 600)
  const marked = fill("prompt", [item])
  const plain = fill("prompt", [item], { includeContextMarks: false })
  assert.match(marked.text, /Informative note to all agents:/)
  assert.doesNotMatch(plain.text, /Informative note to all agents:/)

  // This prompt fits only because its marks are gone.
  const tight = section("skill:tight:full", ROOM_AT_TOOL_CALL + 100)
  assert.deepEqual(formsOf(fill("tool.after", [tight])), ["brief"])
  assert.deepEqual(formsOf(fill("tool.after", [tight], { includeContextMarks: false })), ["full"])
})

/** Withdrawals of 542 bytes each, with the blank line. */
function withdrawalsOf(count: number): Withdrawal[] {
  return Array.from({ length: count }, (_, index) => ({ id: `skill:${index}`, text: "t".repeat(540) }))
}

test("the withdrawals take the room that the prompts leave, and the others wait in order", () => {
  const withdrawals = withdrawalsOf(22)
  const message = fill("prompt", [section("skill:one:full", 2_000)], { withdrawals })

  // 7,500 bytes hold the prompt and ten withdrawals.
  assert.equal(message.withdrawals.length, 10)
  assert.deepEqual([...message.withdrawals, ...message.waitingWithdrawals], withdrawals)
})

test("one withdrawal has its room even when the prompts fill the message", () => {
  const withdrawals = withdrawalsOf(2)
  const prompts = Array.from({ length: 6 }, (_, index) => section(`skill:s${index}:full`, 2_300))
  const message = fill("prompt", prompts, { withdrawals })

  assert.equal(message.prompts.length, 3)
  assert.deepEqual(message.withdrawals, withdrawals.slice(0, 1))
  assert.deepEqual(message.waitingWithdrawals, withdrawals.slice(1))
})

test("before a compaction nothing is said to the agent, and everything waits", () => {
  const item = section("skill:one:full", 500)
  const withdrawals = withdrawalsOf(1)
  const message = fill("compaction.before", [item], { withdrawals })

  assert.equal(message.text, "")
  assert.deepEqual([message.prompts, message.withdrawals], [[], []])
  assert.deepEqual([message.waitingPrompts, message.waitingWithdrawals], [[item], withdrawals])
})

test("the missing instructions are named, and a list longer than a message is replaced by one line", () => {
  const missing = (count: number): ServiceMissing[] =>
    Array.from({ length: count }, (_, index) => ({
      id: `rule-${index}`,
      owner: "test",
      reason: "hint-refused",
      detail: `REFUSED: the hint of rule-${index} is not known.`,
    }))

  const few = fill("prompt", [], { reports: missing(2) })
  assert.match(few.text, /rule-0/)
  assert.match(few.text, /rule-1/)
  assert.equal(few.reports.length, 2)

  const many = fill("prompt", [], { reports: missing(400) })
  assert.match(many.text, /Too many instructions are missing to name them in a message\. Run `rizzstructions doctor`\./)
  assert.ok(Buffer.byteLength(many.text) <= ROOM_AT_PROMPT)
})
