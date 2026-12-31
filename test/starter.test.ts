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
import { broughtIn, runSession, takenOut } from "./focused-session.js"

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

    const privateTermPattern = new RegExp([["sim", "on"].join(""), "portal", ["mar", "vin"].join(""), "ligne claire", "redmine"].join("|"), "i")
    for (const file of result.writtenFiles) {
      const text = readFileSync(file, "utf8")
      assert.doesNotMatch(text, privateTermPattern)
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

test("starter craft domains stay framework-agnostic and include maintainer-grade checks", () => {
  const { registry, domainFiles } = buildStarterRegistry({
    packs: [
      "general-development",
      "testing-and-reliability",
      "requirements-engineering",
      "technical-writing",
      "web-design",
    ],
  })
  assert.equal(validateRegistryForSave(registry).ok, true)

  for (const [relPath, markdown] of Object.entries(domainFiles)) {
    assert.doesNotMatch(markdown, /--test-isolation=|node:test/i, `${relPath} must stay runner-agnostic`)
  }
  for (const [id, spec] of Object.entries(registry.domains ?? {})) {
    const summary = `${spec.rulesBrief ?? ""}\n${spec.rulesNudge ?? ""}`
    assert.doesNotMatch(summary, /--test-isolation=|node:test/i, `${id} summaries must stay runner-agnostic`)
  }

  const genDev = domainFiles["domains/general-development/AGENTS.md"] ?? ""
  assert.match(genDev, /public API and contract permanence/i)
  assert.match(genDev, /sibling implementations.*build artifacts/i)
  assert.match(genDev, /blast radius on unmodified callers/i)
  assert.match(genDev, /links and anchors/i)

  const testing = domainFiles["domains/testing-and-reliability/AGENTS.md"] ?? ""
  assert.match(testing, /non-matching or opt-out inputs stay untouched/i)
  assert.match(testing, /sibling patterns.*patch coverage/i)
  assert.match(testing, /doc links and anchors/i)
  assert.match(testing, /targeted tests while iterating/i)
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

test("starter reminders arrive on schedule and survive focus_work without terraform withdrawal", async () => {
  const { registry } = buildStarterRegistry({
    packs: ["simplicity-first", "delete-superseded-code", "testing-and-reliability"],
  })
  await runSession(
    { registry, ruleFolders: ["domains/testing-and-reliability"], skillFolders: {} },
    undefined,
    async (session) => {
      await session.publishContract({ phase: "reading" })
      assert.deepEqual(
        broughtIn(await session.at("prompt", { text: "Fix the bug in parser" })),
        ["reminder:breath-and-align"],
        "always-on breath-and-align arrives immediately while working-phase reminders wait",
      )

      await session.publishContract({ phase: "working" })
      assert.deepEqual(
        broughtIn(await session.unmatchedCall()),
        ["reminder:delete-superseded-code", "reminder:simplicity-first"],
      )

      await session.focusOn("domain:testing-and-reliability")
      const hookText = await session.hookMessage("PostToolUse", {
        tool_name: "mcp__rattorney__focus_work",
        tool_input: { abilities: ["domain:testing-and-reliability"] },
        tool_response: { text: "The focus of the session is now: domain:testing-and-reliability." },
      })
      assert.doesNotMatch(hookText, /\[terraform\]/, "focus_work must not evict active starter reminders")
      assert.match(hookText, /domains\/testing-and-reliability/)

      await session.focusOn()
      assert.deepEqual(
        takenOut(await session.unmatchedCall()),
        ["rule:domain:testing-and-reliability"],
        "unloading focus withdraws the craft domain, not the starter reminders",
      )
    },
  )
})

test("standalone starter reminders arrive on first prompt and survive focus_work without rattorney", async () => {
  const { registry } = buildStarterRegistry({
    packs: ["simplicity-first", "delete-superseded-code", "testing-and-reliability"],
  })
  await runSession(
    { registry, ruleFolders: ["domains/testing-and-reliability"], skillFolders: {} },
    undefined,
    async (session) => {
      assert.deepEqual(
        broughtIn(await session.at("prompt", { text: "Fix the bug in parser" })),
        ["reminder:breath-and-align", "reminder:delete-superseded-code", "reminder:simplicity-first"],
      )

      await session.focusOn("domain:testing-and-reliability")
      const afterFocus = await session.unmatchedCall()
      assert.deepEqual(takenOut(afterFocus), [])
      assert.deepEqual(broughtIn(afterFocus), ["rule:domain:testing-and-reliability"])
    },
  )
})
