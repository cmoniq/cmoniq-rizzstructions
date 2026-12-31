/**
 * Generic advice delivery state, multi-IDE single-snapshot, deferral/supersession/failure
 * non-suppression, and restart-persistence tests (`t-7da6b6`, `SRQ-RIZ-079`, `SRQ-RIZ-109`).
 */

import assert from "node:assert/strict"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { describe, it } from "node:test"
import { fileURLToPath } from "node:url"
import {
  rizzplayPath,
  writeStoredRizzplay,
  type Rizzplay,
  type RizzplayContribution,
} from "@cmoniq/cmoniq-rizzler"
import { RizzstructionsEngine } from "../src/core/engine.js"
import {
  GenericAdviceDeliveryState,
  parseGenericAdviceDeliveryEffect,
} from "../src/service/session-quota-advice-state.js"
import { SessionMemory } from "../src/service/session-memory.js"
import { startRizzstructionsService } from "../src/service/server.js"
import {
  createContributionTestMachine,
  getJson,
  postJson,
} from "./contribution-companion-fixture.js"

const THIS_DIR = dirname(fileURLToPath(import.meta.url))
const RIZZSTRUCTIONS_ROOT = resolve(THIS_DIR, "../..")
const QUOTAPUS_BUNDLED_RIZZDECK = resolve(RIZZSTRUCTIONS_ROOT, "../quotapus/rizzdeck")
const QUOTAPUS_BUNDLED_RIZZPLAY = resolve(RIZZSTRUCTIONS_ROOT, "../quotapus/rizzplay/quotapus.json")

/** Install Quotapus's real bundled rizzplay (`rizzplay/quotapus.json`) into the isolated test machine. */
function installBundledQuotapusRizzplay(env: NodeJS.ProcessEnv): RizzplayContribution {
  const rizzplay = JSON.parse(readFileSync(QUOTAPUS_BUNDLED_RIZZPLAY, "utf8")) as Rizzplay
  const contribution = rizzplay.contributions?.find((entry) => entry.ref === "quotapus/quota-advice")
  assert.ok(contribution, "bundled quotapus/rizzplay/quotapus.json must define quotapus/quota-advice")

  const storedPath = rizzplayPath(env, "quotapus", "any")
  writeStoredRizzplay(storedPath, {
    tool: "quotapus",
    surface: "any",
    inputHash: rizzplay.inputHash,
    compiledAt: new Date().toISOString(),
    rizzplay,
  })
  const registryPath = env.CMONIQ_TOOLS_FILE!
  const registry = JSON.parse(readFileSync(registryPath, "utf8")) as {
    version: number
    tools: Record<string, Record<string, unknown>>
  }
  registry.tools.quotapus = {
    package: "@cmoniq/cmoniq-quotapus",
    enabled: true,
    governedBy: "rizzstructions",
    rizzdeck: QUOTAPUS_BUNDLED_RIZZDECK,
    rizzplays: [storedPath],
  }
  writeFileSync(registryPath, JSON.stringify(registry, null, 2), "utf8")
  return contribution
}

function quotaContributionBody(
  compiled: RizzplayContribution,
  spec: {
    readonly revision: number
    readonly subscription: string
    readonly label: string
    readonly pool: string
    readonly reason: string
    readonly activeSubscription: string
    readonly excludePrograms?: readonly string[]
  },
) {
  const nowIso = new Date().toISOString()
  return {
    program: "quotapus",
    scope: "machine" as const,
    contribute: {
      owner: "quotapus",
      id: "quota-advice",
      revision: spec.revision,
      contract: 1,
      content: { ref: compiled.ref, digest: compiled.digest },
      facts: {
        targetKey: `${spec.subscription}/${spec.pool}`,
        topSubscription: spec.subscription,
        topLabel: spec.label,
        topPool: spec.pool,
        topReason: spec.reason,
        activeSubscription: spec.activeSubscription,
        activeContext: `${spec.activeSubscription} (lower priority or unavailable)`,
        dismissCommand: `quotapus advise dismiss --subscription ${spec.subscription}`,
      },
      observedAt: nowIso,
      expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
      ...(spec.excludePrograms?.length ? { match: { excludePrograms: spec.excludePrograms } } : {}),
    },
  }
}

