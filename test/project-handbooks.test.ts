/**
 * The delivery of the project handbooks.
 *
 * The conditional instructions of a project handbook fire only for the project handbook they
 * belong to, the delivery pins the project handbook on the first request and pushes the skills
 * of the session into the context.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { RizzstructionsEngine, compileTargetInstructions, createProjectHandbooks, type TargetRegistry } from "../src/index.js"
import { attachDelivery } from "./host-doubles.js" // Proves TST-RIZ-003, TST-RIZ-004, TST-RIZ-012, TST-RIZ-015, TST-RIZ-032, TST-RIZ-033 — the system requirements whose proof this suite carries.
import { FakeQuotapus } from "./quotapus-double.js"
import { said, startServiceHarness, startSessionHarness } from "./service-harness.js"
import { SAMPLE_REGISTRY } from "./target-registry-double.js"

test("Per-target conditional instructions activate only for matching target and condition", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("project-handbooks", compileTargetInstructions(SAMPLE_REGISTRY))

  const pushed: string[] = []
  const sink = { pushTranscript: (t: string) => void pushed.push(t) }

  // Target = board with SSH prompt -> board conditional instruction fires, portal conditional instruction stays silent
  engine.setState("s1", "target", {
    handbooks: ["board"], derived: true, unmatched: false, skills: [], loadedSkills: [],
    lastPrompt: "ssh into 192.0.2.10 and check docker",
  })
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(pushed, [
    "Run one SSH command at a time on homelab-host.\n\n**Follow-up action:** Run one SSH command at a time on homelab-host.",
  ])

  // Switch to portal with PRiM prompt -> board conditional instruction silent, portal conditional instruction fires
  pushed.length = 0
  engine.setState("s1", "target", {
    handbooks: ["portal"], derived: true, unmatched: false, skills: ["use-portal-qms"], loadedSkills: [],
    lastPrompt: "fix the JSF view in PRiM",
  })
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(pushed, [
    "Remember Portal QMS traceability before changing PRiM code.\n\n**Follow-up action:** Keep the Portal QMS traceability before changing PRiM code.",
  ])
})

test("createProjectHandbooks integrates Layer 0 pin, Layer 1 path drift, and per-target conditional instructions", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-targets-"))
  // The double of quotapus stands in for the model: the adapter asks quotapus, not the session.
  const quotapus = await FakeQuotapus.start()
  const service = await startServiceHarness(dir, "opencode", { modelEndpoint: quotapus.address })
  try {
    mkdirSync(join(dir, "targets", "board"), { recursive: true })
    mkdirSync(join(dir, "targets", "portal"), { recursive: true })
    writeFileSync(join(dir, "targets.json"), JSON.stringify(SAMPLE_REGISTRY, null, 2))
    writeFileSync(join(dir, "targets", "board", "AGENTS.md"), "# Board rules")
    writeFileSync(join(dir, "targets", "portal", "AGENTS.md"), "# Portal rules")

    const hooks: Record<string, Array<(ev: any) => Promise<void> | void>> = {}
    const transcript: Array<{ type: string; text: string }> = []
    const statusMap = new Map<string, any>()

    const ctx: any = {
      session: {
        synthetic: async ({ text }: { sessionID: string; text: string }) => {
          transcript.push({ type: "synthetic", text })
        },
        hook(name: string, cb: (ev: any) => unknown) {
          ;(hooks[`session:${name}`] ??= []).push(cb as any)
        },
      },
      tool: {
        transform: async () => {},
        hook(name: string, cb: (ev: any) => unknown) {
          ;(hooks[`tool:${name}`] ??= []).push(cb as any)
        },
      },
    }

    const delivery = createProjectHandbooks({
      configDir: dir,
      serviceUrl: service.url,
      logDir: dir,
      publishStatus: (sid, patch) => {
        statusMap.set(sid, { ...(statusMap.get(sid) ?? {}), ...patch })
      },
      readStatus: (sid) => statusMap.get(sid) ?? {},
    })
    attachDelivery(ctx, delivery)

    // Deterministic host match -> no call to quotapus, loads board rules immediately
    for (const hook of hooks["session:prompt"] ?? []) {
      await hook({ sessionID: "s1", prompt: { text: "check ssh on 192.0.2.10" } })
    }
    const sys1: Array<{ type: string; text: string }> = []
    for (const hook of hooks["session:context"] ?? []) {
      await hook({ sessionID: "s1", system: sys1 })
    }
    assert.equal(quotapus.requests.length, 0)
    assert.equal(statusMap.get("s1").target.id, "board")

    // A single read of a foreign file does not trigger a switch.
    for (const hook of hooks["tool:execute.before"] ?? []) {
      await hook({
        sessionID: "s1",
        tool: "read",
        input: { filePath: "projects/portal-app/pom.xml" },
      })
    }
    const sysRead: Array<{ type: string; text: string }> = []
    for (const hook of hooks["session:context"] ?? []) {
      await hook({ sessionID: "s1", system: sysRead })
    }
    assert.equal(statusMap.get("s1").target.id, "board")

    // Two consecutive writes in a foreign target switch automatically on next context (no call to quotapus).
    for (const hook of hooks["tool:execute.before"] ?? []) {
      await hook({
        sessionID: "s1",
        tool: "edit",
        input: { filePath: "projects/portal-app/pom.xml" },
      })
    }
    for (const hook of hooks["tool:execute.before"] ?? []) {
      await hook({
        sessionID: "s1",
        tool: "edit",
        input: { filePath: "projects/portal-app/src/App.java" },
      })
    }
    const sys2: Array<{ type: string; text: string }> = []
    for (const hook of hooks["session:context"] ?? []) {
      await hook({ sessionID: "s1", system: sys2 })
    }
    assert.equal(quotapus.requests.length, 0)
    assert.equal(statusMap.get("s1").target.id, "portal")
    assert.equal(sys2.some((m) => m.text.includes('moved to "portal" work')), true)

  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the skills of the session are pushed into the context, never advertised", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-loaded-skills-"))
  // The double of quotapus stands in for the model: the adapter asks quotapus, not the session.
  const quotapus = await FakeQuotapus.start()
  try {
    const registry: TargetRegistry = {
      general: { description: "Global rules." },
      skills: { "board-craft": { brief: "Board craft brief.", nudge: "Board craft." } },
      targets: { board: { description: "The board.", rules: "targets/board/AGENTS.md", rulesBrief: "Brief rules (targets/board/AGENTS.md)", rulesNudge: "Nudge rules (targets/board/AGENTS.md)", skills: ["board-craft"], match: { hosts: ["192.0.2.10"] } } },
    }
    mkdirSync(join(dir, "targets", "board", "skills", "board-craft"), { recursive: true })
    writeFileSync(join(dir, "targets.json"), JSON.stringify(registry, null, 2))
    writeFileSync(join(dir, "targets", "board", "AGENTS.md"), "# Board rules")
    writeFileSync(
      join(dir, "targets", "board", "skills", "board-craft", "SKILL.md"),
      "---\nname: board-craft\ndescription: the craft of the board\n---\nBody",
    )

    const h = await startSessionHarness({ configDir: dir, modelEndpoint: quotapus.address })
    const statusMap = h.status
    const firstTurn = await h.say("s1", "check 192.0.2.10")
    const firstText = firstTurn.map((entry) => entry.text).join(" ")

    // The skill of the project handbook is pushed into the context of the agent: the full
    // form of the skill, at the start of the skill.
    assert.match(firstText, /holds the rizzstructions\.skill of skill:board-craft within your context/)
    assert.match(firstText, /Body/)
    // The full form stays in the transcript of the session, so that the agent keeps the
    // instructions of the skill.
    assert.match(said(h.transcript), /holds the rizzstructions\.skill of skill:board-craft within your context/)

    // Nothing asks the agent to load a skill: the skills are pushed, never pulled. The
    // host above has no skill catalogue at all - the plugin does not need one.
    assert.doesNotMatch(firstText, /must be loaded/)
    const secondTurn = await h.say("s1", "check 192.0.2.10 again")
    assert.doesNotMatch(secondTurn.map((entry) => entry.text).join(" "), /must be loaded/)

    // The status names the project handbook, not the skills to load.
    assert.equal(statusMap.get("s1").target.id, "board")
    assert.equal(statusMap.get("s1").target.sessionSkills, undefined)
    assert.equal(statusMap.get("s1").target.mandatorySkills, undefined)
    assert.equal(statusMap.get("s1").target.loadedSkills, undefined)

    await h.stop()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
