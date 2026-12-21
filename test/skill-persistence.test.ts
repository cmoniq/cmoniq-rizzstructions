import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ServiceSessions } from "../src/service/sessions.js"

test("ServiceSessions delivers skills via context only and persists skillStates across restarts", async () => {
  const root = mkdtempSync(join(tmpdir(), "rizz-persist-"))
  try {
    const configDir = join(root, "config")
    const skillDir = join(configDir, "general", "skills", "demo-skill")
    mkdirSync(skillDir, { recursive: true })
    const longBody = Array.from({ length: 120 }, (_, i) => `Step ${i + 1}: follow the detailed demo procedure carefully.`).join("\n")
    writeFileSync(
      join(skillDir, "SKILL.md"),
      `---\nname: demo-skill\ndescription: Demo skill nudge.\n---\n\n# Demo Skill\n\n${longBody}\n`,
      "utf8",
    )
    writeFileSync(
      join(configDir, "targets.json"),
      JSON.stringify({
        general: { alwaysSkills: ["demo-skill"], skills: [], reminders: [] },
        skills: { "demo-skill": { brief: "Demo skill brief.", nudge: "Demo skill nudge." } },
        targets: {},
      }),
      "utf8",
    )

    const stateFile = join(root, "skill-states.json")
    const hub1 = new ServiceSessions({ configDir, stateFile })
    const first = await hub1.evaluate({
      program: "opencode",
      session: "ses_persist_1",
      moments: ["prompt"],
    })
    assert.equal(first.ok, true)
    if (!first.ok) return
    const fullDeliveries = first.deliveries.filter((d) => d.id === "skill:demo-skill:full")
    assert.equal(fullDeliveries.length, 1, "first step delivers the full skill")
    assert.equal(fullDeliveries[0].form, "full")
    assert.ok(fullDeliveries[0].text.includes("holds the rizzstructions.skill of skill:demo-skill within your context"))

    // Simulate a service restart with the same stateFile.
    const hub2 = new ServiceSessions({ configDir, stateFile })
    const afterRestart = await hub2.evaluate({
      program: "opencode",
      session: "ses_persist_1",
      moments: ["post-tool"],
    })
    assert.equal(afterRestart.ok, true)
    if (!afterRestart.ok) return
    const reburst = afterRestart.deliveries.filter((d) => d.id === "skill:demo-skill:full")
    assert.equal(reburst.length, 0, "restart must not re-fire start :full skill")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
