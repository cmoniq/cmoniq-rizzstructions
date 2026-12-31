/**
 * Verification tests for truthful delivery recording across history, structured event outcome logs,
 * and the permanent used-texts collection (`t-698c00`, Part 1 of `t-b75ef8`).
 */
import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  HistoryStore,
  startRizzstructionsService,
  type InjectionStepRecord,
  type ServiceEventAnswer,
  type ServiceEventRequest,
  type ServiceHandoffReport,
  type TargetRegistry,
} from "../src/index.js"
import { closeLogger, createRizzstructionsLogger, setLogger } from "../src/logging/logger.js"
import { UsedTexts } from "../src/service/used-texts.js"
import { ROOM_AT_PROMPT, ROOM_AT_TOOL_CALL } from "../src/tools/fill-message.js"
import {
  BASELINE_IDS,
  materializeBaselineWorkspace,
  SANITIZED_HOST,
} from "./fixtures/baseline-playbook-fixture.js"
import { extractOrderedContextSections } from "./fixtures/baseline-order-assertions.js"
import { runBaselineIdeHook, startBaselineServiceHarness } from "./fixtures/baseline-runtime-fixture.js"
import { archiveOf } from "./log-archive.js"
import { machine, writeRegistry } from "./rizzplays-test-machine.js"

const CROWDED_FOCUS = [
  `target:${BASELINE_IDS.handbook}`,
  `domain:${BASELINE_IDS.domain}`,
  `domain:${BASELINE_IDS.overflowDomain}`,
] as const

function parseNumberField(line: string, name: string): number {
  const match = new RegExp(`\\b${name}=(\\d+)\\b`).exec(line)
  assert.ok(match, `expected numeric field ${name} in log line: ${line}`)
  return Number(match[1])
}

