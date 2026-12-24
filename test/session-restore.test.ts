/**
 * The session that starts again.
 *
 * The memory of the plugin goes away with every reload of the host; the record of the session
 * outlives it, so the session takes its scopes, its domains and its decided project handbook
 * from that record.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type TargetRegistry } from "../src/index.js"
import { FakeQuotapus } from "./quotapus-double.js"
import { said, startSessionHarness } from "./service-harness.js"

test("a session that starts again takes its state from the record of the session", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-restore-"))
  // The double of quotapus stands in for the model: the adapter asks quotapus, not the session.
  const quotapus = await FakeQuotapus.start()
  try {
    const registry: TargetRegistry = {
      general: { description: "Global rules.", alwaysSkills: ["follow-simons-conventions"] },
      skills: { "follow-simons-conventions": { brief: "Follow conventions brief.", nudge: "Follow conventions." }, "board-craft": { brief: "Board craft brief.", nudge: "Board craft." }, "talk-to-marvin": { brief: "Talk to Marvin brief.", nudge: "Talk to Marvin." }, "web-craft": { brief: "Web craft brief.", nudge: "Web craft." } },
      targets: {
        board: {
          description: "The board.",
          rules: "targets/board/AGENTS.md", rulesBrief: "Brief rules (targets/board/AGENTS.md)", rulesNudge: "Nudge rules (targets/board/AGENTS.md)",
          skills: ["board-craft"],
        },
        marvin: {
          description: "The personal assistant.",
          scopes: { use: { skills: ["talk-to-marvin"] } },
        },
      },
      domains: {
        "web-design": {
          description: "The craft of a web interface.",
          rules: "domains/web-design/AGENTS.md", rulesBrief: "Brief rules (domains/web-design/AGENTS.md)", rulesNudge: "Nudge rules (domains/web-design/AGENTS.md)",
          skills: ["web-craft"],
        },
      },
    }
    mkdirSync(join(dir, "targets", "board", "skills", "board-craft"), { recursive: true })
    mkdirSync(join(dir, "targets", "marvin", "skills", "talk-to-marvin"), { recursive: true })
    mkdirSync(join(dir, "domains", "web-design", "skills", "web-craft"), { recursive: true })
    writeFileSync(join(dir, "cmoniq-tools.json"), JSON.stringify({ version: 1, tools: { squirrelevant: { enabled: true } } }))
    writeFileSync(join(dir, "targets.json"), JSON.stringify(registry, null, 2))
    writeFileSync(join(dir, "targets", "board", "AGENTS.md"), "# Board rules")
    writeFileSync(join(dir, "domains", "web-design", "AGENTS.md"), "# Web design rules")
    writeFileSync(join(dir, "targets", "board", "skills", "board-craft", "SKILL.md"),
      "---\nname: board-craft\ndescription: the craft of the board\n---\nBody")
    writeFileSync(join(dir, "targets", "marvin", "skills", "talk-to-marvin", "SKILL.md"),
      "---\nname: talk-to-marvin\ndescription: talk to marvin\n---\nBody")
    writeFileSync(
      join(dir, "domains", "web-design", "skills", "web-craft", "SKILL.md"),
      "---\nname: web-craft\ndescription: the craft of a web interface\n---\nBody",
    )

    const h = await startSessionHarness({ configDir: dir, modelEndpoint: quotapus.address })
    const statusMap = h.status

    // The record of the session: what a reload of the host leaves behind. The memory of
    // the plugin is gone, the record is not.
    statusMap.set("s1", {
      target: {
        id: "board",
        derived: true,
        loadedSkills: ["board-craft", "follow-simons-conventions"],
        useTargets: [{ id: "marvin" }],
        domains: [{ id: "web-design", source: "match" }],
      },
    })

    const text = (await h.say("s1", "continue the work")).map((entry) => entry.text).join(" ")

    // The skills of the scopes of the restored session are pushed into the context: the
    // skill of the project handbook, the skill of the usage manual and the skill of the
    // domain. The skill of the general layer has no body in this fixture.
    assert.match(text, /holds the rizzstructions\.skill of skill:board-craft within your context/)
    assert.match(text, /holds the rizzstructions\.skill of skill:talk-to-marvin within your context/)
    assert.match(text, /holds the rizzstructions\.skill of skill:web-craft within your context/)

    // The session kept the assigned project handbook, the overlay beside it and the domain.
    const snapshot = await h.service.stateOf<any>("s1", "target")
    assert.deepEqual(snapshot.handbooks, ["board"])
    assert.deepEqual(snapshot.useTargets.map((scope: any) => scope.id), ["marvin"])
    assert.deepEqual(snapshot.activeDomains.map((domain: any) => domain.id), ["web-design"])

    // The record keeps the facts: the published state still names the scopes that are worn.
    const published = statusMap.get("s1").target
    assert.deepEqual(published.useTargets, [{ id: "marvin" }])
    assert.deepEqual(published.domains, [{ id: "web-design", source: "match" }])

    await h.stop()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a session that starts again keeps the project handbook it had, even when the project handbook was derived", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-restore-set-"))
  // The double of quotapus stands in for the model: the adapter asks quotapus, not the session.
  const quotapus = await FakeQuotapus.start()
  try {
    const registry: TargetRegistry = {
      general: { description: "Global rules.", alwaysSkills: ["follow-simons-conventions"] },
      skills: { "follow-simons-conventions": { brief: "Follow conventions brief.", nudge: "Follow conventions." }, "board-craft": { brief: "Board craft brief.", nudge: "Board craft." } },
      targets: {
        board: {
          description: "The board.",
          rules: "targets/board/AGENTS.md", rulesBrief: "Brief rules (targets/board/AGENTS.md)", rulesNudge: "Nudge rules (targets/board/AGENTS.md)",
          skills: ["board-craft"],
          match: { hosts: ["192.0.2.10"] },
        },
      },
    }
    mkdirSync(join(dir, "targets", "board", "skills", "board-craft"), { recursive: true })
    writeFileSync(join(dir, "cmoniq-tools.json"), JSON.stringify({ version: 1, tools: { squirrelevant: { enabled: true } } }))
    writeFileSync(join(dir, "targets.json"), JSON.stringify(registry, null, 2))
    writeFileSync(join(dir, "targets", "board", "AGENTS.md"), "# Board rules")
    writeFileSync(
      join(dir, "targets", "board", "skills", "board-craft", "SKILL.md"),
      "---\nname: board-craft\ndescription: the craft of the board\n---\nBody",
    )

    const h = await startSessionHarness({ configDir: dir, modelEndpoint: quotapus.address })
    const statusMap = h.status

    // The record of the session: the project handbook was already decided when the host went away.
    statusMap.set("s1", {
      target: {
        id: "board",
        derived: true,
        loadedSkills: ["board-craft", "follow-simons-conventions"],
      },
    })

    await h.say("s1", "continue the work")

    // The project handbook of the session is the project handbook it had: the derivation did not run again.
    const snapshot = await h.service.stateOf<any>("s1", "target")
    assert.deepEqual(snapshot.handbooks, ["board"])
    assert.equal(snapshot.derived, true)
    assert.equal(quotapus.requests.length, 0)

    // The skills of the session are pushed again: the memory of the plugin went away with
    // the reload, so the skill starts to belong to the session once more.
    assert.match(said(h.transcript), /holds the rizzstructions\.skill of skill:board-craft within your context/)

    // The record keeps the project handbook and the decision, so the next reload finds them again.
    const published = statusMap.get("s1").target
    assert.equal(published.id, "board")
    assert.equal(published.derived, true)

    await h.stop()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("restored session keeps matched domains and use scopes on context after session.moved when match signals exist", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-restore-moved-"))
  const quotapus = await FakeQuotapus.start()
  try {
    const registry: TargetRegistry = {
      general: { description: "Global rules.", alwaysSkills: ["follow-simons-conventions"] },
      skills: {
        "follow-simons-conventions": { brief: "Follow conventions brief.", nudge: "Follow conventions." },
        "talk-to-marvin": { brief: "Talk to Marvin brief.", nudge: "Talk to Marvin." },
        "use-cmon-logging": { brief: "Use cmon-logging brief.", nudge: "Use cmon-logging." },
      },
      targets: {
        harness: { description: "The harness.", rules: "targets/harness/AGENTS.md", skills: [] },
        marvin: {
          description: "Marvin.",
          scopes: {
            use: {
              name: "talk-to-marvin",
              skills: ["talk-to-marvin"],
              match: { keywords: ["marvin"], paths: ["marvin/"] },
            },
          },
        },
      },
      domains: {
        "general-development": {
          description: "General development.",
          rules: "domains/general-development/AGENTS.md",
          skills: ["use-cmon-logging"],
          match: { paths: ["src/", ".ts"], keywords: ["error message"] },
        },
      },
    }
    writeFileSync(join(dir, "targets.json"), JSON.stringify(registry))
    mkdirSync(join(dir, "targets", "harness"), { recursive: true })
    writeFileSync(join(dir, "targets", "harness", "AGENTS.md"), "# Harness")
    mkdirSync(join(dir, "domains", "general-development", "skills", "use-cmon-logging"), { recursive: true })
    writeFileSync(join(dir, "domains", "general-development", "AGENTS.md"), "# General Dev")
    writeFileSync(
      join(dir, "domains", "general-development", "skills", "use-cmon-logging", "SKILL.md"),
      "---\nname: use-cmon-logging\ndescription: use cmon-logging\n---\nBody",
    )
    mkdirSync(join(dir, "targets", "marvin", "skills", "talk-to-marvin"), { recursive: true })
    writeFileSync(
      join(dir, "targets", "marvin", "skills", "talk-to-marvin", "SKILL.md"),
      "---\nname: talk-to-marvin\ndescription: talk to marvin\n---\nBody",
    )

    const h = await startSessionHarness({ configDir: dir, modelEndpoint: quotapus.address })
    try {
      h.status.set("s1", {
        target: {
          id: "harness",
          handbooks: ["harness"],
          derived: true,
          useTargets: [{ id: "marvin" }],
          domains: [{ id: "general-development", source: "match" }],
        },
      })

      // Simulate session.moved: context hook fires in the new plugin instance before any new prompt.
      await h.run("session:context", { sessionID: "s1", system: [] })

      const snapshot = await h.service.stateOf<any>("s1", "target")
      assert.deepEqual(snapshot.useTargets.map((s: any) => s.id), ["marvin"])
      assert.deepEqual(snapshot.activeDomains.map((d: any) => d.id), ["general-development"])
    } finally {
      await h.stop()
    }
  } finally {
    await quotapus.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})
