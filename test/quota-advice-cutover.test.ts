/**
 * Cutover & standalone-runtime verification tests (`t-fa62e0`, `SRQ-RIZ-079`, `SRQ-RIZ-109`).
 *
 * Verifies that:
 * 1. No quota-advice policy, provider mapping, or advice wording remains anywhere in
 *    `rizzstructions/src/`.
 * 2. Legacy `namespace: "quota-advice"` machine state alone never triggers advice delivery.
 * 3. Quota advice is delivered solely through Quotapus's generic contribution (`quotapus/quota-advice`).
 * 4. Standalone `rizzstructions` remains fully functional when Quotapus is completely absent.
 */

import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { describe, it } from "node:test"
import { fileURLToPath } from "node:url"
import {
  rizzplayPath,
  writeStoredRizzplay,
  type Rizzplay,
  type RizzplayContribution,
} from "@cmoniq/cmoniq-rizzler"
import { BUILTIN_ADHERENCE_SPECS, loadAdherenceCatalog } from "../src/adherence/catalog.js"
import { startRizzstructionsService } from "../src/service/server.js"
import { setFocusOfSession } from "../src/tools/focus-command.js"
import { createRizzstructionsTool } from "../src/tools/rizzstructions-tool.js"
import {
  createContributionTestMachine,
  getJson,
  installBeaconFixture,
  postJson,
  writeTestToolsRegistry,
} from "./contribution-companion-fixture.js"

const THIS_DIR = dirname(fileURLToPath(import.meta.url))
const RIZZSTRUCTIONS_ROOT = resolve(THIS_DIR, "../..")
const RIZZSTRUCTIONS_SRC_ROOT = join(RIZZSTRUCTIONS_ROOT, "src")
const QUOTAPUS_BUNDLED_RIZZDECK = resolve(RIZZSTRUCTIONS_ROOT, "../quotapus/rizzdeck")
const QUOTAPUS_BUNDLED_RIZZPLAY = resolve(RIZZSTRUCTIONS_ROOT, "../quotapus/rizzplay/quotapus.json")
const THIRTY_MINUTES_MS = 30 * 60 * 1_000
const FORTY_HOURS_MS = 40 * 3_600_000

function listTypeScriptFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) results.push(...listTypeScriptFiles(full))
    else if (entry.name.endsWith(".ts")) results.push(full)
  }
  return results
}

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
  writeTestToolsRegistry(env, {
    quotapus: {
      package: "@cmoniq/cmoniq-quotapus",
      enabled: true,
      governedBy: "rizzstructions",
      rizzdeck: QUOTAPUS_BUNDLED_RIZZDECK,
      rizzplays: [storedPath],
    },
  })
  return contribution
}

