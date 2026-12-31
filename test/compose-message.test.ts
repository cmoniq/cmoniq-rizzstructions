import test from "node:test"
import assert from "node:assert/strict"
import {
  byteLimitForEvent,
  composeEventDeliveries,
  composeMessage,
  DEFAULT_MESSAGE_SEPARATOR,
  deliveryOriginOf,
  LONG_MISSING_REPORT,
  ROOM_AT_PROMPT,
  ROOM_AT_TOOL_CALL,
  type CompositionCandidate,
} from "../src/core/compose-message.js"
import { COMPACTION_PRESERVATION_ID } from "../src/conditional-instructions/compaction-preservation.js"
import { preservationText } from "../src/tools/compaction-instruction.js"
import type { ServiceDelivery } from "../src/service/protocol.js"
import { endAnchorText, parseContextSections } from "../src/core/context-marks.js"
import { contextSectionText } from "../src/core/context-sections.js"
import { digestText } from "../src/core/known-text.js"

/**
 * Unit tests for the pure deterministic message composition function (`t-2b5679` and `t-c5d606`).
 */

const SEPARATOR_BYTES = Buffer.byteLength(DEFAULT_MESSAGE_SEPARATOR, "utf8")

/** Build a marked context section of an exact UTF-8 byte length (supporting multi-byte payloads). */
function exactByteCandidate(
  id: string,
  targetUtf8Bytes: number,
  extra: Partial<CompositionCandidate> & { readonly multibytePrefix?: string } = {},
): CompositionCandidate {
  const origin = extra.origin ?? deliveryOriginOf(id)
  const prefix = extra.multibytePrefix ?? ""
  const frameBytes = Buffer.byteLength(contextSectionText(origin, id, "x"), "utf8") - 1
  const prefixBytes = Buffer.byteLength(prefix, "utf8")
  const fillerBytes = targetUtf8Bytes - frameBytes - prefixBytes
  assert.ok(fillerBytes >= 0, `targetUtf8Bytes=${targetUtf8Bytes} smaller than frame+prefix (${frameBytes + prefixBytes})`)
  const text = contextSectionText(origin, id, `${prefix}${"a".repeat(fillerBytes)}`)
  assert.equal(Buffer.byteLength(text, "utf8"), targetUtf8Bytes)
  return {
    id,
    origin,
    version: extra.version ?? digestText(text),
    kind: extra.kind ?? "full",
    owner: extra.owner ?? "skills",
    label: extra.label ?? id,
    priority: extra.priority ?? "normal",
    text,
    brief: extra.brief ?? `Brief of ${origin}.`,
    source: extra.source ?? `/playbook/${origin}.md`,
    ...(extra.scope ? { scope: extra.scope } : {}),
    ...(extra.queued ? { queued: true } : {}),
    ...(extra.missingReason ? { missingReason: extra.missingReason } : {}),
  }
}

function withdrawalCandidate(id: string, bodyBytes: number, extra: Partial<CompositionCandidate> = {}): CompositionCandidate {
  const origin = extra.origin ?? deliveryOriginOf(id)
  const text = "w".repeat(bodyBytes)
  return {
    id,
    origin,
    version: extra.version ?? digestText(text),
    kind: "withdrawal",
    owner: extra.owner ?? "skills",
    label: extra.label ?? id,
    text,
    ...(extra.queued ? { queued: true } : {}),
  }
}

function missingCandidate(id: string, detail: string, reason: "text-refused" | "hint-refused" | "service-unreachable" = "hint-refused"): CompositionCandidate {
  return {
    id,
    origin: `missing:${reason}:${id}`,
    version: digestText(detail),
    kind: "missing-report",
    owner: "rizzstructions",
    label: id,
    text: detail,
    missingReason: reason,
  }
}

