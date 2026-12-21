import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { parseContextSections } from "../src/core/context-marks.js"
import { RizzstructionsEngine } from "../src/core/engine.js"
import { compileTargetInstructions } from "../src/targets/conditional-instructions.js"
import { compileGeneralReminderPrompts } from "../src/targets/reminders.js"
import { compileRulePrompts } from "../src/targets/rules.js"
import { registryDeliveries } from "../src/service/registry-deliveries.js"
import { ServiceSessions } from "../src/service/sessions.js"
import type { TargetRegistry } from "../src/targets/types.js"

/**
 * The context sections of rizzstructions follow the context specification of this project.
 *
 * The page `.specify/context.md` is the truth: the test reads it and checks every kind of it
 * against the real injections of the service, and it refuses an injection that carries a kind
 * the page does not name.
 *
 * Proves TST-HRN-100 — the system requirement whose proof this suite carries.
 */

const PROJECT_ROOT = findProjectRoot()

/**
 * The root of the project, found by the page it holds.
 *
 * The test runs from the build (`dist/test`) and from the source (`test`), so the root is
 * looked for instead of guessed from the place of this file.
 */
function findProjectRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, ".specify", "context.md"))) return dir
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  throw new Error("the context specification of this project is not found")
}

/** The context specification of this project — the rows the injections have to follow. */
const CONTEXT_SPEC_PATH = join(PROJECT_ROOT, ".specify", "context.md")

