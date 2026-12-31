import test from "node:test"
import assert from "node:assert/strict"
import { contextSectionText, emptyScopes, endAnchorText, startAnchorText } from "../src/index.js"
import {
  assertOrderedContextSections,
  assertOrderedDeliveries,
  compareIdeStepsWithHistory,
  extractOrderedContextSections,
  normalizeContextMarks,
} from "./fixtures/baseline-order-assertions.js"
import {
  BASELINE_IDS,
  materializeBaselineWorkspace,
  SANITIZED_HOST,
} from "./fixtures/baseline-playbook-fixture.js"
import { startBaselineServiceHarness } from "./fixtures/baseline-runtime-fixture.js"

/**
 * Order-aware, mark-independent expectation self-tests and mutation-style negative tests (t-9ebd19).
 *
 * Proves:
 * 1. Valid ordered deliveries and rendered context sections pass cleanly.
 * 2. Dropping, duplicating, reordering, adding an unexpected section, changing a form, or
 *    breaking a context mark anchor causes the assertions to fail loudly.
 * 3. Two runs with completely different random context marks yield identical normalized output
 *    and identical pass/fail outcomes across both positive and mutated negative cases.
 */

function buildSectionWithExplicitMark(kind: string, origin: string, markId: string, body: string): string {
  return [startAnchorText({ kind, origin, id: markId }), body, endAnchorText(markId)].join("\n")
}

function buildValidRenderedOutput(marks: readonly [string, string, string, string]): string {
  return [
    buildSectionWithExplicitMark("rizzstructions.handbook", BASELINE_IDS.handbookRule, marks[0], "Catalog full rules."),
    buildSectionWithExplicitMark("rizzstructions.domain", BASELINE_IDS.domainRule, marks[1], "Release craft rules."),
    buildSectionWithExplicitMark("rizzstructions.reminder", BASELINE_IDS.reminderRule, marks[2], "Steady checks full."),
    buildSectionWithExplicitMark("rizzstructions.skill", BASELINE_IDS.registrySkillOrigin, marks[3], "Registry deploy full."),
  ].join("\n\n")
}

const EXPECTED_SECTIONS = [
  { kind: "rizzstructions.handbook", origin: BASELINE_IDS.handbookRule },
  { kind: "rizzstructions.domain", origin: BASELINE_IDS.domainRule },
  { kind: "rizzstructions.reminder", origin: BASELINE_IDS.reminderRule },
  { kind: "rizzstructions.skill", origin: BASELINE_IDS.registrySkillOrigin },
] as const

const VALID_DELIVERIES = [
  { id: BASELINE_IDS.handbookRule, form: "full", text: "Catalog full rules." },
  { id: BASELINE_IDS.domainRule, form: "full", text: "Release craft rules." },
  { id: BASELINE_IDS.reminderRule, form: "full", text: "Steady checks full." },
  { id: BASELINE_IDS.registrySkillDelivery, form: "full", text: "Registry deploy full." },
] as const

const EXPECTED_DELIVERIES = VALID_DELIVERIES.map(({ id, form }) => ({ id, form }))

test("t-9ebd19: negative mutation tests detect dropped, duplicated, reordered, wrong-form, and extra deliveries", () => {
  // Baseline valid sequence passes.
  assertOrderedDeliveries(VALID_DELIVERIES, EXPECTED_DELIVERIES, {
    contextLabel: "valid deliveries",
    forbiddenSubstrings: ["FORBIDDEN"],
  })

  // Mutation 1: dropped section fails.
  const dropped = [VALID_DELIVERIES[0], VALID_DELIVERIES[1], VALID_DELIVERIES[3]]
  assert.throws(
    () => assertOrderedDeliveries(dropped, EXPECTED_DELIVERIES, { contextLabel: "dropped delivery" }),
    /Delivery sequence mismatch/,
  )

  // Mutation 2: duplicated section fails.
  const duplicated = [VALID_DELIVERIES[0], VALID_DELIVERIES[1], VALID_DELIVERIES[1], VALID_DELIVERIES[2], VALID_DELIVERIES[3]]
  assert.throws(
    () => assertOrderedDeliveries(duplicated, EXPECTED_DELIVERIES, { contextLabel: "duplicated delivery" }),
    /Duplicate delivery detected/,
  )

  // Mutation 3: reordered sections fail.
  const reordered = [VALID_DELIVERIES[0], VALID_DELIVERIES[2], VALID_DELIVERIES[1], VALID_DELIVERIES[3]]
  assert.throws(
    () => assertOrderedDeliveries(reordered, EXPECTED_DELIVERIES, { contextLabel: "reordered deliveries" }),
    /Delivery sequence mismatch/,
  )

  // Mutation 4: wrong form fails.
  const wrongForm = [VALID_DELIVERIES[0], VALID_DELIVERIES[1], { ...VALID_DELIVERIES[2], form: "nudge" }, VALID_DELIVERIES[3]]
  assert.throws(
    () => assertOrderedDeliveries(wrongForm, EXPECTED_DELIVERIES, { contextLabel: "wrong form" }),
    /Delivery sequence mismatch/,
  )

  // Mutation 5: unexpected forbidden text fails.
  const withForbidden = [VALID_DELIVERIES[0], { ...VALID_DELIVERIES[1], text: "Release craft FORBIDDEN text" }, VALID_DELIVERIES[2], VALID_DELIVERIES[3]]
  assert.throws(
    () => assertOrderedDeliveries(withForbidden, EXPECTED_DELIVERIES, { forbiddenSubstrings: ["FORBIDDEN"] }),
    /Unexpected text fragment present/,
  )
})