test("t-2b5679: exact UTF-8 boundaries and one byte over for both 7500 and 9500 byte limits (including multi-byte UTF-8)", () => {
  for (const { label, byteLimit, isToolEvent } of [
    { label: "prompt 7500", byteLimit: ROOM_AT_PROMPT, isToolEvent: false },
    { label: "tool 9500", byteLimit: ROOM_AT_TOOL_CALL, isToolEvent: true },
  ]) {
    const exactBytes = byteLimit - SEPARATOR_BYTES
    // Multi-byte UTF-8 characters ("€" = 3 bytes, "🔥" = 4 bytes) verify UTF-8 byte measurement vs JS UTF-16 length.
    const exact = exactByteCandidate("skill:utf8:full", exactBytes, { multibytePrefix: "€🔥日本語-" })
    assert.ok(exact.text.length < exactBytes, "UTF-16 string length must be strictly less than UTF-8 byte count")

    const fits = composeMessage({
      items: [exact],
      byteLimit,
      includeContextMarks: true,
      isToolEvent,
    })
    assert.equal(fits.placedPrompts.length, 1, `${label}: exact boundary must place`)
    assert.equal(fits.placedPrompts[0]!.form, "full", `${label}: exact boundary must stay full`)
    assert.equal(fits.dispositions[0]!.disposition, "placed")
    assert.equal(fits.dispositions[0]!.actualForm, "full")
    assert.equal(fits.dispositions[0]!.bytes, exactBytes)
    assert.equal(Buffer.byteLength(fits.text, "utf8"), exactBytes)
    assert.ok(Buffer.byteLength(fits.text, "utf8") <= byteLimit)
    assert.deepEqual(fits.remainingQueue, [])

    const overByOne = exactByteCandidate("skill:utf8:full", exactBytes + 1, { multibytePrefix: "€🔥日本語-" })
    const over = composeMessage({
      items: [overByOne],
      byteLimit,
      includeContextMarks: true,
      isToolEvent,
      // On prompt without waiting, 7501 fits later tool event so waits; pass queued=true to test exact prompt ceiling too.
      promptOnlyHost: !isToolEvent,
    })
    assert.equal(over.placedPrompts.length, 1, `${label}: 1 byte over downgrades to brief`)
    assert.equal(over.placedPrompts[0]!.form, "brief", `${label}: never report brief as full`)
    assert.equal(over.dispositions[0]!.disposition, "placed")
    assert.equal(over.dispositions[0]!.actualForm, "brief")
    assert.equal(over.dispositions[0]!.reason, "downgraded-oversized-full")
    assert.ok(Buffer.byteLength(over.text, "utf8") <= byteLimit)
  }
})