describe("t-fa62e0: quota-advice cutover and standalone rizzstructions runtime", () => {
  it("leaves no quota-advice policy, provider mapping, or advice wording in rizzstructions/src", () => {
    assert.equal(
      existsSync(join(RIZZSTRUCTIONS_SRC_ROOT, "conditional-instructions", "quota-advice.ts")),
      false,
      "retired conditional-instructions/quota-advice.ts must be deleted",
    )
    assert.equal(
      existsSync(join(RIZZSTRUCTIONS_SRC_ROOT, "companions", "quotapus-session-state.ts")),
      false,
      "retired companions/quotapus-session-state.ts must be deleted",
    )
    assert.equal(
      BUILTIN_ADHERENCE_SPECS.some((spec) => spec.id === "quota-advice"),
      false,
      "quota-advice must not be registered as a built-in adherence spec",
    )

    const forbidden =
      /\b(?:evaluateQuotaSwitchNudge|renderQuotaAdviceInstruction|createQuotaAdviceInstruction|inferSubscriptionFromModel|resolveActiveSubscription|topAdviceTargetKey|PROGRAM_SUBSCRIPTION_MAP|QUOTA_ADVICE_RULE_ID|QUOTA_ADVICE_STATE_NAMESPACE|QUOTA_ADVICE_EFFECT_KIND|QUOTA_ADVICE_MAX_AGE_MS|QUOTA_ADVICE_MIN_URGENCY_RATIO|QUOTAPUS_COMPANION_POLICY|QuotapusSessionState|parseQuotaAdviceEffect|SessionQuotaAdviceState)\b|quotapus advise|Quota tip|outranks/g

    const offenders: string[] = []
    for (const file of listTypeScriptFiles(RIZZSTRUCTIONS_SRC_ROOT)) {
      const content = readFileSync(file, "utf8")
      const matches = [...content.matchAll(forbidden)].map((m) => m[0])
      if (matches.length > 0) {
        offenders.push(`${file.slice(RIZZSTRUCTIONS_ROOT.length + 1)}: ${[...new Set(matches)].join(", ")}`)
      }
    }
    assert.deepEqual(offenders, [], `unexpected quota-advice policy/wording found in rizzstructions/src: ${offenders.join("; ")}`)
  })

  it("ignores legacy namespace-only quota-advice payloads and delivers advice solely via Quotapus contributions", async (t) => {
    if (!existsSync(QUOTAPUS_BUNDLED_RIZZPLAY)) {
      t.skip("sibling quotapus rizzplay is unavailable in standalone repository")
      return
    }
    const machine = createContributionTestMachine("riz-cutover-only-")
    const compiled = installBundledQuotapusRizzplay(machine.env)
    const service = await startRizzstructionsService({ configDir: machine.configDir, env: machine.env })
    try {
      const nowMs = Date.now()
      const nowIso = new Date(nowMs).toISOString()

      // 1. Legacy namespace publication alone must NOT trigger any quota-advice delivery.
      const legacyPub = await postJson(service.url, "/state", {
        program: "quotapus",
        scope: "machine",
        namespace: "quota-advice",
        value: {
          readAt: nowIso,
          recommended: [
            {
              rank: 1,
              subscription: "claude",
              label: "Claude",
              pool: "general",
              primaryUrgency: 2.5,
              reason: "57% week left",
              week: { resetAt: new Date(nowMs + FORTY_HOURS_MS).toISOString() },
            },
          ],
          dismissals: [],
        },
      })
      assert.equal(legacyPub.status, 200)

      const legacyEv = await postJson(service.url, "/event", {
        program: "antigravity",
        session: "ses-legacy-ignored",
        moments: ["prompt"],
        commitMode: "handoff",
        eventId: "leg-1",
        eventKind: "prompt",
        overrides: { prompt: "Start task." },
      })
      assert.equal(
        (legacyEv.json.handoff as { placedPrompts: { id: string }[] }).placedPrompts.some((p) => p.id === "quota-advice"),
        false,
        "legacy machine-state namespace alone must never emit quota-advice after cutover",
      )

      // 2. Quotapus generic contribution delivers once on eligible IDE and stays silent on excluded IDE.
      const contribPub = await postJson(service.url, "/state", {
        program: "quotapus",
        scope: "machine",
        contribute: {
          owner: "quotapus",
          id: "quota-advice",
          revision: 1,
          contract: 1,
          content: { ref: compiled.ref, digest: compiled.digest },
          facts: {
            targetKey: "claude/general",
            topSubscription: "claude",
            topLabel: "Claude",
            topPool: "general",
            topReason: "57% week left",
            activeSubscription: "google",
            activeContext: "google (95% week left)",
            dismissCommand: "quotapus advise dismiss --subscription claude",
          },
          observedAt: nowIso,
          expiresAt: new Date(nowMs + THIRTY_MINUTES_MS).toISOString(),
          match: { excludePrograms: ["claude-code"] },
        },
      })
      assert.equal(contribPub.status, 200, JSON.stringify(contribPub.json))

      const agyEv = await postJson(service.url, "/event", {
        program: "antigravity",
        session: "ses-contrib-agy",
        moments: ["prompt"],
        commitMode: "handoff",
        eventId: "c-1",
        eventKind: "prompt",
        overrides: { prompt: "Start task." },
      })
      const agyHandoff = agyEv.json.handoff as { epoch: number; placedPrompts: { id: string; text: string }[] }
      const tip = agyHandoff.placedPrompts.find((p) => p.id === "quota-advice")
      assert.ok(tip, "expected quota-advice delivery from Quotapus contribution")
      assert.match(tip.text, /Claude \/ general/)
      assert.match(tip.text, /quotapus advise dismiss --subscription claude/)
      await postJson(service.url, "/handoff", {
        program: "antigravity",
        session: "ses-contrib-agy",
        eventId: "c-1",
        epoch: agyHandoff.epoch,
        sayStatus: "emitted",
        sayBoundary: "stdout-write",
      })

      // Excluded IDE (#1 subscription) stays silent.
      const claudeEv = await postJson(service.url, "/event", {
        program: "claude-code",
        session: "ses-contrib-claude",
        moments: ["prompt"],
        commitMode: "handoff",
        eventId: "c-2",
        eventKind: "prompt",
        overrides: { prompt: "Start task." },
      })
      assert.equal(
        (claudeEv.json.handoff as { placedPrompts: { id: string }[] }).placedPrompts.some((p) => p.id === "quota-advice"),
        false,
      )

      // Withdrawal silences fresh sessions immediately.
      const withdrawPub = await postJson(service.url, "/state", {
        program: "quotapus",
        scope: "machine",
        contribute: {
          owner: "quotapus",
          id: "quota-advice",
          revision: 2,
          contract: 1,
          withdraw: true,
        },
      })
      assert.equal(withdrawPub.status, 200)
      const afterWithdraw = await postJson(service.url, "/event", {
        program: "antigravity",
        session: "ses-contrib-after-withdraw",
        moments: ["prompt"],
        commitMode: "handoff",
        eventId: "c-3",
        eventKind: "prompt",
        overrides: { prompt: "Fresh session." },
      })
      assert.equal(
        (afterWithdraw.json.handoff as { placedPrompts: { id: string }[] }).placedPrompts.some((p) => p.id === "quota-advice"),
        false,
      )

      // Adherence catalog picks up quota-advice from quotapus rizzplay (not builtin).
      const catalog = loadAdherenceCatalog({ configDir: machine.configDir, env: machine.env })
      assert.equal(catalog.get("quota-advice")?.source, "rizzplay")
    } finally {
      await service.close()
      rmSync(machine.dir, { recursive: true, force: true })
    }
  })

  it("runs fully as a standalone runtime when Quotapus is completely absent", async () => {
    const machine = createContributionTestMachine("riz-standalone-no-quotapus-")
    writeFileSync(
      join(machine.configDir, "targets.json"),
      JSON.stringify(
        {
          general: {
            reminders: [
              {
                id: "standalone-standing",
                title: "Standalone standing reminder",
                priority: "high",
                forms: {
                  full: "Keep standalone rizzstructions healthy without quotapus.",
                  brief: "Keep standalone rizzstructions healthy.",
                  nudge: "Stay healthy.",
                },
              },
            ],
            conditionalInstructions: [
              {
                id: "on-deploy",
                label: "Deploy check",
                on: ["prompt"],
                priority: "normal",
                trigger: { when: { promptMatches: "\\bdeploy\\b" } },
                until: "turn-end",
                forms: {
                  full: "Verify release checks before deploy.",
                  brief: "Verify release checks.",
                  nudge: "Check release.",
                },
              },
            ],
          },
          targets: {},
        },
        null,
        2,
      ),
      "utf8",
    )
    // Explicitly empty tools registry: Quotapus is absent (no registry entry, no rizzplay, no service).
    writeTestToolsRegistry(machine.env, {})
    const beaconMap = installBeaconFixture(machine.env)
    const beaconTip = beaconMap.get("beacon/allowance-tip")!

    const service = await startRizzstructionsService({ configDir: machine.configDir, env: machine.env })
    try {
      const health = await getJson(service.url, "/healthz")
      assert.equal(health.status, 200)
      assert.equal(health.json.ok, true)
      assert.equal(health.json.contributionContract, 1)

      // Adherence catalog works with Quotapus absent and contains no quota-advice entry.
      const catalog = loadAdherenceCatalog({ configDir: machine.configDir, env: machine.env })
      assert.equal(catalog.has("quota-advice"), false)
      assert.equal(catalog.get("reminder:standalone-standing")?.source, "playbook")

      // Unrelated third-party contribution still publishes and delivers cleanly.
      const pub = await postJson(service.url, "/state", {
        program: "claude-code",
        session: "ses-solo",
        contribute: {
          owner: "beacon",
          id: "allowance-tip",
          revision: 1,
          contract: 1,
          content: { ref: beaconTip.ref, digest: beaconTip.digest },
          facts: { itemName: "standalone-ok" },
          observedAt: new Date().toISOString(),
        },
      })
      assert.equal(pub.status, 200)

      const ev = await postJson(service.url, "/event", {
        program: "claude-code",
        session: "ses-solo",
        moments: ["prompt"],
        commitMode: "handoff",
        eventId: "solo-1",
        eventKind: "prompt",
        overrides: { prompt: "Ready to deploy now." },
      })
      const handoff = ev.json.handoff as { epoch: number; placedPrompts: { id: string; text: string }[] }
      const ids = handoff.placedPrompts.map((p) => p.id)
      assert.ok(ids.includes("reminder:standalone-standing"), "standing playbook reminder must deliver")
      assert.ok(ids.includes("general:on-deploy"), "playbook conditional instruction must deliver")
      assert.ok(ids.includes("beacon/allowance-tip"), "unrelated contribution must deliver")
      assert.equal(ids.includes("quota-advice"), false, "absent quotapus must emit no quota-advice")

      // Standalone focus gate via createRizzstructionsTool operates cleanly without Quotapus.
      const tool = createRizzstructionsTool({ configDir: machine.configDir, env: machine.env, logDir: null })
      const refused = await tool.handle({
        kind: "tool.before",
        ide: "claude-code",
        sessionId: "ses-solo-focus",
        tool: "edit",
        input: { filePath: "src/app.ts" },
      })
      assert.equal(refused[0]?.kind, "refuse")
      assert.equal(setFocusOfSession({ session: "ses-solo-focus", none: true }, machine.env).ok, true)
      const allowed = await tool.handle(
        {
          kind: "tool.before",
          ide: "claude-code",
          sessionId: "ses-solo-focus",
          tool: "edit",
          input: { filePath: "src/app.ts" },
        },
        { canSay: false, supportsContextMarks: false },
      )
      assert.equal(allowed.some((action) => action.kind === "refuse"), false)
    } finally {
      await service.close()
      rmSync(machine.dir, { recursive: true, force: true })
    }
  })
})