test("t-698c00 (Check 1): crowded opening matches captured UTF-8 bytes in history and structured logs, and queued full forms contribute zero delivered bytes until emitted", async () => {
  const workspace = materializeBaselineWorkspace({ enableSquirrelevant: true })
  const logRoot = mkdtempSync(join(tmpdir(), "rizz-t698c00-log-"))
  const usedDir = join(logRoot, "used-texts")
  setLogger(createRizzstructionsLogger({ dir: logRoot, env: {}, console: false }))
  const service = await startBaselineServiceHarness(workspace)
  const session = "ses-t698c00-crowded"

  try {
    await service.focusOn("claude-code", session, ...CROWDED_FOCUS)

    const step1 = await runBaselineIdeHook(service, "claude-code", {
      hook_event_name: "UserPromptSubmit",
      session_id: session,
      prompt_id: "p-1",
      prompt: "SUPER_SECRET_USER_PROMPT_TOKEN_999",
      cwd: SANITIZED_HOST.cwd,
    })
    const step1Bytes = Buffer.byteLength(step1.renderedText, "utf8")
    assert.ok(step1Bytes > 0 && step1Bytes <= ROOM_AT_PROMPT)
    const step1Sections = extractOrderedContextSections(step1.renderedText)

    const histAfter1 = service.readHistory("claude-code", session, true)
    assert.equal(histAfter1.length, 1)
    const rec1 = histAfter1[0]!
    assert.equal(rec1.evidence, "confirmed")
    assert.ok(rec1.emittedAt !== undefined && rec1.emittedAt >= rec1.at)
    assert.ok(rec1.selection, "crowded opening must record selection summary")
    assert.equal(rec1.selection.emittedMessageBytes, step1Bytes, "emittedMessageBytes must match exact captured UTF-8 hook output")
    const hist1DeliveredBytes = rec1.deliveries.reduce((sum, d) => sum + (d.bytes ?? 0), 0)
    assert.equal(rec1.selection.emittedBytes, hist1DeliveredBytes)
    assert.equal(rec1.selection.emittedCount, rec1.deliveries.length)
    assert.equal(rec1.deliveries.length, step1Sections.length)
    assert.ok(rec1.selection.selectedBytes > rec1.selection.emittedBytes, "crowded opening must show selectedBytes > emittedBytes")
    assert.ok(rec1.selection.deferredCount > 0, "crowded opening must count deferred full forms")
    assert.equal(rec1.work, undefined, "raw prompt text must never appear in work")
    assert.ok(!JSON.stringify(rec1).includes("SUPER_SECRET_USER_PROMPT_TOKEN_999"), "raw prompt text must never be persisted")

    // Verify queued full forms are active (selection) yet contributed zero delivered bytes on Step 1.
    const activeIds1 = new Set(rec1.activePrompts.map((p) => p.id))
    const emittedOrigins1 = new Set(rec1.deliveries.map((d) => d.id.replace(/:(full|brief|nudge|terraform)$/, "")))
    const queuedActiveIds = [...activeIds1].filter((id) => !emittedOrigins1.has(id))
    assert.ok(queuedActiveIds.length > 0, "at least one active full form must be queued on crowded opening")

    // Feed Step 1 into UsedTexts: queued full forms must NOT appear yet.
    const used = new UsedTexts(usedDir)
    used.add(rec1)
    const usesAfter1 = existsSync(join(usedDir, "uses.jsonl"))
      ? readFileSync(join(usedDir, "uses.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { id: string })
      : []
    for (const queuedId of queuedActiveIds) {
      assert.ok(
        !usesAfter1.some((u) => u.id === queuedId || u.id === `${queuedId}:full`),
        `queued full form ${queuedId} must not populate used-texts before emission`,
      )
    }

    // Step 2 flushes deferred items.
    const step2 = await runBaselineIdeHook(service, "claude-code", {
      hook_event_name: "PostToolUse",
      session_id: session,
      prompt_id: "p-1",
      tool_name: "Bash",
      tool_input: { command: "ls" },
      tool_response: "RAW_TOOL_OUTPUT_SECRET_888",
      cwd: SANITIZED_HOST.cwd,
    })
    const step2Bytes = Buffer.byteLength(step2.renderedText, "utf8")
    assert.ok(step2Bytes > 0 && step2Bytes <= ROOM_AT_TOOL_CALL)

    const histAfter2 = service.readHistory("claude-code", session, true)
    assert.equal(histAfter2.length, 2)
    const rec2 = histAfter2[1]!
    assert.equal(rec2.evidence, "confirmed")
    assert.equal(rec2.selection?.emittedMessageBytes, step2Bytes)
    assert.equal(rec2.selection?.selectedBytes, 0, "flushing already-queued items must not double-count selectedBytes")
    const hist2DeliveredBytes = rec2.deliveries.reduce((sum, d) => sum + (d.bytes ?? 0), 0)
    assert.equal(rec2.selection?.emittedBytes, hist2DeliveredBytes)
    assert.ok(!JSON.stringify(rec2).includes("RAW_TOOL_OUTPUT_SECRET_888"), "raw tool output must never be persisted")

    used.add(rec2)
    await service.close()
    closeLogger(0)

    const archive = archiveOf(join(logRoot, "_clog"))
    const eventLines = archive
      .split("\n")
      .filter((line) => line.includes(`session=${session}`) && line.includes("event=rizzstructions.event.answered"))
    assert.equal(eventLines.length, 2, `expected exactly 2 event outcome lines (1 per moment), got:\n${eventLines.join("\n")}`)
    const promptLog = eventLines.find((line) => line.includes("moment=prompt"))!
    const toolLog = eventLines.find((line) => line.includes("moment=post-tool"))!
    assert.equal(parseNumberField(promptLog, "deliveries"), rec1.deliveries.length)
    assert.equal(parseNumberField(promptLog, "delivered_bytes"), hist1DeliveredBytes)
    assert.equal(parseNumberField(promptLog, "tokens"), rec1.deliveries.reduce((s, d) => s + d.tokens, 0))
    assert.ok(promptLog.includes("evidence=confirmed"), promptLog)

    assert.equal(parseNumberField(toolLog, "deliveries"), rec2.deliveries.length)
    assert.equal(parseNumberField(toolLog, "delivered_bytes"), hist2DeliveredBytes)
    assert.equal(parseNumberField(toolLog, "tokens"), rec2.deliveries.reduce((s, d) => s + d.tokens, 0))
    assert.ok(toolLog.includes("evidence=confirmed"), toolLog)
  } finally {
    await service.close().catch(() => {})
    closeLogger(0)
    workspace.cleanup()
    rmSync(logRoot, { recursive: true, force: true })
  }
})

test("t-698c00 (Check 2): an oversized skill downgraded to brief never populates the permanent full-text collection", async () => {
  const workspace = materializeBaselineWorkspace({ enableSquirrelevant: true, includeOversizedSkill: true })
  const usedRoot = mkdtempSync(join(tmpdir(), "rizz-t698c00-brief-"))
  const usedDir = join(usedRoot, "used-texts")
  const service = await startBaselineServiceHarness(workspace)
  const session = "ses-t698c00-brief"

  try {
    await service.focusOn("claude-code", session, `skill:${BASELINE_IDS.oversizedSkill}`)
    const out = await runBaselineIdeHook(service, "claude-code", {
      hook_event_name: "PostToolUse",
      session_id: session,
      prompt_id: "p-brief",
      tool_name: "Bash",
      tool_input: { command: "ls" },
      tool_response: "ok",
      cwd: SANITIZED_HOST.cwd,
    })
    assert.ok(Buffer.byteLength(out.renderedText, "utf8") <= ROOM_AT_TOOL_CALL)

    const history = service.readHistory("claude-code", session, true)
    assert.equal(history.length, 1)
    const rec = history[0]!
    const briefDelivery = rec.deliveries.find((d) => d.id.startsWith(`skill:${BASELINE_IDS.oversizedSkill}`))
    assert.ok(briefDelivery, "oversized skill must be recorded in deliveries")
    assert.equal(briefDelivery.form, "brief")
    assert.equal(briefDelivery.downgradedFromFull, true)
    assert.equal(rec.selection?.downgradedCount, 1)
    assert.equal(rec.selection?.emittedMessageBytes, Buffer.byteLength(out.renderedText, "utf8"))

    const used = new UsedTexts(usedDir)
    used.add(rec)
    assert.equal(existsSync(join(usedDir, "uses.jsonl")), false, "brief delivery must never write to uses.jsonl")
    assert.equal(existsSync(join(usedDir, "texts")), false, "brief delivery must never write into texts/")
  } finally {
    await service.close()
    workspace.cleanup()
    rmSync(usedRoot, { recursive: true, force: true })
  }
})

test("t-698c00 (Check 3): empty moments, delayed handoffs, failed/dropped handoffs and history subscribers preserve step order without inventing steps or attaching later state", async () => {
  const { env, dir } = machine()
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  const historyDir = join(dir, "history")
  const memoryDir = join(dir, "memory")
  writeRegistry(env, { rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" }, quotapus: { enabled: false }, squirrelevant: { enabled: false } })
  const registry: TargetRegistry = {
    general: { reminders: [] },
    domains: {
      alpha: { description: "Alpha", rules: "alpha.md", rulesBrief: "Alpha brief.", rulesNudge: "Alpha." },
      beta: { description: "Beta", rules: "beta.md", rulesBrief: "Beta brief.", rulesNudge: "Beta." },
    },
    targets: {},
  }
  mkdirSync(configDir, { recursive: true })
  writeFileSync(join(configDir, "alpha.md"), "Alpha domain full body.", "utf8")
  writeFileSync(join(configDir, "beta.md"), "Beta domain full body.", "utf8")
  writeFileSync(join(configDir, "targets.json"), JSON.stringify(registry, null, 2), "utf8")

  const service = await startRizzstructionsService({ configDir, port: 0, announce: false, historyDir, memoryDir, env })
  const postEvent = async (req: ServiceEventRequest): Promise<ServiceEventAnswer> => {
    const res = await fetch(`${service.url}/event`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(req),
    })
    assert.equal(res.status, 200)
    return (await res.json()) as ServiceEventAnswer
  }
  const postHandoff = async (report: ServiceHandoffReport) => {
    const res = await fetch(`${service.url}/handoff`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(report),
    })
    assert.equal(res.status, 200)
    return (await res.json()) as { ok: true; applied: boolean; reason: string }
  }
  const postState = async (body: Record<string, unknown>) => {
    const res = await fetch(`${service.url}/state`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
    assert.equal(res.status, 200)
  }

  try {
    const program = "claude-code"
    const session = "ses-delayed"

    // 1. Empty moment writes immediately with 0 delivered bytes.
    const empty = await postEvent({ program, session, moments: ["prompt"], commitMode: "handoff", eventId: "ev-empty", eventKind: "prompt" })
    assert.equal(empty.handoff?.awaitsConfirmation, false)

    // 2. Focus alpha and run ev-delayed, then mutate focus to beta BEFORE POST /handoff arrives.
    await postState({ program, session, namespace: "contract", value: { focus: { abilities: ["domain:alpha"] } } })
    const delayed = await postEvent({ program, session, moments: ["post-tool"], commitMode: "handoff", eventId: "ev-delayed", eventKind: "tool.after" })
    assert.equal(delayed.handoff?.awaitsConfirmation, true)

    await new Promise((resolve) => setTimeout(resolve, 25))
    await postState({ program, session, namespace: "contract", value: { focus: { abilities: ["domain:beta"] } } })
    await new Promise((resolve) => setTimeout(resolve, 25))

    const committed = await postHandoff({
      program,
      session,
      eventId: "ev-delayed",
      epoch: delayed.handoff!.epoch,
      sayStatus: "emitted",
      sayBoundary: "stdout-write",
    })
    assert.deepEqual(committed, { ok: true, applied: true, reason: "committed" })

    // 3. Run ev-dropped (beta due), never send POST /handoff, then send ev-next -> ev-dropped finalizes as unknown (0 bytes), late report rejected without inventing a step.
    const dropped = await postEvent({ program, session, moments: ["post-tool"], commitMode: "handoff", eventId: "ev-dropped", eventKind: "tool.after" })
    assert.equal(dropped.handoff?.awaitsConfirmation, true)
    const next = await postEvent({ program, session, moments: ["prompt"], commitMode: "handoff", eventId: "ev-next", eventKind: "prompt" })
    if (next.handoff?.awaitsConfirmation) {
      await postHandoff({ program, session, eventId: "ev-next", epoch: next.handoff.epoch, sayStatus: "emitted" })
    }
    const lateReport = await postHandoff({
      program,
      session,
      eventId: "ev-dropped",
      epoch: dropped.handoff!.epoch,
      sayStatus: "emitted",
    })
    assert.equal(lateReport.applied, false)

    const reader = new HistoryStore({ dir: historyDir, readOnly: true })
    const records: InjectionStepRecord[] = reader.read({ program, session, includeText: true })
    assert.equal(records.length, 4, "must have exactly 4 step records (empty, delayed, dropped-unknown, next) with zero invented steps")
    assert.deepEqual(records.map((r) => r.seq), [1, 2, 3, 4])

    // Record 1: empty moment.
    assert.equal(records[0]!.evidence, "confirmed")
    assert.deepEqual(records[0]!.deliveries, [])
    assert.equal(records[0]!.selection?.emittedBytes, 0)

    // Record 2: delayed handoff kept original alpha scope and original evaluation timestamp (emittedAt > at).
    assert.equal(records[1]!.eventId, "ev-delayed")
    assert.deepEqual(records[1]!.scopes.craftDomains, ["alpha"], "delayed handoff must not attach later beta scope to earlier step")
    assert.ok((records[1]!.emittedAt ?? 0) > records[1]!.at, "emittedAt must record actual confirmation time later than step evaluation time")
    assert.equal(records[1]!.deliveries[0]!.boundary, "stdout-write")

    // Record 3: dropped handoff finalized as unknown with zero delivered bytes.
    assert.equal(records[2]!.eventId, "ev-dropped")
    assert.equal(records[2]!.evidence, "unknown")
    assert.deepEqual(records[2]!.deliveries, [])
    assert.equal(records[2]!.selection?.emittedBytes, 0)

    // Record 4: beta actually delivered on ev-next because dropped handoff rolled back.
    assert.equal(records[3]!.eventId, "ev-next")
    assert.equal(records[3]!.evidence, "confirmed")
    assert.deepEqual(records[3]!.deliveries.map((d) => d.id), ["rule:domain:beta"])

    // Text stays stripped by default when includeText is omitted.
    const redacted = reader.read({ program, session })
    assert.ok(redacted.every((r) => r.deliveries.every((d) => d.text === undefined)))
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