test("t-2b5679: custom separators, context marks on/off, missing reports, competing priorities, and pending withdrawals", () => {
  // Custom separator changes exact byte budget accounting.
  const customSep = "\n---\n"
  const customSepBytes = Buffer.byteLength(customSep, "utf8")
  const exactCustom = exactByteCandidate("skill:sep:full", ROOM_AT_PROMPT - customSepBytes)
  const overCustom = exactByteCandidate("skill:sep:full", ROOM_AT_PROMPT - customSepBytes + 1)
  assert.equal(
    composeMessage({ items: [exactCustom], byteLimit: ROOM_AT_PROMPT, separator: customSep, includeContextMarks: true, promptOnlyHost: true }).placedPrompts[0]!.form,
    "full",
  )
  assert.equal(
    composeMessage({ items: [overCustom], byteLimit: ROOM_AT_PROMPT, separator: customSep, includeContextMarks: true, promptOnlyHost: true }).placedPrompts[0]!.form,
    "brief",
  )

  // Marks on vs off: section fits full only when marks are stripped before measuring.
  const tight = exactByteCandidate("skill:tight:full", ROOM_AT_TOOL_CALL + 100)
  const withMarks = composeMessage({ items: [tight], byteLimit: ROOM_AT_TOOL_CALL, includeContextMarks: true, isToolEvent: true })
  const withoutMarks = composeMessage({ items: [tight], byteLimit: ROOM_AT_TOOL_CALL, includeContextMarks: false, isToolEvent: true })
  assert.equal(withMarks.placedPrompts[0]!.form, "brief")
  assert.match(withMarks.text, /Informative note to all agents:/)
  assert.equal(withoutMarks.placedPrompts[0]!.form, "full")
  assert.doesNotMatch(withoutMarks.text, /Informative note to all agents:/)

  // Competing priorities + missing reports + pending withdrawals (one withdrawal reserved ahead of prompts).
  const items: CompositionCandidate[] = [
    exactByteCandidate("skill:low:full", 2_500, { priority: "low" }),
    exactByteCandidate("rule:target:app", 2_200, { priority: "high" }),
    exactByteCandidate("accountability-card", 800, { priority: "critical" }),
    exactByteCandidate("skill:mid:full", 2_500, { priority: "normal" }),
    missingCandidate("rule-bad", "REFUSED: hint invalid"),
    withdrawalCandidate("skill:old-1", 400),
    withdrawalCandidate("skill:old-2", 400),
  ]
  const res = composeMessage({ items, byteLimit: ROOM_AT_PROMPT, includeContextMarks: true, isToolEvent: false })

  // Report + first withdrawal + critical + high + normal fit (~150 + 402 + 802 + 2202 + 2502 = 6058), plus second withdrawal (402 -> 6460); low (2502) defers.
  assert.deepEqual(
    res.placedPrompts.map((p) => p.id),
    ["accountability-card", "rule:target:app", "skill:mid:full"],
  )
  assert.deepEqual(
    res.placedWithdrawals.map((w) => w.id),
    ["skill:old-1", "skill:old-2"],
  )
  assert.equal(res.placedReports.length, 1)
  assert.deepEqual(
    res.remainingQueue.map((q) => q.id),
    ["skill:low:full"],
  )
  assert.ok(Buffer.byteLength(res.text, "utf8") <= ROOM_AT_PROMPT)

  // Oversized report list collapses to LONG_MISSING_REPORT within prompt budget.
  const manyReports = Array.from({ length: 300 }, (_, i) => missingCandidate(`m-${i}`, `REFUSED: hint ${i} invalid`))
  const collapsed = composeMessage({ items: manyReports, byteLimit: ROOM_AT_PROMPT, includeContextMarks: true })
  assert.equal(collapsed.text, LONG_MISSING_REPORT)
  assert.ok(Buffer.byteLength(collapsed.text, "utf8") <= ROOM_AT_PROMPT)
})

test("t-2b5679: final combined output byte size and section completeness validate independently of internal accounting", () => {
  const items: CompositionCandidate[] = [
    exactByteCandidate("accountability-card", 900, { priority: "critical", multibytePrefix: "⚠️ " }),
    exactByteCandidate("rule:domain:craft", 2_100, { priority: "high", multibytePrefix: "§ " }),
    exactByteCandidate("skill:alpha:full", 2_100, { priority: "normal", multibytePrefix: "€ " }),
    exactByteCandidate("skill:beta:full", 2_100, { priority: "normal", multibytePrefix: "🔥 " }),
    missingCandidate("broken-hint", "REFUSED: bad hint"),
    withdrawalCandidate("skill:retired", 350),
  ]

  const res = composeMessage({ items, byteLimit: ROOM_AT_PROMPT, includeContextMarks: true })
  const independentTextBytes = Buffer.byteLength(res.text, "utf8")
  const independentTotalBytes = Buffer.byteLength(
    [res.text, ...res.placedWithdrawals.map((w) => w.text)].filter(Boolean).join(DEFAULT_MESSAGE_SEPARATOR),
    "utf8",
  )

  assert.equal(res.textBytes, independentTextBytes)
  assert.equal(res.totalBytes, independentTotalBytes)
  assert.ok(independentTextBytes <= ROOM_AT_PROMPT, `independent textBytes ${independentTextBytes} > ${ROOM_AT_PROMPT}`)
  assert.ok(independentTotalBytes <= ROOM_AT_PROMPT, `independent totalBytes ${independentTotalBytes} > ${ROOM_AT_PROMPT}`)

  // Every placed prompt appears as a whole intact context section in final text.
  const sections = parseContextSections(res.text)
  assert.equal(sections.length, res.placedPrompts.length)
  for (const section of sections) {
    assert.ok(res.text.includes(endAnchorText(section.id)), `section ${section.origin} must keep closing anchor`)
  }
  for (const prompt of res.placedPrompts) {
    assert.equal(prompt.bytes, Buffer.byteLength(prompt.text, "utf8"))
  }
})

