import assert from "node:assert/strict"
import { endAnchorText, MARK_PREFIX, parseContextSections } from "../../src/index.js"
import type { InjectionStepRecord, ServiceDelivery } from "../../src/index.js"

/**
 * Order-aware, mark-independent assertions and IDE-output vs service-history comparators
 * for the Phase 1 behavioural baseline.
 *
 * Every expectation catches dropped, duplicated, extra, wrong-form, and reordered sections
 * without depending on random 12-hex context mark identifiers.
 */

const RANDOM_MARK_ID_RE = /\bcmon-rizzstructions-[0-9a-f]{12}\b/g
const START_ANCHOR_LINE_RE = new RegExp(`^${MARK_PREFIX} section (\\S+) (\\S+) (\\S+)(?: in \\S+)?$`)
const END_ANCHOR_LINE_RE = new RegExp(`^${MARK_PREFIX} end (\\S+)$`)

export interface ExpectedDeliverySpec {
  readonly id: string
  readonly form: string
}

export interface ExpectedSectionSpec {
  readonly origin: string
  readonly kind?: string
}

export interface RenderedContextSection {
  readonly kind: string
  readonly origin: string
  readonly id: string
  readonly body: string
  readonly rawText: string
}

/**
 * Replace random context mark ids with deterministic sequential tokens (`cmon-rizzstructions-norm-001`, …)
 * while preserving exact pairing between each section's start anchor and end anchor.
 */
export function normalizeContextMarks(text: string): string {
  const assigned = new Map<string, string>()
  let counter = 0
  return text.replace(RANDOM_MARK_ID_RE, (markId) => {
    const existing = assigned.get(markId)
    if (existing) return existing
    counter += 1
    const token = `cmon-rizzstructions-norm-${String(counter).padStart(3, "0")}`
    assigned.set(markId, token)
    return token
  })
}

/**
 * Parse every SRQ-HRN-101 context section in exact order and fail loudly if any section lacks
 * a matching closing end anchor or carries nested/unclosed anchors.
 */
export function extractOrderedContextSections(text: string): RenderedContextSection[] {
  const lines = text.split("\n")
  const sections: RenderedContextSection[] = []
  let open: { kind: string; origin: string; id: string; startLine: string; bodyLines: string[] } | undefined

  for (const line of lines) {
    const startMatch = START_ANCHOR_LINE_RE.exec(line)
    if (startMatch) {
      assert.equal(
        open,
        undefined,
        `Unclosed context section "${open?.origin}" (${open?.id}) encountered before "${startMatch[2]}"`,
      )
      open = {
        kind: startMatch[1]!,
        origin: startMatch[2]!,
        id: startMatch[3]!,
        startLine: line,
        bodyLines: [],
      }
      continue
    }
    const endMatch = END_ANCHOR_LINE_RE.exec(line)
    if (endMatch) {
      assert.ok(open, `Unexpected end anchor "${endMatch[1]}" with no open section`)
      assert.equal(
        endMatch[1],
        open.id,
        `Mismatched end anchor for "${open.origin}": expected "${open.id}", got "${endMatch[1]}"`,
      )
      const rawText = [open.startLine, ...open.bodyLines, line].join("\n")
      sections.push({
        kind: open.kind,
        origin: open.origin,
        id: open.id,
        body: open.bodyLines.join("\n"),
        rawText,
      })
      open = undefined
      continue
    }
    if (open) open.bodyLines.push(line)
  }

  assert.equal(open, undefined, `Truncated context section "${open?.origin}" missing end anchor "${open ? endAnchorText(open.id) : ""}"`)
  const parsed = parseContextSections(text)
  assert.equal(sections.length, parsed.length, "Extracted section count must match parseContextSections")
  return sections
}

/**
 * Assert an exact ordered delivery sequence (`id` + `form`), rejecting dropped, duplicated,
 * extra, wrong-form, and reordered entries as well as unexpected text.
 */
