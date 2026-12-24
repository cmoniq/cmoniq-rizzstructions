import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import {
  buildStarterRegistry,
  defaultConfigDir,
  listStarterPacks,
  materializeStarterPlaybook,
  validateRegistryForSave,
} from "../src/index.js"

test("default starter playbook enables only breath-and-align and passes validation", () => {
  const { registry, domainFiles, unknownPacks } = buildStarterRegistry()
  assert.deepEqual(unknownPacks, [])
  assert.deepEqual(Object.keys(domainFiles), [])
  assert.deepEqual(
    (registry.general?.reminders ?? []).map((r) => r.id),
    ["breath-and-align"],
  )
  assert.equal(registry.domains, undefined)
  assert.equal(validateRegistryForSave(registry).ok, true)
})

test("opt-in neutral reminders and craft domains materialize cleanly and contain zero personal terms", () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-starter-"))
  try {
    const packs = [
      "simplicity-first",
      "delete-superseded-code",
      "general-development",
      "testing-and-reliability",
      "requirements-engineering",
      "technical-writing",
      "web-design",
      "nonexistent-pack",
    ]
    const result = materializeStarterPlaybook(dir, { packs })
    assert.deepEqual(result.unknownPacks, ["nonexistent-pack"])
    assert.ok(existsSync(result.targetsPath))

    const rawTargets = readFileSync(result.targetsPath, "utf8")
    const parsed = JSON.parse(rawTargets)
    assert.equal(validateRegistryForSave(parsed).ok, true)
    assert.deepEqual(
      parsed.general.reminders.map((r: { id: string }) => r.id),
      ["breath-and-align", "simplicity-first", "delete-superseded-code"],
    )
    assert.deepEqual(Object.keys(parsed.domains).sort(), [
      "general-development",
      "requirements-engineering",
      "technical-writing",
      "testing-and-reliability",
      "web-design",
    ])

    for (const file of result.writtenFiles) {
      const text = readFileSync(file, "utf8")
      assert.doesNotMatch(text, /simon|portal|marvin|ligne claire|redmine/i)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("listStarterPacks exposes default breath-and-align plus 7 opt-in packs", () => {
  const packs = listStarterPacks()
  assert.equal(packs.filter((p) => p.defaultEnabled).length, 1)
  assert.equal(packs.find((p) => p.defaultEnabled)?.id, "breath-and-align")
  assert.equal(packs.length, 8)
})

test("defaultConfigDir reads tools.rizzstructions.playbook from cmoniq-tools.json", () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-playbook-dir-"))
  try {
    const playbookDir = join(dir, "my-playbook")
    const toolsFile = join(dir, "cmoniq-tools.json")
    writeFileSync(
      toolsFile,
      JSON.stringify({
        version: 1,
        tools: { rizzstructions: { playbook: playbookDir } },
      }),
    )

    assert.equal(defaultConfigDir({ CMONIQ_TOOLS_FILE: toolsFile }), playbookDir)
    assert.equal(
      defaultConfigDir({ CMONIQ_TOOLS_FILE: toolsFile, RIZZSTRUCTIONS_CONFIG_DIR: "/explicit" }),
      "/explicit",
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("validateRegistryForSave refuses playbook-internal paths inside rulesBrief, rulesNudge, skills, and conditional instructions", () => {
  const badTarget = validateRegistryForSave({
    targets: {
      preact: {
        rules: "targets/preact/AGENTS.md",
        rulesBrief: "Follow conventions in targets/preact/AGENTS.md and run npm test.",
        rulesNudge: "Preact: run npm test.",
      },
    },
  })
  assert.equal(badTarget.ok, false)
  assert.match(badTarget.error, /targets\/preact\/AGENTS\.md/)

  const badDomain = validateRegistryForSave({
    domains: {
      testing: {
        rules: "domains/testing/AGENTS.md",
        rulesBrief: "Test boundaries first.",
        rulesNudge: "See ~/.config/rizzstructions/domains/testing/AGENTS.md before editing.",
      },
    },
  })
  assert.equal(badDomain.ok, false)
  assert.match(badDomain.error, /\.config\/rizzstructions/)

  const badSkill = validateRegistryForSave({
    skills: {
      "preact-workflow": {
        brief: "Read targets/preact/AGENTS.md before editing.",
        nudge: "Verify Preact edits.",
      },
    },
  })
  assert.equal(badSkill.ok, false)
  assert.match(badSkill.error, /targets\/preact\/AGENTS\.md/)

  const badInstruction = validateRegistryForSave({
    targets: {
      preact: {
        conditionalInstructions: [
          {
            id: "verify",
            label: "Verify edits",
            on: "tool.after",
            forms: {
              full: "Check domains/testing/AGENTS.md and run karma.",
              brief: "Run karma.",
              nudge: "Run karma.",
            },
          },
        ],
      },
    },
  })
  assert.equal(badInstruction.ok, false)
  assert.match(badInstruction.error, /domains\/testing\/AGENTS\.md/)

  const clean = validateRegistryForSave({
    targets: {
      preact: {
        rules: "targets/preact/AGENTS.md",
        rulesBrief: "Edit src/ only and verify with npm run test:unit.",
        rulesNudge: "Preact: run npm run test:unit.",
      },
    },
  })
  assert.equal(clean.ok, true)
})

test("validateRegistryForSave validates attention.heartbeatInterval as a positive integer", () => {
  assert.equal(validateRegistryForSave({ attention: { heartbeatInterval: 12 } }).ok, true)
  assert.equal(validateRegistryForSave({ attention: { heartbeatInterval: 1 } }).ok, true)
  for (const bad of [0, -5, 2.5, "12", null]) {
    const res = validateRegistryForSave({ attention: { heartbeatInterval: bad as unknown as number } })
    assert.equal(res.ok, false, `expected heartbeatInterval=${String(bad)} to be refused`)
    assert.match(res.error, /heartbeatInterval/)
  }
})

test("validateRegistryForSave enforces canonical conditionalInstruction on events and trigger.when shape", () => {
  const validForms = { full: "Run focused tests.", brief: "Run focused tests.", nudge: "Run tests." }

  const badPostTool = validateRegistryForSave({
    targets: {
      preact: {
        conditionalInstructions: [
          {
            id: "verify",
            label: "Verify edits",
            on: "post-tool",
            trigger: { when: { tools: ["Edit"] }, followUpAction: "Run tests." },
            forms: validForms,
          },
        ],
      },
    },
  })
  assert.equal(badPostTool.ok, false)
  assert.match(badPostTool.error, /post-tool/)
  assert.match(badPostTool.error, /tool\.after/)

  const badPreTool = validateRegistryForSave({
    targets: {
      preact: {
        conditionalInstructions: [
          {
            id: "guard",
            label: "Guard generated files",
            on: ["pre-tool"],
            trigger: { when: { tools: ["Edit"] }, followUpAction: "Edit src/ instead." },
            forms: validForms,
          },
        ],
      },
    },
  })
  assert.equal(badPreTool.ok, false)
  assert.match(badPreTool.error, /pre-tool/)
  assert.match(badPreTool.error, /tool\.before/)

  const flatTrigger = validateRegistryForSave({
    targets: {
      preact: {
        conditionalInstructions: [
          {
            id: "verify",
            label: "Verify edits",
            on: "tool.after",
            trigger: { tools: ["Edit"], pathContains: ["src/"], followUpAction: "Run tests." } as unknown as {
              when: Record<string, unknown>
              followUpAction: string
            },
            forms: validForms,
          },
        ],
      },
    },
  })
  assert.equal(flatTrigger.ok, false)
  assert.match(flatTrigger.error, /trigger\.when/)

  const canonical = validateRegistryForSave({
    targets: {
      preact: {
        conditionalInstructions: [
          {
            id: "verify",
            label: "Verify edits",
            on: "tool.after",
            trigger: { when: { tools: ["Edit"], pathContains: ["src/"] }, followUpAction: "Run tests." },
            until: "turn-end",
            forms: validForms,
          },
        ],
      },
    },
  })
  assert.equal(canonical.ok, true)
})