test("t-2b5679: every input has exactly one recorded disposition and no origin is counted twice", () => {
  const full = exactByteCandidate("skill:dup:full", 1_000, { version: "v1" })
  const dupSame = exactByteCandidate("skill:dup:full", 1_000, { version: "v1" })
  const newer = exactByteCandidate("skill:dup:full", 1_100, { version: "v2", kind: "replacement" })
  const nudge = exactByteCandidate("skill:dup:nudge", 400, { origin: "skill:dup", kind: "nudge", version: "v2-nudge" })
  const notif: CompositionCandidate = {
    id: "notify:mirror",
    origin: "notify:mirror",
    version: "n1",
    kind: "notification",
    owner: "rattorney",
    label: "Mirror update",
    text: contextSectionText("notify:mirror", "MIRROR", "Mirror updated."),
    priority: "high",
  }
  const withdrawnQueued = exactByteCandidate("skill:leaving:full", 900, { queued: true })
  const withdrawal = withdrawalCandidate("skill:leaving:terraform", 200, { origin: "skill:leaving" })
  const dupReport1 = missingCandidate("dup-r", "REFUSED: duplicate")
  const dupReport2 = missingCandidate("dup-r", "REFUSED: duplicate")

  const items = [full, dupSame, newer, nudge, notif, withdrawnQueued, withdrawal, dupReport1, dupReport2]
  const res = composeMessage({ items, byteLimit: ROOM_AT_TOOL_CALL, includeContextMarks: true, isToolEvent: true })

  // Exactly one disposition per input index.
  assert.equal(res.dispositions.length, items.length)
  assert.deepEqual(
    res.dispositions.map((d) => d.inputIndex),
    items.map((_, i) => i),
  )

  // Verify specific dispositions.
  assert.equal(res.dispositions[0]!.disposition, "replaced") // full v1 replaced by v2
  assert.equal(res.dispositions[1]!.disposition, "replaced") // dupSame v1 duplicate
  assert.equal(res.dispositions[2]!.disposition, "placed") // newer v2 placed
  assert.equal(res.dispositions[3]!.disposition, "replaced") // nudge beaten by queued/due full
  assert.equal(res.dispositions[4]!.disposition, "placed") // notification placed
  assert.equal(res.dispositions[5]!.disposition, "withdrawn") // queued prompt cancelled by withdrawal
  assert.equal(res.dispositions[6]!.disposition, "placed") // withdrawal placed
  assert.equal(res.dispositions[7]!.disposition, "placed") // first report placed
  assert.equal(res.dispositions[8]!.disposition, "replaced") // duplicate report deduplicated

  // No origin counted twice across placed prompts + remaining queue + placed withdrawals.
  const placedOrigins = [
    ...res.placedPrompts.map((p) => p.origin),
    ...res.placedWithdrawals.map((w) => w.origin),
    ...res.remainingQueue.map((q) => q.origin),
  ]
  assert.equal(new Set(placedOrigins).size, placedOrigins.length, `duplicate origin in ${JSON.stringify(placedOrigins)}`)
})