export function assertOrderedDeliveries(
  actual: readonly { readonly id: string; readonly form?: string; readonly text: string }[],
  expected: readonly ExpectedDeliverySpec[],
  options: {
    readonly contextLabel?: string
    readonly forbiddenSubstrings?: readonly string[]
    readonly requiredSubstrings?: readonly string[]
  } = {},
): void {
  const prefix = options.contextLabel ? `[${options.contextLabel}] ` : ""
  const actualPairs = actual.map(({ id, form }) => ({ id, form: String(form ?? "") }))
  const expectedPairs = expected.map(({ id, form }) => ({ id, form }))

  // Explicit duplicate check before deep sequence comparison so duplicate failures are unmistakable.
  const seenActual = new Set<string>()
  const expectedKeyCounts = new Map<string, number>()
  for (const item of expectedPairs) {
    const k = `${item.id}@${item.form}`
    expectedKeyCounts.set(k, (expectedKeyCounts.get(k) ?? 0) + 1)
  }
  for (const item of actualPairs) {
    const k = `${item.id}@${item.form}`
    if (seenActual.has(k) && (expectedKeyCounts.get(k) ?? 0) < 2) {
      assert.fail(`${prefix}Duplicate delivery detected: ${k} in ${JSON.stringify(actualPairs)}`)
    }
    seenActual.add(k)
  }

  assert.deepEqual(
    actualPairs,
    expectedPairs,
    `${prefix}Delivery sequence mismatch (missing, extra, wrong-form, or out-of-order)`,
  )

  const combinedText = actual.map(({ text }) => text).join("\n")
  for (const required of options.requiredSubstrings ?? []) {
    assert.ok(combinedText.includes(required), `${prefix}Missing required text fragment: ${JSON.stringify(required)}`)
  }
  for (const forbidden of options.forbiddenSubstrings ?? []) {
    assert.ok(!combinedText.includes(forbidden), `${prefix}Unexpected text fragment present: ${JSON.stringify(forbidden)}`)
  }
}

/**
 * Assert rendered context sections in exact order with mark-independent anchor validation,
 * byte-limit enforcement, and absence of unexpected text.
 */
export function assertOrderedContextSections(
  renderedText: string,
  expected: readonly ExpectedSectionSpec[],
  options: {
    readonly contextLabel?: string
    readonly maxBytes?: number
    readonly forbiddenSubstrings?: readonly string[]
    readonly requiredSubstrings?: readonly string[]
  } = {},
): RenderedContextSection[] {
  const prefix = options.contextLabel ? `[${options.contextLabel}] ` : ""
  if (options.maxBytes !== undefined) {
    const bytes = Buffer.byteLength(renderedText, "utf8")
    assert.ok(bytes <= options.maxBytes, `${prefix}Rendered output ${bytes} bytes exceeds limit ${options.maxBytes}`)
  }

  const sections = extractOrderedContextSections(renderedText)
  const actualSpecs = sections.map(({ kind, origin }) => ({ kind, origin }))

  const seenOrigins = new Set<string>()
  for (const section of actualSpecs) {
    const key = `${section.kind}:${section.origin}`
    if (seenOrigins.has(key)) {
      const allowedCount = expected.filter((e) => e.origin === section.origin && (!e.kind || e.kind === section.kind)).length
      if (allowedCount < 2) {
        assert.fail(`${prefix}Duplicate context section detected: ${key} in ${JSON.stringify(actualSpecs)}`)
      }
    }
    seenOrigins.add(key)
  }

  assert.equal(
    sections.length,
    expected.length,
    `${prefix}Expected ${expected.length} section(s) ${JSON.stringify(expected)}, got ${sections.length} ${JSON.stringify(actualSpecs)}`,
  )

  for (let i = 0; i < expected.length; i += 1) {
    const exp = expected[i]!
    const act = sections[i]!
    assert.equal(
      act.origin,
      exp.origin,
      `${prefix}Section #${i} origin mismatch (reordered/dropped/unexpected): expected "${exp.origin}", got "${act.origin}"`,
    )
    if (exp.kind !== undefined) {
      assert.equal(
        act.kind,
        exp.kind,
        `${prefix}Section #${i} ("${act.origin}") kind mismatch: expected "${exp.kind}", got "${act.kind}"`,
      )
    }
  }

  for (const required of options.requiredSubstrings ?? []) {
    assert.ok(renderedText.includes(required), `${prefix}Missing required text fragment: ${JSON.stringify(required)}`)
  }
  for (const forbidden of options.forbiddenSubstrings ?? []) {
    assert.ok(!renderedText.includes(forbidden), `${prefix}Unexpected text fragment present: ${JSON.stringify(forbidden)}`)
  }

  return sections
}

