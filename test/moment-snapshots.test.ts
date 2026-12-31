/**
 * Per-moment active prompt snapshots, step counters, sequence numbers, and outcome/request logging
 * for multi-moment requests such as compaction plus another moment (t-92db2a, SRQ-RIZ-051, SRQ-RIZ-064).
 */
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  startRizzstructionsService,
  type InjectionStepRecord,
  type RizzstructionsService,
  type ServiceEventAnswer,
  type ServiceEventRequest,
  type TargetRegistry,
} from "../src/index.js"
import { closeLogger, createRizzstructionsLogger, setLogger } from "../src/logging/logger.js"
import { archiveOf } from "./log-archive.js"
import { machine, writeRegistry } from "./rizzplays-test-machine.js"

const COMPLETE_FORMS = { full: "Full body.", brief: "Brief body.", nudge: "Nudge." }

function readSessionRecords(historyDir: string, program: string, session: string): InjectionStepRecord[] {
  const file = join(historyDir, `${program}__${session}.jsonl`)
  return readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as InjectionStepRecord)
}

async function postEvent(service: RizzstructionsService, request: ServiceEventRequest): Promise<ServiceEventAnswer> {
  const response = await fetch(`${service.url}/event`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  })
  assert.equal(response.status, 200)
  return (await response.json()) as ServiceEventAnswer
}

async function postState(
  service: RizzstructionsService,
  program: string,
  session: string,
  namespace: string,
  value: unknown,
): Promise<void> {
  const response = await fetch(`${service.url}/state`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ program, session, namespace, value }),
  })
  assert.equal(response.status, 200)
}

function eventLinesOf(archive: string, eventName: string): string[] {
  return archive.split("\n").filter((line) => line.includes(`event=${eventName}`))
}