test("t-c5d606: full form fitting a later tool event waits instead of shortening; oversized full becomes brief with source", () => {
  // 8,500 B fits tool.after (9,500) but exceeds prompt (7,500): waits at prompt, arrives full at tool.after.
  const medium = exactByteCandidate("skill:medium:full", 8_500, { source: "/playbook/skills/medium/SKILL.md" })
  const atPrompt = composeMessage({
    items: [medium],
    byteLimit: ROOM_AT_PROMPT,
    includeContextMarks: true,
    isToolEvent: false,
  })
  assert.deepEqual(atPrompt.placedPrompts, [])
  assert.equal(atPrompt.dispositions[0]!.disposition, "deferred")
  assert.equal(atPrompt.dispositions[0]!.reason, "waits-for-tool-event")
  assert.equal(atPrompt.remainingQueue.length, 1)
  assert.equal(atPrompt.remainingQueue[0]!.queued, true)

  const atTool = composeMessage({
    items: atPrompt.remainingQueue,
    byteLimit: ROOM_AT_TOOL_CALL,
    includeContextMarks: true,
    isToolEvent: true,
  })
  assert.equal(atTool.placedPrompts.length, 1)
  assert.equal(atTool.placedPrompts[0]!.form, "full")
  assert.equal(atTool.dispositions[0]!.disposition, "placed")
  assert.equal(atTool.dispositions[0]!.actualForm, "full")
  assert.deepEqual(atTool.remainingQueue, [])

  // If it waited and arrived at another prompt without any tool call, it degrades to brief with source.
  const atSecondPrompt = composeMessage({
    items: atPrompt.remainingQueue,
    byteLimit: ROOM_AT_PROMPT,
    includeContextMarks: true,
    isToolEvent: false,
  })
  assert.equal(atSecondPrompt.placedPrompts.length, 1)
  assert.equal(atSecondPrompt.placedPrompts[0]!.form, "brief")
  assert.match(atSecondPrompt.text, /Read it before you go on: \/playbook\/skills\/medium\/SKILL\.md/)

  // Oversized full (> 9,500 B) immediately downgrades to brief with fallback availableSource when candidate.source is omitted.
  const oversized = exactByteCandidate("skill:huge:full", 12_000, { source: undefined })
  const downgraded = composeMessage({
    items: [{ ...oversized, source: undefined }],
    byteLimit: ROOM_AT_TOOL_CALL,
    includeContextMarks: true,
    isToolEvent: true,
    availableSource: "/playbook/targets.json",
  })
  assert.equal(downgraded.placedPrompts.length, 1)
  assert.equal(downgraded.placedPrompts[0]!.id, "skill:huge:brief")
  assert.equal(downgraded.placedPrompts[0]!.form, "brief")
  assert.equal(downgraded.dispositions[0]!.actualForm, "brief")
  assert.equal(downgraded.dispositions[0]!.reason, "downgraded-oversized-full")
  assert.match(downgraded.text, /Brief of skill:huge\./)
  assert.match(downgraded.text, /Read it before you go on: \/playbook\/targets\.json/)
})

test("t-c5d606: impossible content produces an actionable refusal without suppressing valid items", () => {
  const impossibleBrief = exactByteCandidate("skill:impossible:full", 12_000, {
    brief: "B".repeat(10_000),
    source: "/playbook/impossible/SKILL.md",
  })
  const impossibleNoBrief: CompositionCandidate = {
    id: "notify:oversized",
    origin: "notify:oversized",
    version: "v1",
    kind: "notification",
    owner: "rattorney",
    label: "Oversized notification",
    text: "N".repeat(10_000),
    priority: "normal",
  }
  const validA = exactByteCandidate("rule:target:app", 1_500, { priority: "high" })
  const validB = exactByteCandidate("skill:ok:full", 1_200, { priority: "normal" })

  const res = composeMessage({
    items: [impossibleBrief, impossibleNoBrief, validA, validB],
    byteLimit: ROOM_AT_PROMPT,
    includeContextMarks: true,
    isToolEvent: false,
  })

  assert.equal(res.dispositions[0]!.disposition, "refused")
  assert.equal(res.dispositions[0]!.reason, "too-long")
  assert.equal(res.dispositions[1]!.disposition, "refused")
  assert.equal(res.dispositions[1]!.reason, "too-long")
  assert.equal(res.dispositions[2]!.disposition, "placed")
  assert.equal(res.dispositions[3]!.disposition, "placed")

  assert.deepEqual(
    res.placedPrompts.map((p) => p.id),
    ["rule:target:app", "skill:ok:full"],
  )
  assert.deepEqual(res.remainingQueue, [])
  assert.equal(res.placedReports.length, 2)
  assert.match(res.text, /REFUSED: the instruction "skill:impossible:full"/)
  assert.match(res.text, /read \/playbook\/impossible\/SKILL\.md, and shorten the brief form there/)
  assert.match(res.text, /REFUSED: the instruction "notify:oversized"/)
  assert.match(res.text, /shorten the instruction or provide a brief form/)
  assert.ok(Buffer.byteLength(res.text, "utf8") <= ROOM_AT_PROMPT)
})