function writeCrowdedOpeningTargets(configDir: string): void {
  const fillerReminders = [
    {
      id: "big-filler-1",
      title: "Big filler 1",
      priority: "critical",
      forms: { full: "X".repeat(6500), brief: "Big filler 1 brief.", nudge: "Big filler 1." },
    },
    ...Array.from({ length: 16 }, (_, idx) => ({
      id: `pad-filler-${idx + 1}`,
      title: `Pad ${idx + 1}`,
      priority: "critical",
      forms: { full: "Y".repeat(12), brief: `P${idx + 1}`, nudge: `P${idx + 1}` },
    })),
  ]
  writeFileSync(
    join(configDir, "targets.json"),
    JSON.stringify({ general: { reminders: fillerReminders }, targets: {} }, null, 2),
    "utf8",
  )
}

describe("t-7da6b6: generic advice delivery state (zero quota or provider knowledge)", () => {
  it("contains zero quota or provider knowledge in src/service/session-quota-advice-state.ts", () => {
    const source = readFileSync(
      join(RIZZSTRUCTIONS_ROOT, "src/service/session-quota-advice-state.ts"),
      "utf8",
    )
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")
    const forbidden =
      /\b(?:quotapus|claude|openai|google|minimax|primaryUrgency|dismissals|recommended|subscription|topAdviceTargetKey)\b|["']quota-advice["']/gi
    const hits = [...code.matchAll(forbidden)].map((m) => m[0])
    assert.deepEqual(hits, [], `session-quota-advice-state.ts must stay generic, found: ${hits.join(", ")}`)
  })

  it("tracks opaque targets, drops superseded queued effects, ignores stale commits, and survives restart via SessionMemory", () => {
    const machine = createContributionTestMachine("riz-generic-state-")
    try {
      const memoryDir = join(machine.dir, "memory")
      mkdirSync(memoryDir, { recursive: true })
      const mem1 = new SessionMemory(memoryDir)
      const state1 = new GenericAdviceDeliveryState(mem1.advisedTargets, {
        namespace: "custom-advice",
        effectKind: "custom-tip",
        companion: "custom-owner",
        activeTargetKeyOf: (snap) => {
          const rec = snap as { activeId?: unknown } | undefined
          return typeof rec?.activeId === "string" ? rec.activeId : undefined
        },
      })

      state1.publishMachineState({
        scope: "machine",
        program: "custom-owner",
        namespace: "custom-advice",
        value: { activeId: "target-a", note: "opaque" },
      })
      const effectA = parseGenericAdviceDeliveryEffect(
        { companion: "custom-owner", kind: "custom-tip", targetKey: "target-a" },
        { companion: "custom-owner", effectKind: "custom-tip" },
      )!
      assert.equal(state1.isQueuedEffectStillValid(effectA), true)

      // Supersede active target before effectA commits: queued effectA becomes invalid,
      // and a stale commit of effectA records ONLY target-a (never silencing target-b).
      state1.publishMachineState({
        scope: "machine",
        program: "custom-owner",
        namespace: "custom-advice",
        value: { activeId: "target-b", note: "newer" },
      })
      assert.equal(state1.isQueuedEffectStillValid(effectA), false)
      state1.commitDeliveryEffect("ide-a:s1", effectA)
      assert.equal(state1.isTargetSuppressed("ide-a:s1", "target-a"), true)
      assert.equal(state1.isTargetSuppressed("ide-a:s1", "target-b"), false)

      // Confirm target-b and persist to SessionMemory, then restart with fresh SessionMemory.
      const effectB = { companion: "custom-owner", kind: "custom-tip", targetKey: "target-b" }
      state1.commitDeliveryEffect("ide-a:s1", effectB)
      const engine1 = new RizzstructionsEngine()
      engine1.noteUserPrompt("ide-a:s1")
      mem1.keep(engine1, "ide-a:s1")

      const mem2 = new SessionMemory(memoryDir)
      const engine2 = new RizzstructionsEngine()
      mem2.recall(engine2, "ide-a:s1")
      const state2 = new GenericAdviceDeliveryState(mem2.advisedTargets, {
        namespace: "custom-advice",
        effectKind: "custom-tip",
        companion: "custom-owner",
        activeTargetKeyOf: (snap) => (snap as { activeId?: string } | undefined)?.activeId,
      })
      assert.equal(state2.isTargetSuppressed("ide-a:s1", "target-b"), true)
      assert.equal(state2.isTargetSuppressed("ide-a:s1", "target-c"), false)
    } finally {
      rmSync(machine.dir, { recursive: true, force: true })
    }
  })

  it("uses one Quotapus snapshot across two IDEs with different subscriptions and gives each the right outcome", async (t) => {
    if (!existsSync(QUOTAPUS_BUNDLED_RIZZPLAY)) {
      t.skip("sibling quotapus rizzplay is unavailable in standalone repository")
      return
    }
    const machine = createContributionTestMachine("riz-multi-ide-")
    const compiled = installBundledQuotapusRizzplay(machine.env)
    const service = await startRizzstructionsService({ configDir: machine.configDir, env: machine.env })
    try {
      // Snapshot A: claude #1 (2.5), google #2 (2.2 -> below 1.25x), openai exhausted.
      // Quotapus excludes claude-code (#1) and antigravity (google < 1.25x) in one machine publication.
      const pubA = await postJson(
        service.url,
        "/state",
        quotaContributionBody(compiled, {
          revision: 1,
          subscription: "claude",
          label: "Claude",
          pool: "general",
          reason: "57% week left (resets in 1d 16h, 1.49%/h)",
          activeSubscription: "openai",
          excludePrograms: ["claude-code", "antigravity"],
        }),
      )
      assert.equal(pubA.status, 200, JSON.stringify(pubA.json))

      // IDE 1 (codex / openai): eligible -> receives quota-advice!
      const codexEv = await postJson(service.url, "/event", {
        program: "codex",
        session: "ses-codex-1",
        moments: ["prompt"],
        commitMode: "handoff",
        eventId: "codex-1",
        eventKind: "prompt",
        overrides: { prompt: "Inspect build failure." },
      })
      const codexPlaced = (codexEv.json.handoff as { placedPrompts: { id: string; text: string }[] }).placedPrompts
      const codexTip = codexPlaced.find((p) => p.id === "quota-advice")
      assert.ok(codexTip, "codex (openai) should receive quota-advice from the shared snapshot")
      assert.match(codexTip.text, /Claude \/ general/)
      assert.match(codexTip.text, /quotapus advise dismiss --subscription claude/)

      // IDE 2 (antigravity / google, below 1.25x margin): silent!
      const agySilent = await postJson(service.url, "/event", {
        program: "antigravity",
        session: "ses-agy-1",
        moments: ["prompt"],
        commitMode: "handoff",
        eventId: "agy-1",
        eventKind: "prompt",
        overrides: { prompt: "Inspect build failure." },
      })
      assert.equal(
        (agySilent.json.handoff as { placedPrompts: { id: string }[] }).placedPrompts.some((p) => p.id === "quota-advice"),
        false,
        "antigravity (google, below 1.25x) must stay silent on snapshot A",
      )

      // Snapshot B: claude #1 (2.5) now outranks google (1.5 -> 1.67x) as well -> only claude-code excluded.
      const pubB = await postJson(
        service.url,
        "/state",
        quotaContributionBody(compiled, {
          revision: 2,
          subscription: "claude",
          label: "Claude",
          pool: "general",
          reason: "57% week left (resets in 1d 16h, 1.49%/h)",
          activeSubscription: "your active subscription",
          excludePrograms: ["claude-code"],
        }),
      )
      assert.equal(pubB.status, 200)

      // IDE 2 (antigravity / google) now receives quota-advice; IDE 3 (claude-code / claude) stays silent!
      const agyFired = await postJson(service.url, "/event", {
        program: "antigravity",
        session: "ses-agy-2",
        moments: ["prompt"],
        commitMode: "handoff",
        eventId: "agy-2",
        eventKind: "prompt",
        overrides: { prompt: "Continue refactor." },
      })
      assert.ok(
        (agyFired.json.handoff as { placedPrompts: { id: string }[] }).placedPrompts.some((p) => p.id === "quota-advice"),
        "antigravity (google, >= 1.25x) should receive quota-advice on snapshot B",
      )

      const claudeSilent = await postJson(service.url, "/event", {
        program: "claude-code",
        session: "ses-claude-1",
        moments: ["prompt"],
        commitMode: "handoff",
        eventId: "claude-1",
        eventKind: "prompt",
        overrides: { prompt: "Continue refactor." },
      })
      assert.equal(
        (claudeSilent.json.handoff as { placedPrompts: { id: string }[] }).placedPrompts.some((p) => p.id === "quota-advice"),
        false,
        "claude-code (already on #1) must stay silent",
      )
    } finally {
      await service.close()
      rmSync(machine.dir, { recursive: true, force: true })
    }
  })

  it("never lets a deferred, superseded, or failed recommendation silence a newer target", async (t) => {
    if (!existsSync(QUOTAPUS_BUNDLED_RIZZPLAY)) {
      t.skip("sibling quotapus rizzplay is unavailable in standalone repository")
      return
    }
    const machine = createContributionTestMachine("riz-defer-fail-")
    writeCrowdedOpeningTargets(machine.configDir)
    const compiled = installBundledQuotapusRizzplay(machine.env)
    const service = await startRizzstructionsService({ configDir: machine.configDir, env: machine.env })
    try {
      // 1. Deferred then superseded while queued: rev 1 (claude/general) defers on Turn 1;
      //    rev 2 (google/gemini) arrives before Turn 2 -> stale rev 1 dropped, rev 2 delivered!
      await postJson(
        service.url,
        "/state",
        quotaContributionBody(compiled, {
          revision: 1,
          subscription: "claude",
          label: "Claude",
          pool: "general",
          reason: "57% week left",
          activeSubscription: "openai",
          excludePrograms: ["claude-code"],
        }),
      )
      const def1 = await postJson(service.url, "/event", {
        program: "codex",
        session: "ses-deferred",
        moments: ["prompt"],
        commitMode: "handoff",
        eventId: "def-1",
        eventKind: "prompt",
        overrides: { prompt: "Opening prompt." },
      })
      const hDef1 = def1.json.handoff as { epoch: number; deferredOrigins: string[] }
      assert.ok(hDef1.deferredOrigins.includes("quota-advice"), "rev 1 should defer behind crowded opening reminders")
      await postJson(service.url, "/handoff", {
        program: "codex",
        session: "ses-deferred",
        eventId: "def-1",
        epoch: hDef1.epoch,
        sayStatus: "emitted",
        sayBoundary: "stdout-write",
      })

      await postJson(
        service.url,
        "/state",
        quotaContributionBody(compiled, {
          revision: 2,
          subscription: "google",
          label: "Google",
          pool: "gemini",
          reason: "92% week left",
          activeSubscription: "openai",
          excludePrograms: ["antigravity"],
        }),
      )
      const def2 = await postJson(service.url, "/event", {
        program: "codex",
        session: "ses-deferred",
        moments: ["prompt"],
        commitMode: "handoff",
        eventId: "def-2",
        eventKind: "prompt",
        overrides: { prompt: "Second prompt." },
      })
      const hDef2 = def2.json.handoff as { sayText: string; placedPrompts: { id: string; text: string }[] }
      assert.equal(hDef2.sayText.includes("Claude / general"), false, "superseded deferred rev 1 must not emit")
      assert.ok(hDef2.sayText.includes("Google / gemini"), "fresh rev 2 must emit after stale deferred rev 1 dropped")

      // 2. Failed handoff AND stale in-flight confirmation never silence retry or newer target!
      const service2 = await startRizzstructionsService({ configDir: join(machine.dir, "plain-playbook"), env: machine.env })
      try {
        mkdirSync(join(machine.dir, "plain-playbook"), { recursive: true })
        await postJson(
          service2.url,
          "/state",
          quotaContributionBody(compiled, {
            revision: 1,
            subscription: "claude",
            label: "Claude",
            pool: "general",
            reason: "57% week left",
            activeSubscription: "openai",
            excludePrograms: ["claude-code"],
          }),
        )

        // Failed handoff on rev 1 -> retry of rev 1 still emits!
        const failEv = await postJson(service2.url, "/event", {
          program: "codex",
          session: "ses-fail",
          moments: ["prompt"],
          commitMode: "handoff",
          eventId: "fail-1",
          eventKind: "prompt",
          overrides: { prompt: "Attempt 1" },
        })
        const hFail = failEv.json.handoff as { epoch: number; placedPrompts: { id: string }[] }
        assert.ok(hFail.placedPrompts.some((p) => p.id === "quota-advice"))
        await postJson(service2.url, "/handoff", {
          program: "codex",
          session: "ses-fail",
          eventId: "fail-1",
          epoch: hFail.epoch,
          sayStatus: "failed",
        })

        // Retry rev 1 plans emission; BEFORE its handoff confirms, rev 2 supersedes it!
        const retryEv = await postJson(service2.url, "/event", {
          program: "codex",
          session: "ses-fail",
          moments: ["prompt"],
          commitMode: "handoff",
          eventId: "fail-2",
          eventKind: "prompt",
          overrides: { prompt: "Attempt 2" },
        })
        const hRetry = retryEv.json.handoff as { epoch: number; placedPrompts: { id: string }[] }
        assert.ok(hRetry.placedPrompts.some((p) => p.id === "quota-advice"), "failed handoff must not silence retry")

        await postJson(
          service2.url,
          "/state",
          quotaContributionBody(compiled, {
            revision: 2,
            subscription: "google",
            label: "Google",
            pool: "gemini",
            reason: "92% week left",
            activeSubscription: "openai",
            excludePrograms: ["antigravity"],
          }),
        )
        // Late confirmation of rev 1 arrives after rev 2 is live -> must NOT silence rev 2!
        await postJson(service2.url, "/handoff", {
          program: "codex",
          session: "ses-fail",
          eventId: "fail-2",
          epoch: hRetry.epoch,
          sayStatus: "emitted",
          sayBoundary: "stdout-write",
        })

        const newTargetEv = await postJson(service2.url, "/event", {
          program: "codex",
          session: "ses-fail",
          moments: ["prompt"],
          commitMode: "handoff",
          eventId: "fail-3",
          eventKind: "prompt",
          overrides: { prompt: "Next turn" },
        })
        assert.ok(
          (newTargetEv.json.handoff as { sayText: string }).sayText.includes("Google / gemini"),
          "stale confirmation of rev 1 must never silence rev 2",
        )
      } finally {
        await service2.close()
      }
    } finally {
      await service.close()
      rmSync(machine.dir, { recursive: true, force: true })
    }
  })

  it("suppresses repeats across service restart after confirmed delivery and resumes when target changes", async (t) => {
    if (!existsSync(QUOTAPUS_BUNDLED_RIZZPLAY)) {
      t.skip("sibling quotapus rizzplay is unavailable in standalone repository")
      return
    }
    const machine = createContributionTestMachine("riz-restart-")
    const memoryDir = join(machine.dir, "session-memory")
    const compiled = installBundledQuotapusRizzplay(machine.env)

    // Service instance 1: deliver rev 1 (claude/general) and confirm handoff.
    const service1 = await startRizzstructionsService({
      configDir: machine.configDir,
      memoryDir,
      env: machine.env,
    })
    try {
      await postJson(
        service1.url,
        "/state",
        quotaContributionBody(compiled, {
          revision: 1,
          subscription: "claude",
          label: "Claude",
          pool: "general",
          reason: "57% week left",
          activeSubscription: "google",
          excludePrograms: ["claude-code"],
        }),
      )
      const ev1 = await postJson(service1.url, "/event", {
        program: "antigravity",
        session: "ses-restart",
        moments: ["prompt"],
        commitMode: "handoff",
        eventId: "r-1",
        eventKind: "prompt",
        overrides: { prompt: "Before restart" },
      })
      const h1 = ev1.json.handoff as { epoch: number; placedPrompts: { id: string; text: string }[] }
      assert.ok(h1.placedPrompts.some((p) => p.id === "quota-advice" && p.text.includes("Claude / general")))
      const conf1 = await postJson(service1.url, "/handoff", {
        program: "antigravity",
        session: "ses-restart",
        eventId: "r-1",
        epoch: h1.epoch,
        sayStatus: "emitted",
        sayBoundary: "stdout-write",
      })
      assert.equal(conf1.json.applied, true)
    } finally {
      await service1.close()
    }

    // Service instance 2 (fresh process with same memoryDir): rev 1 stays suppressed; rev 2 emits!
    const service2 = await startRizzstructionsService({
      configDir: machine.configDir,
      memoryDir,
      env: machine.env,
    })
    try {
      await postJson(
        service2.url,
        "/state",
        quotaContributionBody(compiled, {
          revision: 1,
          subscription: "claude",
          label: "Claude",
          pool: "general",
          reason: "56% week left",
          activeSubscription: "google",
          excludePrograms: ["claude-code"],
        }),
      )
      const statusBeforeEvent = await getJson(
        service2.url,
        "/state?program=antigravity&session=ses-restart&contribution=quotapus/quota-advice",
      )
      assert.equal(
        (statusBeforeEvent.json.contribution as { deliveredRevision?: number; state?: string }).deliveredRevision,
        1,
        "restarted service must recall deliveredRevision before first event",
      )

      const ev2 = await postJson(service2.url, "/event", {
        program: "antigravity",
        session: "ses-restart",
        moments: ["prompt"],
        commitMode: "handoff",
        eventId: "r-2",
        eventKind: "prompt",
        overrides: { prompt: "After restart same target" },
      })
      assert.equal(
        (ev2.json.handoff as { placedPrompts: { id: string }[] }).placedPrompts.some((p) => p.id === "quota-advice"),
        false,
        "confirmed delivery of rev 1 must still suppress repeats after service restart",
      )

      // Target changes to rev 2 (openai/codex) -> delivers cleanly after restart!
      await postJson(
        service2.url,
        "/state",
        quotaContributionBody(compiled, {
          revision: 2,
          subscription: "openai",
          label: "OpenAI",
          pool: "codex",
          reason: "88% week left",
          activeSubscription: "google",
          excludePrograms: ["codex"],
        }),
      )
      const ev3 = await postJson(service2.url, "/event", {
        program: "antigravity",
        session: "ses-restart",
        moments: ["prompt"],
        commitMode: "handoff",
        eventId: "r-3",
        eventKind: "prompt",
        overrides: { prompt: "After restart new target" },
      })
      const h3 = ev3.json.handoff as { placedPrompts: { id: string; text: string }[] }
      assert.ok(h3.placedPrompts.some((p) => p.id === "quota-advice" && p.text.includes("OpenAI / codex")))
    } finally {
      await service2.close()
      rmSync(machine.dir, { recursive: true, force: true })
    }
  })
})
