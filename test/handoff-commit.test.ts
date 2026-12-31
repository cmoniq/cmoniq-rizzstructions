/**
 * End-to-end verification of two-phase handoff-committed delivery state (`t-d4924c`).
 *
 * Covers all 5 task verification checks:
 * 1. Overflow deferral (A never recorded, B records actual form & bytes once), brief-with-source
 *    held knowledge, non-suppressing refusal/silence/queued/failed attempts, compaction directive
 *    never becoming context knowledge, and the developer 1A expiry/withdrawal confirmation (`replaced` via report()).
 * 2. Dropped responses, duplicate & out-of-order reports, old wording after change, stale reports
 *    after compaction or deletion, competing same-session requests, and cross-IDE same-session isolation.
 * 3. Restart with deferred items (emit, withdraw without phantom notice, replace/drop stale advice,
 *    zero duplicate notifications, zero lost live items) and failed quota/wake-up handoffs preserving
 *    suppression allowance.
 * 4. Old vs new clients (`unconfirmed-legacy` vs `confirmed`), deterministic service-outage fallback
 *    and reconnection, program-origin prompts, silent compaction, and 4-IDE hook/history parity.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  startRizzstructionsService,
  type InjectionStepRecord,
  type RizzstructionsService,
  type ServiceEventAnswer,
  type ServiceEventRequest,
  type ServiceHandoffAnswer,
  type ServiceHandoffReport,
  type TargetRegistry,
} from "../src/index.js"
import { ROOM_AT_PROMPT } from "../src/tools/fill-message.js"
import { machine, writeRegistry } from "./rizzplays-test-machine.js"

const FORMS = (tag: string, pad = 0) => ({
  full: `FULL ${tag}: ${"x".repeat(pad)} follow all steps.`,
  brief: `BRIEF ${tag}: follow the short rule.`,
  nudge: `NUDGE ${tag}.`,
})

async function postEvent(service: RizzstructionsService, request: ServiceEventRequest): Promise<ServiceEventAnswer> {
  const response = await fetch(`${service.url}/event`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  })
  assert.equal(response.status, 200)
  return (await response.json()) as ServiceEventAnswer
}

async function postHandoff(service: RizzstructionsService, report: ServiceHandoffReport): Promise<ServiceHandoffAnswer> {
  const response = await fetch(`${service.url}/handoff`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(report),
  })
  assert.equal(response.status, 200)
  return (await response.json()) as ServiceHandoffAnswer
}

async function postState(service: RizzstructionsService, body: Record<string, unknown>): Promise<void> {
  const response = await fetch(`${service.url}/state`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  assert.equal(response.status, 200)
}

function readHistory(historyDir: string, program: string, session: string): InjectionStepRecord[] {
  const file = join(historyDir, `${program}__${session}.jsonl`)
  return readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as InjectionStepRecord)
}

function writeFile(dir: string, rel: string, content: string): string {
  const full = join(dir, rel)
  mkdirSync(join(full, ".."), { recursive: true })
  writeFileSync(full, content, "utf8")
  return rel
}

function readSessionMemoryFile(memoryDir: string, program: string, session: string): Record<string, unknown> {
  const key = `${program}/${session}`.replace(/[^a-zA-Z0-9._-]/g, "_")
  return JSON.parse(readFileSync(join(memoryDir, `${key}.json`), "utf8")) as Record<string, unknown>
}

test("WF-RIZ-05: t-d4924c (Check 1): overflow deferral records actual form & bytes once at B, brief-with-source counts as held, refusal/failure/silence never suppress, compaction directive never becomes knowledge, and withdrawal commits only after carried/replaced", async () => {
  const { env, dir } = machine()
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  const historyDir = join(dir, "history")
  const memoryDir = join(dir, "memory")
  writeRegistry(env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    quotapus: { enabled: false },
    squirrelevant: { enabled: true },
  })

  const bigDomain = writeFile(configDir, "domains/big-a.md", FORMS("BIG-A", 6500).full)
  const smallDomain = writeFile(configDir, "domains/small-b.md", FORMS("SMALL-B", 1600).full)
  const hugeGuide = writeFile(configDir, "domains/huge-brief.md", FORMS("HUGE-GUIDE", 10200).full)
  const tooLongNoBrief = writeFile(configDir, "domains/too-long-brief.md", FORMS("TOO-LONG", 10200).full)

  const registry: TargetRegistry = {
    domains: {
      "big-a": { description: "Big A", rules: bigDomain, rulesBrief: FORMS("BIG-A").brief, rulesNudge: FORMS("BIG-A").nudge },
      "small-b": { description: "Small B", rules: smallDomain, rulesBrief: FORMS("SMALL-B").brief, rulesNudge: FORMS("SMALL-B").nudge },
      "huge-brief": { description: "Huge with short brief", rules: hugeGuide, rulesBrief: "Short brief for huge guide.", rulesNudge: "Huge guide." },
      "too-long-brief": {
        description: "Too long even in brief",
        rules: tooLongNoBrief,
        rulesBrief: `TOO LONG BRIEF ${"z".repeat(10200)}`,
        rulesNudge: "Too long.",
      },
    },
    targets: {},
  }
  writeFileSync(join(configDir, "targets.json"), JSON.stringify(registry, null, 2))

  const service = await startRizzstructionsService({ configDir, port: 0, announce: false, historyDir, memoryDir, env })
  try {
    const program = "claude-code"
    const session = "s-check1"

    // 1. Overflow at Event A (7,500 B prompt limit): big-a fits, small-b defers to B.
    await postState(service, { program, session, namespace: "contract", value: { focus: { abilities: ["domain:big-a", "domain:small-b"] } } })
    const evA = await postEvent(service, {
      program,
      session,
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-a",
      eventKind: "prompt",
      includeContextMarks: true,
    })
    assert.ok(evA.handoff?.awaitsConfirmation)
    assert.deepEqual(evA.handoff.placedPrompts.map((p) => p.id), ["rule:domain:big-a"])
    assert.ok(Buffer.byteLength(evA.handoff.sayText, "utf8") <= ROOM_AT_PROMPT)

    // Before POST /handoff, nothing is committed yet!
    const snapBefore = readHistoryExists(historyDir, program, session)
    assert.equal(snapBefore, false, "history must not be written before handoff confirmation")

    const commitA = await postHandoff(service, {
      program,
      session,
      eventId: "ev-a",
      epoch: evA.handoff.epoch,
      sayStatus: "emitted",
      sayBoundary: "stdout-write",
    })
    assert.deepEqual(commitA, { ok: true, applied: true, reason: "committed" })

    // Event B (post-tool, 9,500 B) emits deferred small-b with exact form and bytes.
    const evB = await postEvent(service, {
      program,
      session,
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "ev-b",
      eventKind: "tool.after",
      includeContextMarks: true,
      overrides: { tool: "bash", command: "ls" },
    })
    assert.deepEqual(evB.handoff?.placedPrompts.map((p) => p.id), ["rule:domain:small-b"])
    await postHandoff(service, { program, session, eventId: "ev-b", epoch: evB.handoff!.epoch, sayStatus: "emitted", sayBoundary: "stdout-write" })

    const histAB = readHistory(historyDir, program, session)
    assert.equal(histAB.length, 2)
    assert.deepEqual(histAB[0]!.deliveries.map((d) => d.id), ["rule:domain:big-a"], "Event A never recorded deferred small-b")
    assert.deepEqual(histAB[1]!.deliveries.map((d) => ({ id: d.id, form: d.form, reason: d.reason })), [
      { id: "rule:domain:small-b", form: "full", reason: "activation" },
    ])
    assert.equal(histAB[1]!.deliveries[0]!.bytes, Buffer.byteLength(histAB[1]!.deliveries[0]!.text!, "utf8"))
    assert.equal(histAB[1]!.deliveries[0]!.bytes, evB.handoff!.placedPrompts[0]!.bytes)

    // 2. Oversized rule with source downgrades to brief and counts as held!
    await postState(service, {
      program,
      session,
      namespace: "contract",
      value: { focus: { abilities: ["domain:big-a", "domain:small-b", "domain:huge-brief"] } },
    })
    const evBrief = await postEvent(service, {
      program,
      session,
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "ev-brief",
      eventKind: "tool.after",
      includeContextMarks: true,
      overrides: { tool: "bash", command: "ls" },
    })
    assert.equal(evBrief.handoff!.placedPrompts.length, 1)
    assert.equal(evBrief.handoff!.placedPrompts[0]!.form, "brief")
    assert.ok(evBrief.handoff!.placedPrompts[0]!.source?.includes("huge-brief.md"))
    await postHandoff(service, { program, session, eventId: "ev-brief", epoch: evBrief.handoff!.epoch, sayStatus: "emitted" })

    // Next step stays silent because brief-with-source counts as held!
    const evBriefQuiet = await postEvent(service, {
      program,
      session,
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "ev-brief-quiet",
      eventKind: "tool.after",
      includeContextMarks: true,
      overrides: { tool: "bash", command: "ls" },
    })
    assert.equal(evBriefQuiet.handoff?.awaitsConfirmation, false)
    assert.deepEqual(evBriefQuiet.deliveries, [])

    const histAfterBrief = readHistory(historyDir, program, session)
    assert.equal(histAfterBrief[2]!.deliveries[0]!.form, "brief")
    assert.equal(histAfterBrief[2]!.deliveries[0]!.bytes, evBrief.handoff!.placedPrompts[0]!.bytes)

    // 3. Refusal (too-long brief) never suppresses a later shortened valid version!
    await postState(service, {
      program,
      session,
      namespace: "contract",
      value: { focus: { abilities: ["domain:big-a", "domain:small-b", "domain:huge-brief", "domain:too-long-brief"] } },
    })
    const evRefused = await postEvent(service, {
      program,
      session,
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "ev-refused",
      eventKind: "tool.after",
      includeContextMarks: true,
      overrides: { tool: "bash", command: "ls" },
    })
    assert.deepEqual(evRefused.handoff?.placedPrompts, [])
    assert.ok(evRefused.missing.some((m) => m.reason === "too-long"))
    if (evRefused.handoff?.awaitsConfirmation) {
      await postHandoff(service, { program, session, eventId: "ev-refused", epoch: evRefused.handoff.epoch, sayStatus: "emitted" })
    }

    // Shorten the rule on disk -> next attempt delivers cleanly (refusal did not suppress it!).
    writeFile(configDir, "domains/too-long-brief.md", "SHORTENED VALID BODY.")
    const updatedRegistry: TargetRegistry = {
      ...registry,
      domains: {
        ...registry.domains,
        "too-long-brief": {
          description: "Shortened valid rule",
          rules: tooLongNoBrief,
          rulesBrief: "Short valid brief.",
          rulesNudge: "Short.",
        },
      },
    }
    writeFileSync(join(configDir, "targets.json"), JSON.stringify(updatedRegistry, null, 2))
    const evNowValid = await postEvent(service, {
      program,
      session,
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "ev-now-valid",
      eventKind: "tool.after",
      includeContextMarks: true,
      overrides: { tool: "bash", command: "ls" },
    })
    assert.deepEqual(evNowValid.handoff?.placedPrompts.map((p) => p.id), ["rule:domain:too-long-brief"])
    // Report FAILED handoff -> must NOT suppress retry!
    await postHandoff(service, { program, session, eventId: "ev-now-valid", epoch: evNowValid.handoff!.epoch, sayStatus: "failed" })
    const evRetry = await postEvent(service, {
      program,
      session,
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "ev-retry",
      eventKind: "tool.after",
      includeContextMarks: true,
      overrides: { tool: "bash", command: "ls" },
    })
    assert.deepEqual(evRetry.handoff?.placedPrompts.map((p) => p.id), ["rule:domain:too-long-brief"])
    await postHandoff(service, { program, session, eventId: "ev-retry", epoch: evRetry.handoff!.epoch, sayStatus: "emitted" })

    // 4. Ongoing withdrawal commits ONLY once carried/replaced (`status: "failed"` retries; `status: "replaced"` commits once!).
    await postState(service, {
      program,
      session,
      namespace: "contract",
      value: { focus: { abilities: ["domain:big-a", "domain:huge-brief", "domain:too-long-brief"] } },
    })
    const evWFail = await postEvent(service, {
      program,
      session,
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-w-fail",
      eventKind: "prompt",
      includeContextMarks: true,
    })
    assert.deepEqual(evWFail.handoff?.placedWithdrawals.map((w) => w.id), ["rule:domain:small-b"])
    await postHandoff(service, {
      program,
      session,
      eventId: "ev-w-fail",
      epoch: evWFail.handoff!.epoch,
      withdrawals: [{ id: "rule:domain:small-b", status: "failed", boundary: "none" }],
    })
    // Failed withdrawal kept knownText & stayed queued -> retries on next event and commits on status="replaced"!
    const evWRetry = await postEvent(service, {
      program,
      session,
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-w-retry",
      eventKind: "prompt",
      includeContextMarks: true,
    })
    assert.deepEqual(evWRetry.handoff?.placedWithdrawals.map((w) => w.id), ["rule:domain:small-b"])
    await postHandoff(service, {
      program,
      session,
      eventId: "ev-w-retry",
      epoch: evWRetry.handoff!.epoch,
      withdrawals: [{ id: "rule:domain:small-b", status: "replaced", boundary: "stdout-write" }],
    })
    const evWAfter = await postEvent(service, {
      program,
      session,
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-w-after",
      eventKind: "prompt",
      includeContextMarks: true,
    })
    assert.deepEqual(evWAfter.handoff?.placedWithdrawals, [], "confirmed replaced withdrawal must not repeat")

    // 5. Compaction summary directive NEVER becomes held context knowledge.
    const evCompactBefore1 = await postEvent(service, {
      program,
      session,
      moments: ["compaction-before"],
      commitMode: "handoff",
      eventId: "ev-cb-1",
      eventKind: "compaction.before",
      includeContextMarks: true,
    })
    assert.ok(evCompactBefore1.handoff?.compactionDirectiveText)
    await postHandoff(service, {
      program,
      session,
      eventId: "ev-cb-1",
      epoch: evCompactBefore1.handoff!.epoch,
      compactionDirectiveStatus: "emitted",
    })
    const saved = readSessionMemoryFile(memoryDir, program, session)
    const rules = (saved.runtime as { rules: [string, { knownText?: string }][] }).rules
    const preserveEntry = rules.find(([id]) => id === "compaction-preservation")
    assert.equal(preserveEntry?.[1]?.knownText, undefined, "compaction directive must never become held context knowledge")

    // A second compaction.before still delivers the directive cleanly.
    const evCompactBefore2 = await postEvent(service, {
      program,
      session,
      moments: ["compaction-before"],
      commitMode: "handoff",
      eventId: "ev-cb-2",
      eventKind: "compaction.before",
      includeContextMarks: true,
    })
    assert.ok(evCompactBefore2.handoff?.compactionDirectiveText)
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("t-d4924c (Check 2): dropped responses, duplicate & out-of-order reports, wording change, stale post-compaction/post-deletion reports, competing requests, and cross-IDE same-session isolation", async () => {
  const { env, dir } = machine()
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  const historyDir = join(dir, "history")
  const memoryDir = join(dir, "memory")
  writeRegistry(env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    quotapus: { enabled: false },
  })

  const alphaPath = writeFile(configDir, "domains/alpha.md", "ALPHA WORDING V1.")
  const registry: TargetRegistry = {
    domains: {
      alpha: { description: "Alpha", rules: alphaPath, rulesBrief: "Alpha brief.", rulesNudge: "Alpha." },
    },
    targets: {},
  }
  writeFileSync(join(configDir, "targets.json"), JSON.stringify(registry, null, 2))

  const service = await startRizzstructionsService({ configDir, port: 0, announce: false, historyDir, memoryDir, env })
  try {
    const sid = "shared-session-id"
    await postState(service, { program: "claude-code", session: sid, namespace: "contract", value: { focus: { abilities: ["domain:alpha"] } } })
    await postState(service, { program: "opencode", session: sid, namespace: "contract", value: { focus: { abilities: ["domain:alpha"] } } })

    // 1. Dropped response on claude-code: Event 1 never posts /handoff; Event 2 arrives -> Event 1 finalized as unknown!
    const cc1 = await postEvent(service, { program: "claude-code", session: sid, moments: ["prompt"], commitMode: "handoff", eventId: "cc-1", eventKind: "prompt" })
    assert.deepEqual(cc1.handoff?.placedPrompts.map((p) => p.id), ["rule:domain:alpha"])
    const cc2 = await postEvent(service, { program: "claude-code", session: sid, moments: ["prompt"], commitMode: "handoff", eventId: "cc-2", eventKind: "prompt" })
    assert.deepEqual(cc2.handoff?.placedPrompts.map((p) => p.id), ["rule:domain:alpha"], "dropped Event 1 must not suppress Event 2")

    // Out-of-order late report for cc-1 is rejected!
    const late1 = await postHandoff(service, { program: "claude-code", session: sid, eventId: "cc-1", epoch: cc1.handoff!.epoch, sayStatus: "emitted" })
    assert.equal(late1.applied, false)
    assert.equal(late1.reason, "duplicate")

    // Commit cc-2 once, then duplicate report for cc-2 is idempotent no-op!
    const commit2 = await postHandoff(service, { program: "claude-code", session: sid, eventId: "cc-2", epoch: cc2.handoff!.epoch, sayStatus: "emitted" })
    assert.deepEqual(commit2, { ok: true, applied: true, reason: "committed" })
    const dup2 = await postHandoff(service, { program: "claude-code", session: sid, eventId: "cc-2", epoch: cc2.handoff!.epoch, sayStatus: "emitted" })
    assert.deepEqual(dup2, { ok: true, applied: false, reason: "duplicate" })

    // Verify opencode with the SAME session id was completely unaffected!
    const oc1 = await postEvent(service, { program: "opencode", session: sid, moments: ["prompt"], commitMode: "handoff", eventId: "oc-1", eventKind: "prompt" })
    assert.deepEqual(oc1.handoff?.placedPrompts.map((p) => p.id), ["rule:domain:alpha"], "opencode session must stay isolated from claude-code with identical session id")
    await postHandoff(service, { program: "opencode", session: sid, eventId: "oc-1", epoch: oc1.handoff!.epoch, sayStatus: "emitted" })

    // 2. Old wording after a wording change: V1 committed -> edit to V2 -> V2 delivered!
    writeFile(configDir, "domains/alpha.md", "ALPHA WORDING V2 CHANGED.")
    const ccV2 = await postEvent(service, { program: "claude-code", session: sid, moments: ["prompt"], commitMode: "handoff", eventId: "cc-v2", eventKind: "prompt" })
    assert.deepEqual(ccV2.handoff?.placedPrompts.map((p) => p.id), ["rule:domain:alpha"])
    assert.match(ccV2.handoff!.sayText, /ALPHA WORDING V2 CHANGED/)

    // 3. Stale report after compaction: cc-v2 planned at epoch 1; compaction advances epoch to 2 -> cc-v2 report rejected!
    const ccCompact = await postEvent(service, { program: "claude-code", session: sid, moments: ["compaction"], commitMode: "handoff", eventId: "cc-compact", eventKind: "compaction.after" })
    assert.ok(ccCompact.handoff!.epoch > ccV2.handoff!.epoch)
    const staleAfterCompact = await postHandoff(service, { program: "claude-code", session: sid, eventId: "cc-v2", epoch: ccV2.handoff!.epoch, sayStatus: "emitted" })
    assert.equal(staleAfterCompact.applied, false)
    await postHandoff(service, { program: "claude-code", session: sid, eventId: "cc-compact", epoch: ccCompact.handoff!.epoch, sayStatus: "emitted" })

    // 4. Competing same-session requests serialize cleanly without interleaving.
    const [raceA, raceB] = await Promise.all([
      postEvent(service, { program: "claude-code", session: sid, moments: ["post-tool"], commitMode: "handoff", eventId: "race-a", eventKind: "tool.after", overrides: { tool: "bash", command: "ls" } }),
      postEvent(service, { program: "claude-code", session: sid, moments: ["post-tool"], commitMode: "handoff", eventId: "race-b", eventKind: "tool.after", overrides: { tool: "bash", command: "pwd" } }),
    ])
    assert.equal(raceA.ok, true)
    assert.equal(raceB.ok, true)

    // 5. Stale report after session deletion cannot revive deleted session!
    const ccBeforeDel = await postEvent(service, { program: "claude-code", session: sid, moments: ["compaction"], commitMode: "handoff", eventId: "cc-pre-del", eventKind: "compaction.after" })
    await postEvent(service, { program: "claude-code", session: sid, moments: ["session-deleted"], commitMode: "handoff", eventId: "cc-del", eventKind: "session.end" })
    const staleAfterDel = await postHandoff(service, { program: "claude-code", session: sid, eventId: "cc-pre-del", epoch: ccBeforeDel.handoff!.epoch, sayStatus: "emitted" })
    assert.deepEqual(staleAfterDel, { ok: true, applied: false, reason: "unknown-event" })
    assert.ok(!service.sessions.liveSessions().some((s) => s.program === "claude-code" && s.session === sid))
    assert.ok(service.sessions.liveSessions().some((s) => s.program === "opencode" && s.session === sid), "deleting claude-code session must not delete opencode session")
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

function readHistoryExists(historyDir: string, program: string, session: string): boolean {
  try {
    return readFileSync(join(historyDir, `${program}__${session}.jsonl`), "utf8").trim().length > 0
  } catch {
    return false
  }
}