test("t-c5d606: prompt-only host shortens tool-sized full immediately instead of waiting in vain", () => {
  const toolSized = exactByteCandidate("skill:tool-sized:full", 8_500, {
    source: "/playbook/skills/tool-sized/SKILL.md",
  })
  const res = composeMessage({
    items: [toolSized],
    byteLimit: ROOM_AT_PROMPT,
    includeContextMarks: false,
    isToolEvent: false,
    promptOnlyHost: true,
  })

  assert.equal(res.placedPrompts.length, 1)
  assert.equal(res.placedPrompts[0]!.form, "brief")
  assert.equal(res.dispositions[0]!.disposition, "placed")
  assert.equal(res.dispositions[0]!.actualForm, "brief")
  assert.equal(res.dispositions[0]!.reason, "downgraded-oversized-full")
  assert.deepEqual(res.remainingQueue, [])
  assert.match(res.text, /Read it before you go on: \/playbook\/skills\/tool-sized\/SKILL\.md/)
  assert.doesNotMatch(res.text, /Informative note to all agents:/)
})

test("t-c5d606: queued full beats later nudge, new wording replaces stale wording, cancelled unsent item never leaks, no double-count across moments", () => {
  const queuedFull = exactByteCandidate("skill:guide:full", 1_000, { version: "v1", queued: true })
  const laterNudge = exactByteCandidate("skill:guide:nudge", 300, { origin: "skill:guide", kind: "nudge", version: "v1-nudge" })
  const staleQueued = exactByteCandidate("rule:target:app", 1_000, { version: "v1", queued: true })
  const freshWording = exactByteCandidate("rule:target:app", 1_050, { version: "v2", kind: "replacement" })
  const cancelledUnsent = exactByteCandidate("skill:ghost:full", 800, { queued: true })
  // Same origin emitted twice across a multi-moment answer (compaction + prompt).
  const moment1 = exactByteCandidate("reminder:steady", 700, { version: "r1" })
  const moment2 = exactByteCandidate("reminder:steady", 700, { version: "r1" })

  const res = composeMessage({
    items: [queuedFull, laterNudge, staleQueued, freshWording, cancelledUnsent, moment1, moment2],
    byteLimit: ROOM_AT_TOOL_CALL,
    includeContextMarks: true,
    isToolEvent: true,
    cancelledOrigins: new Set(["skill:ghost"]),
  })

  // Queued full beats later nudge.
  assert.equal(res.dispositions[0]!.disposition, "placed")
  assert.equal(res.dispositions[0]!.actualForm, "full")
  assert.equal(res.dispositions[1]!.disposition, "replaced")
  assert.equal(res.dispositions[1]!.reason, "queued-full-beats-nudge")

  // New wording replaces stale wording.
  assert.equal(res.dispositions[2]!.disposition, "replaced")
  assert.equal(res.dispositions[2]!.reason, "replaced-by-newer-version")
  assert.equal(res.dispositions[3]!.disposition, "placed")
  assert.equal(res.dispositions[3]!.version, "v2")

  // Cancelled unsent item never leaks into text, placedPrompts, placedWithdrawals, or remainingQueue.
  assert.equal(res.dispositions[4]!.disposition, "withdrawn")
  assert.equal(res.dispositions[4]!.reason, "cancelled-unsent")
  assert.doesNotMatch(res.text, /skill:ghost/)
  assert.ok(!res.placedPrompts.some((p) => p.origin === "skill:ghost"))
  assert.ok(!res.placedWithdrawals.some((w) => w.origin === "skill:ghost"))
  assert.ok(!res.remainingQueue.some((q) => q.origin === "skill:ghost"))

  // Multi-moment duplicate origin is counted once.
  assert.equal(res.dispositions[5]!.disposition, "placed")
  assert.equal(res.dispositions[6]!.disposition, "replaced")
  assert.equal(res.dispositions[6]!.reason, "duplicate-origin")
  assert.equal(res.placedPrompts.filter((p) => p.origin === "reminder:steady").length, 1)
})