/** The kinds of the context sections of the page. */
function kindsOfSpec(): string[] {
  const lines = readFileSync(CONTEXT_SPEC_PATH, "utf8").split("\n")
  const kinds: string[] = []
  let inSections = false
  for (const line of lines) {
    if (line.startsWith("## ")) {
      inSections = line.slice(3).toLowerCase().includes("context section")
      continue
    }
    if (!inSections || !line.startsWith("|")) continue
    const first = (line.split("|")[1] ?? "").trim()
    if (!first.startsWith("`")) continue
    kinds.push(first.replace(/`/g, ""))
  }
  return kinds
}

/** The registry of the fixture: one prompt of every kind rizzstructions writes. */
const REGISTRY: TargetRegistry = {
  general: {
    description: "The general layer.",
    alwaysSkills: ["demo-skill"],
    reminders: [
      {
        id: "precise-changes",
        title: "PRECISE CHANGES",
        forms: {
          full: "Change only what the request asks for.",
          brief: "Change only what is asked.",
          nudge: "Change only what is asked.",
        },
      },
    ],
    conditionalInstructions: [
      {
        id: "scratch-cleanup",
        label: "scratch cleanup instruction",
        on: "prompt",
        forms: {
          full: "Remove the scratch of the task before the report.",
          brief: "Remove the scratch.",
          nudge: "Remove the scratch.",
        },
      },
    ],
  },
  skills: {
    "demo-skill": { brief: "Demo skill brief.", nudge: "Demo skill nudge." },
  },
  targets: {
    alpha: {
      description: "The project under work.",
      rules: "targets/alpha/AGENTS.md",
      rulesBrief: "Alpha handbook brief.",
      rulesNudge: "Alpha handbook nudge.",
      scopes: {
        develop: {
          rules: "targets/alpha/AGENTS.md",
          rulesBrief: "Alpha handbook brief.",
          rulesNudge: "Alpha handbook nudge.",
        },
        use: {
          rules: "targets/alpha/USE.md",
          rulesBrief: "Alpha manual brief.",
          rulesNudge: "Alpha manual nudge.",
        },
      },
    },
  },
  domains: {
    craft: {
      description: "The craft of the work.",
      rules: "domains/craft/AGENTS.md",
      rulesBrief: "Craft brief.",
      rulesNudge: "Craft nudge.",
    },
  },
}

/** The files the registry names. */
const FILES: Record<string, string> = {
  "targets/alpha/AGENTS.md": "# Alpha handbook\n\nThe rules of the project.",
  "targets/alpha/USE.md": "# Alpha usage manual\n\nThe manual of the project.",
  "domains/craft/AGENTS.md": "# Craft domain\n\nThe craft of the work.",
}

/** The state of a session that wears the project handbook, the manual and the craft domain. */
const TARGET_STATE = {
  handbooks: ["alpha"],
  derived: false,
  unmatched: false,
  skills: [],
  lastPrompt: "work on alpha",
  useTargets: [{ id: "alpha", skills: [] }],
  activeDomains: [{ id: "craft", source: "project" as const, skills: [] }],
}

/**
 * The injections of the fixture, produced by the production path of the service.
 *
 * The rules of the registry come from the engine of the service, the skills from the sessions
 * of the service — the two ways a prompt reaches a session.
 */
async function injectionsOfFixture(): Promise<string[]> {
  const root = mkdtempSync(join(tmpdir(), "rizz-context-"))
  try {
    const configDir = join(root, "config")
    for (const [relative, content] of Object.entries(FILES)) {
      const path = join(configDir, relative)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, content, "utf8")
    }
    const skillDir = join(configDir, "general", "skills", "demo-skill")
    mkdirSync(skillDir, { recursive: true })
    writeFileSync(
      join(skillDir, "SKILL.md"),
      "---\nname: demo-skill\ndescription: Demo skill.\n---\n\n# Demo Skill\n\nDo the demo carefully.\n",
      "utf8",
    )
    writeFileSync(join(configDir, "targets.json"), JSON.stringify(REGISTRY, null, 2), "utf8")

    const engine = new RizzstructionsEngine()
    for (const instruction of compileGeneralReminderPrompts(REGISTRY)) engine.register(instruction)
    for (const instruction of compileTargetInstructions(REGISTRY)) engine.register(instruction)
    for (const instruction of compileRulePrompts(REGISTRY, configDir)) engine.register(instruction)

    const key = "opencode/ses_context_sections"
    engine.setState(key, "target", TARGET_STATE)
    const { deliveries } = await registryDeliveries(
      engine,
      key,
      { program: "opencode", session: "ses_context_sections", moments: ["prompt"] },
      { prompt: "work on alpha" },
    )

    // The rules of the service refresh the rizzplays of the governed tools: the hub runs on a
    // machine of its own, so the registry of the tools and the store of the rizzplays of the
    // developer are never read or written by the test.
    const machineDir = join(root, "machine")
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      XDG_CONFIG_HOME: join(machineDir, "config"),
      XDG_STATE_HOME: join(machineDir, "state"),
      CMONIQ_TOOLS_FILE: join(machineDir, "config", "cmoniq", "cmoniq-tools.json"),
      RIZZSTRUCTIONS_CONFIG_DIR: configDir,
    }
    const hub = new ServiceSessions({ configDir, stateFile: join(root, "skill-states.json"), env })
    const answer = await hub.evaluate({
      program: "opencode",
      session: "ses_context_sections",
      moments: ["prompt"],
    })
    const skills = answer.ok ? answer.deliveries.map((delivery) => delivery.text) : []

    return [...deliveries.map((delivery) => delivery.text), ...skills]
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const kinds = kindsOfSpec()
const injections = await injectionsOfFixture()
const sections = injections.flatMap((text) => parseContextSections(text))

test("TST-HRN-100: every context section of the page is written by a real injection", async (t) => {
  await t.test("the page names the kinds rizzstructions writes", () => {
    assert.ok(kinds.length > 0, "the page names no context section")
  })

  await t.test("every kind of the page is written by a real injection", () => {
    for (const kind of kinds) {
      const found = sections.filter((section) => section.kind === kind)
      assert.ok(found.length > 0, `the page names the section ${kind}, but no injection writes it`)
    }
  })

  await t.test("no injection carries a kind the page does not name", () => {
    for (const section of sections) {
      assert.ok(
        kinds.includes(section.kind),
        `an injection carries the section ${section.kind}, which the page does not name`,
      )
    }
  })

  await t.test("every section names the prompt it came from", () => {
    for (const section of sections) {
      assert.ok(section.origin, `the section ${section.kind} names no origin`)
      assert.ok(section.id.startsWith("cmon-rizzstructions-"), `the section ${section.id} has no id of its own`)
    }
  })
})
