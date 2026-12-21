import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { createAntigravityAdapter, createClaudeCodeAdapter, runHook } from "@cmoniq/cmoniq-ide-adapter"
import {
  createRizzstructionsTool,
  startRizzstructionsService,
  type RizzstructionsService,
  type TargetRegistry,
} from "../src/index.js"

/**
 * Regression suite for inc:2026-12-09-domain-skills-flap-...:
 *   1. Path-matched craft domains must not flap off on non-path tool steps (e.g. Bash) and re-join
 *      as fresh `full` deliveries on the next edit step.
 *   2. Withdrawing a skill must speak one withdrawal notice through ide-adapter, not two.
 *   3. If a skill leaves and later re-joins in the same turn, the re-join must not be hidden by
 *      stale `state.injected`, and a subsequent leave must still speak once.
 */
const REGISTRY: TargetRegistry = {
  general: {
    description: "Rules that hold everywhere.",
    alwaysSkills: ["always-skill"],
  },
  skills: {
    "always-skill": { brief: "Always-skill brief.", nudge: "Always-skill nudge." },
    "tdd-skill": { brief: "TDD skill brief.", nudge: "TDD skill nudge." },
    "web-craft": { brief: "Web-craft brief.", nudge: "Web-craft nudge." },
  },
  domains: {
    "testing-craft": {
      description: "Craft of automated testing.",
      rules: "domains/testing-craft/AGENTS.md",
      rulesBrief: "Brief testing rules.",
      rulesNudge: "Nudge testing rules.",
      skills: ["tdd-skill"],
      match: { paths: [".test.ts"] },
    },
    "web-design": {
      description: "Craft of a web interface.",
      rules: "domains/web-design/AGENTS.md",
      rulesBrief: "Brief web rules.",
      rulesNudge: "Nudge web rules.",
      skills: ["web-craft"],
      match: { keywords: ["web design", "css layout"] },
    },
  },
}

const FILES: Record<string, string> = {
  "domains/testing-craft/AGENTS.md": "# Testing craft rules",
  "domains/web-design/AGENTS.md": "# Web design rules",
  "general/skills/always-skill/SKILL.md":
    "---\nname: always-skill\ndescription: always skill\n---\nThe body of always-skill",
  "domains/testing-craft/skills/tdd-skill/SKILL.md":
    "---\nname: tdd-skill\ndescription: test craft\n---\nThe body of tdd-skill",
  "domains/web-design/skills/web-craft/SKILL.md":
    "---\nname: web-craft\ndescription: web craft\n---\nThe body of web-craft",
}

interface Fixture {
  readonly configDir: string
  readonly stateDir: string
  cleanup(): void
}

function writeFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), "rizz-domain-flap-"))
  for (const [name, content] of Object.entries(FILES)) {
    const path = join(root, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  writeFileSync(join(root, "targets.json"), JSON.stringify(REGISTRY, null, 2))
  return {
    configDir: root,
    stateDir: join(root, "state"),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

function toolEnv(fixture: Fixture, service: RizzstructionsService): NodeJS.ProcessEnv {
  return {
    ...process.env,
    RIZZSTRUCTIONS_STATE_DIR: fixture.stateDir,
    RIZZSTRUCTIONS_CONFIG_DIR: fixture.configDir,
    RIZZSTRUCTIONS_SERVICE_URL: service.url,
    RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
  }
}

async function claudeHook(
  fixture: Fixture,
  service: RizzstructionsService,
  payload: Record<string, unknown>,
): Promise<string> {
  const result = await runHook({
    adapter: createClaudeCodeAdapter(),
    tools: [createRizzstructionsTool({ configDir: fixture.configDir, env: toolEnv(fixture, service) })],
    payload,
  })
  const text = result.stdout.trim()
  if (!text) return ""
  const parsed = JSON.parse(text) as { hookSpecificOutput?: { additionalContext?: string } }
  return parsed.hookSpecificOutput?.additionalContext ?? ""
}

async function antigravityHook(
  fixture: Fixture,
  service: RizzstructionsService,
  payload: Record<string, unknown>,
): Promise<string> {
  const result = await runHook({
    adapter: createAntigravityAdapter(),
    tools: [createRizzstructionsTool({ configDir: fixture.configDir, env: toolEnv(fixture, service) })],
    payload,
  })
  const text = result.stdout.trim()
  if (!text) return ""
  const parsed = JSON.parse(text) as { injectSteps?: Array<{ systemMessage: { systemMessage: string } }> }
  return (parsed.injectSteps ?? []).map((step) => step.systemMessage.systemMessage).join("\n")
}

function countWithdrawalNotices(text: string, skillId: string): number {
  const escaped = skillId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const matches = text.match(new RegExp(`skill "${escaped}"|skill:${escaped}:withdrawal`, "g"))
  return matches ? matches.length : 0
}

test("domain skill does not flap off on a non-path tool step in Claude Code", async () => {
  const fixture = writeFixture()
  const service = await startRizzstructionsService({ configDir: fixture.configDir, port: 0, announce: false })
  try {
    await claudeHook(fixture, service, {
      hook_event_name: "UserPromptSubmit",
      session_id: "s-flap",
      prompt_id: "p1",
      prompt: "fix the failing unit test",
    })

    const editFirst = await claudeHook(fixture, service, {
      hook_event_name: "PostToolUse",
      session_id: "s-flap",
      prompt_id: "p1",
      tool_name: "Edit",
      tool_input: { file_path: "src/app.test.ts" },
      tool_response: {},
    })
    assert.match(editFirst, /The body of tdd-skill/)

    // Next step has no file path (Bash): the domain must stay active and must not withdraw tdd-skill.
    const bashStep = await claudeHook(fixture, service, {
      hook_event_name: "PostToolUse",
      session_id: "s-flap",
      prompt_id: "p1",
      tool_name: "Bash",
      tool_input: { command: "npm test" },
      tool_response: {},
    })
    assert.equal(countWithdrawalNotices(bashStep, "tdd-skill"), 0)
    assert.doesNotMatch(bashStep, /withdrawn|stopped belonging/)

    // Returning to the test file must not treat tdd-skill as a fresh re-join.
    const editSecond = await claudeHook(fixture, service, {
      hook_event_name: "PostToolUse",
      session_id: "s-flap",
      prompt_id: "p1",
      tool_name: "Edit",
      tool_input: { file_path: "src/app.test.ts" },
      tool_response: {},
    })
    assert.doesNotMatch(editSecond, /The body of tdd-skill/)
  } finally {
    await service.close()
    fixture.cleanup()
  }
})

test("withdrawing a skill speaks exactly one notice in Claude Code and Antigravity", async () => {
  const fixture = writeFixture()
  const service = await startRizzstructionsService({ configDir: fixture.configDir, port: 0, announce: false })
  try {
    // Claude Code
    await claudeHook(fixture, service, {
      hook_event_name: "UserPromptSubmit",
      session_id: "s-cc-once",
      prompt_id: "p1",
      prompt: "fix the web design and css layout of the page",
    })
    const ccLeave = await claudeHook(fixture, service, {
      hook_event_name: "UserPromptSubmit",
      session_id: "s-cc-once",
      prompt_id: "p2",
      prompt: "now check the database schema",
    })
    assert.match(ccLeave, /cannot be taken out of the context/)
    assert.equal(countWithdrawalNotices(ccLeave, "web-craft"), 1, `expected 1 withdrawal notice, got:\n${ccLeave}`)

    // Antigravity
    await antigravityHook(fixture, service, {
      hookEventName: "PreInvocation",
      conversationId: "c-ag-once",
      invocationNum: 0,
      lastUserInput: "fix the web design and css layout of the page",
    })
    const agLeave = await antigravityHook(fixture, service, {
      hookEventName: "PreInvocation",
      conversationId: "c-ag-once",
      invocationNum: 0,
      lastUserInput: "now check the database schema",
    })
    assert.match(agLeave, /cannot be taken out of the context/)
    assert.equal(countWithdrawalNotices(agLeave, "web-craft"), 1, `expected 1 withdrawal notice, got:\n${agLeave}`)
  } finally {
    await service.close()
    fixture.cleanup()
  }
})

test("same-turn skill re-join after eviction is delivered and a subsequent leave speaks once", async () => {
  const fixture = writeFixture()
  const service = await startRizzstructionsService({ configDir: fixture.configDir, port: 0, announce: false })
  try {
    await claudeHook(fixture, service, {
      hook_event_name: "UserPromptSubmit",
      session_id: "s-rejoin",
      prompt_id: "p1",
      prompt: "work through the repository",
    })

    // 1. Join testing-craft via a test path.
    const joined = await claudeHook(fixture, service, {
      hook_event_name: "PostToolUse",
      session_id: "s-rejoin",
      prompt_id: "p1",
      tool_name: "Edit",
      tool_input: { file_path: "src/app.test.ts" },
      tool_response: {},
    })
    assert.match(joined, /The body of tdd-skill/)

    // 2. Touch 12 unrelated paths so src/app.test.ts ages out of the recent-paths window.
    let firstLeave = ""
    for (let i = 1; i <= 12; i++) {
      firstLeave += await claudeHook(fixture, service, {
        hook_event_name: "PostToolUse",
        session_id: "s-rejoin",
        prompt_id: "p1",
        tool_name: "Edit",
        tool_input: { file_path: `docs/note-${i}.md` },
        tool_response: {},
      })
    }
    assert.equal(countWithdrawalNotices(firstLeave, "tdd-skill"), 1, `expected 1 withdrawal notice on leave, got:\n${firstLeave}`)

    // 3. Re-join testing-craft in the SAME turn p1: stale state.injected must not hide the full delivery.
    const rejoined = await claudeHook(fixture, service, {
      hook_event_name: "PostToolUse",
      session_id: "s-rejoin",
      prompt_id: "p1",
      tool_name: "Edit",
      tool_input: { file_path: "src/app.test.ts" },
      tool_response: {},
    })
    assert.match(rejoined, /The body of tdd-skill/)

    // 4. Age out again in the SAME turn p1: stale state.told must not hide the second withdrawal.
    let secondLeave = ""
    for (let i = 1; i <= 12; i++) {
      secondLeave += await claudeHook(fixture, service, {
        hook_event_name: "PostToolUse",
        session_id: "s-rejoin",
        prompt_id: "p1",
        tool_name: "Edit",
        tool_input: { file_path: `docs/other-${i}.md` },
        tool_response: {},
      })
    }
    assert.equal(countWithdrawalNotices(secondLeave, "tdd-skill"), 1, `expected 1 withdrawal notice on second leave, got:\n${secondLeave}`)
  } finally {
    await service.close()
    fixture.cleanup()
  }
})