test("SRQ-RIZ-051 + SRQ-RIZ-064: compaction plus another moment in one request records per-moment active ids, steps, sequence numbers (including empty moments) and preserves outcome/request logging rules", async () => {
  const { env, dir } = machine()
  const historyDir = join(dir, "history")
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  writeRegistry(env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    quotapus: { enabled: false },
  })

  const registry: TargetRegistry = {
    general: {
      reminders: [
        {
          id: "stay-calm",
          title: "Stay calm",
          situation: "working in a focused calm scope",
          triggers: [{ promptMatches: "calm-start" }],
          forms: COMPLETE_FORMS,
        },
        {
          id: "deploy-check",
          title: "Deploy check",
          situation: "deploying a service",
          triggers: [{ tools: ["deploy"] }],
          forms: COMPLETE_FORMS,
        },
      ],
      conditionalInstructions: [
        {
          id: "deploy-guard",
          label: "Deploy guard",
          on: ["prompt"],
          trigger: { when: { promptMatches: "launch-now" }, followUpAction: "Verify rollout health." },
          forms: COMPLETE_FORMS,
        },
      ],
    },
    targets: {},
  }
  writeFileSync(join(configDir, "targets.json"), JSON.stringify(registry, null, 2))

  setLogger(createRizzstructionsLogger({ dir, env: {}, console: false }))
  const service = await startRizzstructionsService({ configDir, port: 0, announce: false, historyDir, env })
  try {
    // 1. Empty compaction + activating prompt in one request.
    await postEvent(service, {
      program: "opencode",
      session: "s-empty-compaction",
      moments: ["prompt"],
      overrides: { prompt: "idle greeting" },
    })
    await postEvent(service, {
      program: "opencode",
      session: "s-empty-compaction",
      moments: ["compaction", "prompt"],
      overrides: { prompt: "launch-now" },
    })

    // 2. Non-empty compaction (focus withdrawal + compaction re-delivery) + empty post-tool moment.
    await postState(service, "opencode", "s-empty-tail", "contract", {
      focus: { abilities: ["reminder:deploy-check"] },
    })
    await postEvent(service, {
      program: "opencode",
      session: "s-empty-tail",
      moments: ["prompt"],
      overrides: { prompt: "calm-start" },
    })
    await postState(service, "opencode", "s-empty-tail", "contract", {
      focus: { abilities: [] },
    })
    await postEvent(service, {
      program: "opencode",
      session: "s-empty-tail",
      moments: ["compaction", "post-tool"],
      overrides: { tool: "read", path: "/tmp/readme.md" },
    })

    // 3. Deferred observeOnly compaction flushed on next speakable prompt (["compaction", "prompt"]).
    await postEvent(service, {
      program: "opencode",
      session: "s-deferred-compact",
      moments: ["prompt"],
      overrides: { prompt: "calm-start" },
    })
    await postEvent(service, {
      program: "opencode",
      session: "s-deferred-compact",
      moments: ["compaction"],
      observeOnly: true,
    })
    await postEvent(service, {
      program: "opencode",
      session: "s-deferred-compact",
      moments: ["prompt"],
      overrides: { prompt: "launch-now" },
    })

    // 4. Existing request logging rules: zero-moment -> request.answered; invalid body -> request.refused.
    await postEvent(service, { program: "opencode", session: "s-zero-moments", moments: [] })
    const refused = await fetch(`${service.url}/event`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ program: "opencode" }),
    })
    assert.equal(refused.status, 400)
  } finally {
    await service.close()
    closeLogger(0)
  }

  try {
    const recordsA = readSessionRecords(historyDir, "opencode", "s-empty-compaction")
    assert.equal(recordsA.length, 3)
    assert.deepEqual(
      recordsA.map(({ seq, step, moment, activePrompts, deliveries }) => ({
        seq,
        step,
        moment,
        activeIds: activePrompts.map((p) => p.id).sort(),
        deliveryIds: deliveries.map((d) => d.id),
      })),
      [
        { seq: 1, step: 1, moment: "prompt", activeIds: [], deliveryIds: [] },
        { seq: 2, step: 1, moment: "compaction", activeIds: [], deliveryIds: [] },
        { seq: 3, step: 2, moment: "prompt", activeIds: ["general:deploy-guard"], deliveryIds: ["general:deploy-guard"] },
      ],
    )

    const recordsB = readSessionRecords(historyDir, "opencode", "s-empty-tail")
    assert.equal(recordsB.length, 3)
    assert.deepEqual(
      recordsB.map(({ seq, step, moment, activePrompts, deliveries }) => ({
        seq,
        step,
        moment,
        activeIds: activePrompts.map((p) => p.id).sort(),
        deliveryIds: deliveries.map((d) => d.id),
      })),
      [
        { seq: 1, step: 1, moment: "prompt", activeIds: ["reminder:deploy-check", "reminder:stay-calm"], deliveryIds: ["reminder:stay-calm", "reminder:deploy-check"] },
        { seq: 2, step: 1, moment: "compaction", activeIds: ["reminder:stay-calm"], deliveryIds: ["reminder:stay-calm"] },
        { seq: 3, step: 2, moment: "post-tool", activeIds: ["reminder:stay-calm"], deliveryIds: [] },
      ],
    )
    assert.deepEqual(
      recordsB[1]!.deliveries.map(({ id, form, reason }) => ({ id, form, reason })),
      [
        { id: "reminder:stay-calm", form: "full", reason: "compaction" },
      ],
    )
    assert.deepEqual(recordsB[1]!.transitions, [{ id: "reminder:deploy-check", kind: "deactivated", reason: "focus" }])
    assert.deepEqual(recordsB[2]!.transitions, [])

    const recordsC = readSessionRecords(historyDir, "opencode", "s-deferred-compact")
    assert.equal(recordsC.length, 3)
    assert.deepEqual(
      recordsC.map(({ seq, step, moment, activePrompts }) => ({
        seq,
        step,
        moment,
        activeIds: activePrompts.map((p) => p.id).sort(),
      })),
      [
        { seq: 1, step: 1, moment: "prompt", activeIds: ["reminder:stay-calm"] },
        { seq: 2, step: 1, moment: "compaction", activeIds: ["reminder:stay-calm"] },
        { seq: 3, step: 2, moment: "prompt", activeIds: ["general:deploy-guard", "reminder:stay-calm"] },
      ],
    )

    const archive = archiveOf(join(dir, "_clog"))

    const linesA = eventLinesOf(archive, "rizzstructions.event.answered").filter((line) =>
      line.includes("session=s-empty-compaction"),
    )
    assert.equal(linesA.length, 3)
    assert.ok(
      linesA.some(
        (line) =>
          line.includes("moment=compaction") &&
          line.includes("step=1") &&
          line.includes("seq=1") &&
          line.includes("deliveries=0") &&
          line.includes("tokens=0") &&
          line.includes("method=POST") &&
          line.includes("route=/event") &&
          line.includes("status=200"),
      ),
      `empty compaction outcome line must carry step=1 seq=1 deliveries=0:\n${linesA.join("\n")}`,
    )
    assert.ok(
      linesA.some(
        (line) =>
          line.includes("moment=prompt") &&
          line.includes("step=2") &&
          line.includes("seq=2") &&
          line.includes("deliveries=1") &&
          line.includes("method=POST") &&
          line.includes("route=/event") &&
          line.includes("status=200"),
      ),
      `prompt outcome line must carry step=2 seq=2 deliveries=1:\n${linesA.join("\n")}`,
    )

    const linesB = eventLinesOf(archive, "rizzstructions.event.answered").filter((line) =>
      line.includes("session=s-empty-tail"),
    )
    assert.equal(linesB.length, 3)
    assert.ok(linesB.some((line) => line.includes("moment=compaction") && line.includes("step=1") && line.includes("seq=1")))
    assert.ok(
      linesB.some(
        (line) =>
          line.includes("moment=post-tool") &&
          line.includes("step=2") &&
          line.includes("seq=2") &&
          line.includes("deliveries=0") &&
          line.includes("tokens=0"),
      ),
      `empty post-tool outcome line must carry step=2 seq=2 deliveries=0:\n${linesB.join("\n")}`,
    )

    const requestAnsweredEvent = eventLinesOf(archive, "rizzstructions.request.answered").filter((line) =>
      line.includes("route=/event"),
    )
    assert.equal(requestAnsweredEvent.length, 1, `only zero-moment POST /event should emit request.answered:\n${requestAnsweredEvent.join("\n")}`)
    assert.equal(
      eventLinesOf(archive, "rizzstructions.event.answered").filter((line) => line.includes("session=s-zero-moments")).length,
      0,
    )

    const requestRefusedEvent = eventLinesOf(archive, "rizzstructions.request.refused").filter((line) =>
      line.includes("route=/event"),
    )
    assert.equal(requestRefusedEvent.length, 1)
    assert.ok(requestRefusedEvent[0]!.includes("status=400"))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
