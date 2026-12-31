import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { loadAdherenceCatalog } from "../src/adherence/catalog.js"
import { compileRuntimeCatalogue } from "../src/service/runtime-catalogue.js"
import { compileServiceRules } from "../src/service/rules.js"
import { ServiceSessions } from "../src/service/sessions.js"
import { machine, pushEntry, refresh, statusOf, writeRegistry } from "./rizzplays-test-machine.js"

/**
 * Baseline contract test for `t-7d04da` (`t-12fcb1`): an external fixture tool (`compass`)
 * contributes a skill, a reminder, and a conditional instruction solely through a compiled
 * rizzplay — with zero branches for `compass` in the engine, catalogue, lifecycle, or composer.
 */

const FIXTURE_TOOL = "compass"

function allTypeScriptFiles(folder: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const full = join(folder, entry.name)
    if (entry.isDirectory()) files.push(...allTypeScriptFiles(full))
    else if (entry.name.endsWith(".ts")) files.push(full)
  }
  return files
}

/** Build a self-contained rizzdeck for `compass` with one skill, one reminder, and one conditional instruction. */
function writeCompassDeck(folder: string): void {
  mkdirSync(join(folder, "slices"), { recursive: true })
  mkdirSync(join(folder, "files"), { recursive: true })
  writeFileSync(
    join(folder, "slices", "overview.md"),
    "# Compass Overview\n\nAlways inspect bearings with `compass bearings` before altering course files.\n",
    "utf8",
  )
  writeFileSync(
    join(folder, "files", "reminder.md"),
    "Compass reminder: record the magnetic heading before leaving the waypoint.\n",
    "utf8",
  )
  writeFileSync(
    join(folder, "files", "guard.md"),
    "Compass guard: run `compass verify` after editing any navigation chart.\n",
    "utf8",
  )

  const deck = {
    schemaVersion: 1,
    tool: FIXTURE_TOOL,
    version: "1.0.0",
    configDefaults: { features: { headings: true } },
    conditions: { headingsOn: { eq: { path: "config.features.headings", value: true } } },
    skills: [
      {
        id: "use-compass",
        license: "FSL-1.1-ALv2",
        title: "Using Compass",
        description: { base: "Inspect navigation bearings with the compass CLI." },
        rizzplay: {
          priority: "normal",
          forms: {
            brief: "Run `compass bearings` before changing course files.",
            nudge: "Check `compass bearings` first.",
          },
          triggers: [{ promptMatches: "\\bcompass\\b" }],
          followUpCheck: { commandMatches: "\\bcompass\\s+bearings\\b" },
        },
        sections: [{ id: "overview", heading: "Overview", slices: [{ file: "slices/overview.md" }] }],
      },
    ],
    reminders: [
      {
        id: "compass-reminder",
        title: "Compass magnetic heading reminder",
        when: { condition: { name: "headingsOn" } },
        priority: "high",
        forms: {
          fullFile: "files/reminder.md",
          brief: "Record the magnetic heading before leaving the waypoint.",
          nudge: "Record the magnetic heading.",
        },
      },
    ],
    conditionalInstructions: [
      {
        id: "compass-guard",
        label: "Compass chart verification guard",
        on: ["tool.after"],
        priority: "high",
        trigger: {
          when: { pathContains: ["charts/"] },
          followUpAction: "Run `compass verify` after editing navigation charts.",
        },
        until: { commandMatches: "\\bcompass\\s+verify\\b" },
        followUpCheck: { commandMatches: "\\bcompass\\s+verify\\b" },
        forms: {
          fullFile: "files/guard.md",
          brief: "Run `compass verify` after editing navigation charts.",
          nudge: "Run `compass verify`.",
        },
      },
    ],
  }
  writeFileSync(join(folder, "rizzdeck.json"), JSON.stringify(deck, null, 2), "utf8")
}

test("t-12fcb1: source tree has zero branches for the fixture tool", () => {
  const srcRoot = fileURLToPath(new URL("../../src", import.meta.url))
  const files = allTypeScriptFiles(srcRoot)
  assert.ok(files.length > 0, "expected rizzstructions source files")
  for (const file of files) {
    const content = readFileSync(file, "utf8")
    assert.equal(
      content.includes(FIXTURE_TOOL),
      false,
      `Found unexpected reference to fixture tool "${FIXTURE_TOOL}" in ${file}`,
    )
  }
})