test("t-9ebd19: negative mutation tests detect dropped, duplicated, reordered, and broken-anchor context sections", () => {
  const marks = [
    "cmon-rizzstructions-111111111111",
    "cmon-rizzstructions-222222222222",
    "cmon-rizzstructions-333333333333",
    "cmon-rizzstructions-444444444444",
  ] as const
  const validText = buildValidRenderedOutput(marks)
  const parsed = extractOrderedContextSections(validText)
  assert.equal(parsed.length, 4)

  // Valid output passes.
  assertOrderedContextSections(validText, EXPECTED_SECTIONS, { contextLabel: "valid sections" })

  // Mutation 1: drop section #2 (reminder).
  const droppedText = [parsed[0]!.rawText, parsed[1]!.rawText, parsed[3]!.rawText].join("\n\n")
  assert.throws(
    () => assertOrderedContextSections(droppedText, EXPECTED_SECTIONS, { contextLabel: "dropped section" }),
    /Expected 4 section\(s\)/,
  )

  // Mutation 2: duplicate section #1 (domain) with a fresh mark id.
  const dupSection = buildSectionWithExplicitMark(
    "rizzstructions.domain",
    BASELINE_IDS.domainRule,
    "cmon-rizzstructions-999999999999",
    "Release craft rules.",
  )
  const duplicatedText = [parsed[0]!.rawText, parsed[1]!.rawText, dupSection, parsed[2]!.rawText, parsed[3]!.rawText].join("\n\n")
  assert.throws(
    () => assertOrderedContextSections(duplicatedText, EXPECTED_SECTIONS, { contextLabel: "duplicated section" }),
    /Duplicate context section detected/,
  )

  // Mutation 3: reorder sections #1 and #2.
  const reorderedText = [parsed[0]!.rawText, parsed[2]!.rawText, parsed[1]!.rawText, parsed[3]!.rawText].join("\n\n")
  assert.throws(
    () => assertOrderedContextSections(reorderedText, EXPECTED_SECTIONS, { contextLabel: "reordered sections" }),
    /origin mismatch/,
  )

  // Mutation 4: mismatched end anchor fails loudly.
  const brokenAnchor = validText.replace(
    endAnchorText("cmon-rizzstructions-222222222222"),
    endAnchorText("cmon-rizzstructions-deadbeef0000"),
  )
  assert.throws(
    () => assertOrderedContextSections(brokenAnchor, EXPECTED_SECTIONS, { contextLabel: "broken end anchor" }),
    /Mismatched end anchor/,
  )
})