/** Normalize a service history delivery id into the canonical section origin emitted in context marks. */
export function canonicalOriginOfHistoryId(id: string, form?: string): string {
  if (id.startsWith("skill:")) return id.replace(/:(full|brief|nudge|terraform)$/, "")
  if (form === "nudge") return `${id}:nudge`
  return id
}

export interface StepOutputComparison {
  readonly stepIndex: number
  readonly moment: string
  readonly ideOrigins: readonly string[]
  readonly historyOrigins: readonly string[]
  readonly ideFormsByOrigin: Readonly<Record<string, string>>
  readonly historyFormsByOrigin: Readonly<Record<string, string>>
  readonly missingFromIde: readonly string[]
  readonly missingFromHistory: readonly string[]
  readonly formMismatches: readonly { readonly origin: string; readonly ideForm: string; readonly historyForm: string }[]
}

/** Infer delivered form (`full`, `brief`, `nudge`, `withdrawal`) from a rendered context section. */
export function inferFormOfSection(section: RenderedContextSection): string {
  if (section.kind === "rizzstructions.terraform") return "withdrawal"
  if (section.origin.endsWith(":nudge")) return "nudge"
  if (/\(brief\)/.test(section.body) || /The full text is too long for a message\./.test(section.body)) return "brief"
  return "full"
}

/**
 * Independently compare final IDE rendered hook outputs per step against the service's persisted
 * `HistoryStore` records for the same step sequence.
 */
export function compareIdeStepsWithHistory(
  ideSteps: readonly { readonly moment: string; readonly renderedText: string }[],
  historyRecords: readonly InjectionStepRecord[],
): StepOutputComparison[] {
  const count = Math.max(ideSteps.length, historyRecords.length)
  const comparisons: StepOutputComparison[] = []
  for (let i = 0; i < count; i += 1) {
    const ideStep = ideSteps[i]
    const historyStep = historyRecords[i]
    const sections = ideStep && ideStep.renderedText.trim() ? extractOrderedContextSections(ideStep.renderedText) : []
    const ideOrigins = sections.map((s) => s.origin)
    const ideFormsByOrigin: Record<string, string> = {}
    for (const s of sections) ideFormsByOrigin[s.origin] = inferFormOfSection(s)

    const historyDeliveries = historyStep?.deliveries ?? []
    const historyOrigins = historyDeliveries.map((d) => canonicalOriginOfHistoryId(d.id, d.form))
    const historyFormsByOrigin: Record<string, string> = {}
    for (const d of historyDeliveries) historyFormsByOrigin[canonicalOriginOfHistoryId(d.id, d.form)] = d.form

    const ideSet = new Set(ideOrigins)
    const historySet = new Set(historyOrigins)
    const missingFromIde = historyOrigins.filter((origin) => !ideSet.has(origin))
    const missingFromHistory = ideOrigins.filter((origin) => !historySet.has(origin))
    const formMismatches: Array<{ origin: string; ideForm: string; historyForm: string }> = []
    for (const origin of ideOrigins) {
      if (!historySet.has(origin)) continue
      if (ideFormsByOrigin[origin] !== historyFormsByOrigin[origin]) {
        formMismatches.push({
          origin,
          ideForm: ideFormsByOrigin[origin]!,
          historyForm: historyFormsByOrigin[origin]!,
        })
      }
    }

    comparisons.push({
      stepIndex: i,
      moment: ideStep?.moment ?? historyStep?.moment ?? "unknown",
      ideOrigins,
      historyOrigins,
      ideFormsByOrigin,
      historyFormsByOrigin,
      missingFromIde,
      missingFromHistory,
      formMismatches,
    })
  }
  return comparisons
}