test("t-12fcb1: fixture tool contributes skill, reminder, and conditional instruction end-to-end through compiled rizzplay", async () => {
  const { env, dir } = machine()
  const home = join(dir, "home")
  const configDir = join(dir, "playbook")
  mkdirSync(home, { recursive: true })
  const isolatedEnv = { ...env, HOME: home }

  try {
    const deckDir = join(dir, "decks", FIXTURE_TOOL)
    writeCompassDeck(deckDir)
    writeRegistry(isolatedEnv, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      [FIXTURE_TOOL]: {
        rizzdeck: deckDir,
        governedBy: "rizzstructions",
        pushFunction: pushEntry(dir, FIXTURE_TOOL),
      },
    })

    const refreshed = await refresh(isolatedEnv)
    assert.deepEqual(statusOf(refreshed, FIXTURE_TOOL), ["pushed"])

    // 1. Unified runtime catalogue and service rules register all three entries under owner "compass".
    const catalogue = await compileRuntimeCatalogue({
      registry: undefined,
      configDir,
      machineEnv: [],
      env: isolatedEnv,
      program: "claude-code",
    })
    const compassEntries = catalogue.entries.filter((entry) => entry.owner === FIXTURE_TOOL)
    assert.deepEqual(
      compassEntries.map((entry) => entry.id).sort(),
      [
        "rizzplay:compass:instruction:compass-guard",
        "rizzplay:compass:reminder:compass-reminder",
        "rizzplay:compass:skill:use-compass",
      ],
    )
    assert.ok(compassEntries.every((entry) => entry.contentSource === "rizzplay"))
    assert.ok(compassEntries.every((entry) => entry.governedBy === FIXTURE_TOOL))

    const rules = await compileServiceRules(undefined, configDir, [], isolatedEnv, "claude-code")
    assert.equal(rules.byOwner.get(FIXTURE_TOOL)?.length, 3)

    // 2. Adherence catalog discovers the fixture tool's follow-up checks and work-condition until automatically.
    const adherenceCatalog = loadAdherenceCatalog({ configDir, env: isolatedEnv })
    assert.deepEqual(adherenceCatalog.get("rizzplay:compass:skill:use-compass")?.followUpCheck, {
      commandMatches: "\\bcompass\\s+bearings\\b",
    })
    assert.equal(adherenceCatalog.get("rizzplay:compass:instruction:compass-guard")?.hasWorkUntil, true)
    assert.deepEqual(adherenceCatalog.get("rizzplay:compass:instruction:compass-guard")?.followUpCheck, {
      commandMatches: "\\bcompass\\s+verify\\b",
    })

    // 3. End-to-end session routing with two-phase handoff confirmation:
    //    - Opening prompt mentioning "compass" delivers both the reminder and the triggered skill.
    //    - Second ordinary prompt delivers neither (both held).
    //    - Editing a matching chart triggers the conditional instruction.
    //    - Running `compass verify` satisfies its work-condition `until` and withdraws it.
    //    - Compaction drops knowledge and re-delivers the reminder on the post-compaction event.
    const sessions = new ServiceSessions({ configDir, env: isolatedEnv, machineEnv: [] })
    const program = "claude-code"
    const session = "ses-compass-1"

    const confirm = async (eventId: string, answer: Awaited<ReturnType<ServiceSessions["evaluate"]>>) => {
      if (!answer.handoff?.awaitsConfirmation) return
      const withdrawals = answer.handoff.placedWithdrawals.map((w) => ({
        id: w.id,
        status: "emitted" as const,
        boundary: "stdout-write",
      }))
      const reply = await sessions.commitHandoff({
        program,
        session,
        eventId,
        epoch: answer.handoff.epoch,
        ...(answer.handoff.sayText ? { sayStatus: "emitted" as const, sayBoundary: "stdout-write" } : {}),
        ...(withdrawals.length > 0 ? { withdrawals } : {}),
      })
      assert.equal(reply.applied, true)
    }

    const step1 = await sessions.evaluate({
      program,
      session,
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-1",
      eventKind: "prompt",
      overrides: { prompt: "Please check compass headings for sector 7." },
    })
    const step1Ids = step1.deliveries.map((d) => d.id)
    assert.ok(step1Ids.includes("rizzplay:compass:reminder:compass-reminder"), "reminder should fire on opening prompt")
    assert.ok(step1Ids.includes("rizzplay:compass:skill:use-compass"), "skill should fire when prompt matches trigger")
    await confirm("ev-1", step1)

    const step2 = await sessions.evaluate({
      program,
      session,
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-2",
      eventKind: "prompt",
      overrides: { prompt: "Continue inspecting unrelated logs." },
    })
    assert.deepEqual(
      step2.deliveries.filter((d) => d.owner === FIXTURE_TOOL),
      [],
      "held reminder and untriggered skill stay silent on follow-up prompt",
    )
    await confirm("ev-2", step2)

    const step3 = await sessions.evaluate({
      program,
      session,
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "ev-3",
      eventKind: "tool.after",
      overrides: { tool: "edit", path: "charts/north.nav" },
    })
    const guardDelivery = step3.deliveries.find((d) => d.id === "rizzplay:compass:instruction:compass-guard")
    assert.ok(guardDelivery !== undefined, "conditional instruction should fire on matching chart edit")
    assert.equal(guardDelivery.form, "full")
    await confirm("ev-3", step3)

    const step4 = await sessions.evaluate({
      program,
      session,
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "ev-4",
      eventKind: "tool.after",
      overrides: { tool: "bash", command: "compass verify" },
    })
    // One-off conditional instructions close silently when their work-condition `until` completes.
    assert.deepEqual(
      step4.deliveries.filter((d) => d.id === "rizzplay:compass:instruction:compass-guard"),
      [],
      "completing work-condition until should close compass-guard without re-firing",
    )
    assert.deepEqual(
      step4.withdrawals.filter((w) => w.id === "rizzplay:compass:instruction:compass-guard"),
      [],
      "one-off conditional instruction should close silently on completion without a withdrawal notice",
    )
    await confirm("ev-4", step4)

    // Advancing to a new turn and editing another chart re-opens the window and delivers a compact nudge
    // (because the full text is already held in context).
    const step4Turn = await sessions.evaluate({
      program,
      session,
      moments: ["prompt"],
      commitMode: "handoff",
      eventId: "ev-4-turn",
      eventKind: "prompt",
      overrides: { prompt: "Now update the southern chart." },
    })
    await confirm("ev-4-turn", step4Turn)

    const step4b = await sessions.evaluate({
      program,
      session,
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "ev-4b",
      eventKind: "tool.after",
      overrides: { tool: "edit", path: "charts/south.nav" },
    })
    const guardNudge = step4b.deliveries.find((d) => d.id === "rizzplay:compass:instruction:compass-guard")
    assert.ok(guardNudge !== undefined, "subsequent matching chart edit after completion should re-trigger guard")
    assert.equal(guardNudge.form, "nudge")
    await confirm("ev-4b", step4b)

    // Close the guard again before compaction so compaction re-delivers only the standing reminder.
    const step4c = await sessions.evaluate({
      program,
      session,
      moments: ["post-tool"],
      commitMode: "handoff",
      eventId: "ev-4c",
      eventKind: "tool.after",
      overrides: { tool: "bash", command: "compass verify" },
    })
    await confirm("ev-4c", step4c)

    const step5 = await sessions.evaluate({
      program,
      session,
      moments: ["compaction"],
      commitMode: "handoff",
      eventId: "ev-5",
      eventKind: "compaction.after",
      overrides: {},
    })
    assert.ok(
      step5.deliveries.some((d) => d.id === "rizzplay:compass:reminder:compass-reminder"),
      "reminder should re-deliver after compaction resets session knowledge",
    )
    assert.equal(
      step5.deliveries.some((d) => d.id === "rizzplay:compass:instruction:compass-guard"),
      false,
      "closed one-off guard must not re-appear after compaction",
    )
    await confirm("ev-5", step5)

    // 4. Switching the fixture tool to `governedBy: "self"` drops all of its entries cleanly.
    writeRegistry(isolatedEnv, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      [FIXTURE_TOOL]: {
        rizzdeck: deckDir,
        governedBy: "self",
        pushFunction: pushEntry(dir, FIXTURE_TOOL),
      },
    })
    await refresh(isolatedEnv)
    const afterUngoverned = await compileRuntimeCatalogue({
      registry: undefined,
      configDir,
      machineEnv: [],
      env: isolatedEnv,
      program: "claude-code",
    })
    assert.deepEqual(
      afterUngoverned.entries.filter((entry) => entry.owner === FIXTURE_TOOL),
      [],
      "self-governed tool must leave zero rizzplay entries in the catalogue",
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