test("t-9ebd19: two runs with different random context marks produce identical normalized output and identical pass/fail outcomes", async () => {
  const seedA = [
    "cmon-rizzstructions-aaaaaaaaaaaa",
    "cmon-rizzstructions-bbbbbbbbbbbb",
    "cmon-rizzstructions-cccccccccccc",
    "cmon-rizzstructions-dddddddddddd",
  ] as const
  const seedB = [
    "cmon-rizzstructions-0123456789ab",
    "cmon-rizzstructions-fedcba987654",
    "cmon-rizzstructions-13579bdf2468",
    "cmon-rizzstructions-2468ace13579",
  ] as const

  const outcomeFor = (rendered: string): { readonly normalized: string; readonly validPassed: boolean; readonly droppedFailed: boolean; readonly duplicatedFailed: boolean; readonly reorderedFailed: boolean } => {
    const sections = extractOrderedContextSections(rendered)
    const runCheck = (fn: () => void): boolean => {
      try {
        fn()
        return true
      } catch {
        return false
      }
    }
    const dropped = [sections[0]!.rawText, sections[2]!.rawText, sections[3]!.rawText].join("\n\n")
    const duplicated = [sections[0]!.rawText, sections[0]!.rawText, sections[1]!.rawText, sections[2]!.rawText, sections[3]!.rawText].join("\n\n")
    const reordered = [sections[1]!.rawText, sections[0]!.rawText, sections[2]!.rawText, sections[3]!.rawText].join("\n\n")

    return {
      normalized: normalizeContextMarks(rendered),
      validPassed: runCheck(() => assertOrderedContextSections(rendered, EXPECTED_SECTIONS)),
      droppedFailed: !runCheck(() => assertOrderedContextSections(dropped, EXPECTED_SECTIONS)),
      duplicatedFailed: !runCheck(() => assertOrderedContextSections(duplicated, EXPECTED_SECTIONS)),
      reorderedFailed: !runCheck(() => assertOrderedContextSections(reordered, EXPECTED_SECTIONS)),
    }
  }

  const runSeedA = outcomeFor(buildValidRenderedOutput(seedA))
  const runSeedB = outcomeFor(buildValidRenderedOutput(seedB))
  assert.deepEqual(runSeedA, runSeedB, "different explicit mark sets must yield identical normalized text and pass/fail outcomes")
  assert.equal(runSeedA.validPassed, true)
  assert.equal(runSeedA.droppedFailed, true)
  assert.equal(runSeedA.duplicatedFailed, true)
  assert.equal(runSeedA.reorderedFailed, true)

  // Also verify with live random marks generated by contextSectionText() and two live service runs.
  const freshRunOne = [
    contextSectionText(BASELINE_IDS.handbookRule, "CATALOG", "Catalog full rules."),
    contextSectionText(BASELINE_IDS.domainRule, "RELEASE", "Release craft rules."),
    contextSectionText(BASELINE_IDS.reminderRule, "STEADY", "Steady checks full."),
    contextSectionText(BASELINE_IDS.registrySkillOrigin, "DEPLOY", "Registry deploy full."),
  ].join("\n\n")
  const freshRunTwo = [
    contextSectionText(BASELINE_IDS.handbookRule, "CATALOG", "Catalog full rules."),
    contextSectionText(BASELINE_IDS.domainRule, "RELEASE", "Release craft rules."),
    contextSectionText(BASELINE_IDS.reminderRule, "STEADY", "Steady checks full."),
    contextSectionText(BASELINE_IDS.registrySkillOrigin, "DEPLOY", "Registry deploy full."),
  ].join("\n\n")
  assert.notEqual(freshRunOne, freshRunTwo, "raw random marks differ across live calls")
  assert.deepEqual(outcomeFor(freshRunOne), outcomeFor(freshRunTwo), "mark-normalized outcomes are identical across random mark runs")

  // Two independent live service runs produce identical mark-normalized outputs.
  const runServiceOnce = async (): Promise<string> => {
    const workspace = materializeBaselineWorkspace()
    const service = await startBaselineServiceHarness(workspace)
    try {
      await service.focusOn("claude-code", SANITIZED_HOST.sessionId, `target:${BASELINE_IDS.handbook}`, `domain:${BASELINE_IDS.domain}`)
      const answer = await service.postEvent("claude-code", SANITIZED_HOST.sessionId, ["prompt"], {
        prompt: "Inspect catalog architecture",
        cwd: SANITIZED_HOST.cwd,
      })
      return normalizeContextMarks(answer.deliveries.map((d) => d.text).join("\n\n"))
    } finally {
      await service.close()
      workspace.cleanup()
    }
  }
  assert.equal(await runServiceOnce(), await runServiceOnce(), "two live service runs produce identical normalized context sections")
})

test("t-9ebd19: IDE-vs-history comparator detects missing, extra, and form-mismatched sections deterministically", () => {
  const rendered = buildValidRenderedOutput([
    "cmon-rizzstructions-100000000001",
    "cmon-rizzstructions-100000000002",
    "cmon-rizzstructions-100000000003",
    "cmon-rizzstructions-100000000004",
  ])
  const syntheticHistory = [
    {
      seq: 1,
      at: 1,
      program: "claude-code",
      session: "s",
      step: 1,
      moment: "prompt",
      scopes: emptyScopes(),
      activePrompts: [],
      transitions: [],
      deliveries: [
        { id: BASELINE_IDS.handbookRule, owner: "project-handbooks", form: "full" as const, reason: "activation" as const, tokens: 10 },
        { id: BASELINE_IDS.domainRule, owner: "project-handbooks", form: "brief" as const, reason: "activation" as const, tokens: 10 },
        { id: BASELINE_IDS.reminderRule, owner: "rizzstructions", form: "full" as const, reason: "activation" as const, tokens: 10 },
        { id: BASELINE_IDS.waitingReminderRule, owner: "rizzstructions", form: "full" as const, reason: "activation" as const, tokens: 10 },
      ],
    },
  ]
  const [cmp] = compareIdeStepsWithHistory([{ moment: "prompt", renderedText: rendered }], syntheticHistory)
  assert.deepEqual(cmp!.missingFromIde, [BASELINE_IDS.waitingReminderRule])
  assert.deepEqual(cmp!.missingFromHistory, [BASELINE_IDS.registrySkillOrigin])
  assert.deepEqual(cmp!.formMismatches, [{ origin: BASELINE_IDS.domainRule, ideForm: "full", historyForm: "brief" }])
})