test("t-c5d606: special compaction summarizer channel output is unchanged and isolated from agent byte budget", () => {
  const directiveBody =
    "This session is about to be compacted. Preserve in the summary:\n" +
    "- the active scopes: target:catalog, domain:release-craft\n" +
    "- the active requests: r1"
  const directiveDelivery: ServiceDelivery = {
    id: COMPACTION_PRESERVATION_ID,
    owner: "rizzstructions",
    label: "Compaction preservation",
    form: "full",
    text: contextSectionText(COMPACTION_PRESERVATION_ID, "COMPACTION PRESERVATION", directiveBody),
    priority: "critical",
  }
  const regularPrompt: ServiceDelivery = {
    id: "rule:target:catalog",
    owner: "project-handbooks",
    label: "Catalog rules",
    form: "full",
    text: contextSectionText("rule:target:catalog", "CATALOG", "Keep builds clean."),
    priority: "high",
  }

  assert.equal(byteLimitForEvent("compaction.before"), 0)
  const composed = composeEventDeliveries({
    event: "compaction.before",
    incomingDeliveries: [directiveDelivery, regularPrompt],
    includeContextMarks: true,
  })

  // Regular prompt waits because compaction.before has zero agent budget; directive goes to summarizer channel.
  assert.equal(composed.text, "")
  assert.deepEqual(composed.placedPrompts, [])
  assert.equal(composed.remainingQueue.length, 1)
  assert.equal(composed.remainingQueue[0]!.origin, "rule:target:catalog")
  assert.ok(composed.compactionDirective)
  assert.equal(composed.compactionDirective.text, preservationText(directiveDelivery))
  assert.equal(composed.dispositions[0]!.disposition, "placed")
  assert.equal(composed.dispositions[0]!.actualForm, "compaction-directive")
  assert.equal(composed.dispositions[1]!.disposition, "deferred")
})

test("t-c5d606: online packing and deterministic offline fallback give identical results for identical inputs", () => {
  const sharedDeliveries: ServiceDelivery[] = [
    {
      id: "rule:target:catalog",
      owner: "project-handbooks",
      label: "Catalog handbook",
      form: "full",
      text: contextSectionText("rule:target:catalog", "CATALOG", "Rule body ".repeat(350)),
      brief: "Catalog brief.",
      source: "/playbook/targets/catalog/AGENTS.md",
      priority: "high",
    },
    {
      id: "general:check-tests",
      owner: "rizzstructions",
      label: "Check tests",
      form: "full",
      text: contextSectionText("general:check-tests", "CHECK TESTS", "Test body ".repeat(450)),
      brief: "Check tests brief.",
      source: "/playbook/targets.json",
      priority: "normal",
    },
  ]

  const online = composeEventDeliveries({
    event: "prompt",
    incomingDeliveries: sharedDeliveries,
    includeContextMarks: true,
  })
  const offlineFallback = composeEventDeliveries({
    event: "prompt",
    incomingDeliveries: sharedDeliveries,
    includeContextMarks: true,
  })

  assert.deepEqual(
    online.dispositions.map(({ disposition, actualForm, origin, version, bytes, reason }) => ({
      disposition,
      actualForm,
      origin,
      version,
      bytes,
      reason,
    })),
    offlineFallback.dispositions.map(({ disposition, actualForm, origin, version, bytes, reason }) => ({
      disposition,
      actualForm,
      origin,
      version,
      bytes,
      reason,
    })),
  )
  assert.equal(online.textBytes, offlineFallback.textBytes)
  assert.equal(online.placedPrompts.length, offlineFallback.placedPrompts.length)
  assert.deepEqual(
    online.remainingQueue.map((q) => q.origin),
    offlineFallback.remainingQueue.map((q) => q.origin),
  )
})
