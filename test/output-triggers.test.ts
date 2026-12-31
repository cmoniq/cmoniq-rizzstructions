import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createClaudeCodeAdapter, runHook } from "@cmoniq/cmoniq-ide-adapter"
import {
  createRizzstructionsTool,
  matchesPromptCondition,
  matchesSkillTrigger,
  type PromptFacts,
  type TargetRegistry,
} from "../src/index.js"
import { extractStepFacts as factsOf } from "../src/core/lifecycle-policy.js"
import { MAX_MATCHED_OUTPUT_CHARS, outputForMatching } from "../src/core/matched-output.js"
import type { InstructionContext } from "../src/core/types.js"
import { instructionPayload } from "../src/service/delivery.js"
import { workOfFacts } from "../src/service/skills.js"

/**
 * A trigger that answers to the output of a command.
 *
 * A tool is advertised to the agent at the moment it needs it, and the moment is often the
 * result of a command: a landing that reports a split base branch, a push that was deferred.
 * Proves SRQ-RIZ-073 — the system requirement whose proof this suite carries.
 */

/** The registry of the general layer: one conditional instruction that waits for an output. */
const REGISTRY: TargetRegistry = {
  general: {
    conditionalInstructions: [
      {
        id: "split-base-branch",
        label: "split base branch reminder",
        on: "tool.after",
        priority: "normal",
        trigger: { when: { outputMatches: "split base branch" }, followUpAction: "Realign the primary branch." },
        forms: {
          full: "The landing reported a split base branch - realign the primary branch.",
          brief: "The landing reported a split base branch - realign the primary branch.",
          nudge: "The landing reported a split base branch - realign the primary branch.",
        },
      },
    ],
  },
}

/** The facts of a moment in which a command printed the given output. */
function factsOfCommand(output: string | undefined, command = "rattorney land"): PromptFacts {
  return {
    tool: "bash",
    command,
    ...(output !== undefined ? { output } : {}),
    env: ["wsl"],
  }
}

/** The moment of a session, with the payload the service hands to the engine. */
function momentOf(payload: Record<string, unknown>): InstructionContext {
  return {
    sessionID: "a-session",
    event: "post-tool",
    payload,
    turn: 1,
    toolCalls: 1,
    now: 0,
    state: () => undefined,
    notes: new Map(),
  }
}

test("the trigger of a skill answers to the output of the command", () => {
  const trigger = { outputMatches: "split base branch" }

  assert.equal(
    matchesSkillTrigger(trigger, { command: "rattorney land", output: "the split base branch of main" }),
    true,
  )
  assert.equal(matchesSkillTrigger(trigger, { command: "rattorney land", output: "landed on main" }), false)
})

test("the condition of a prompt answers to the output of the command", () => {
  const condition = { outputMatches: "split base branch" }

  assert.equal(
    matchesPromptCondition(condition, factsOfCommand("the split base branch of main")),
    true,
  )
  assert.equal(matchesPromptCondition(condition, factsOfCommand("landed on main")), false)
})

test("the empty text is the output of a command that printed nothing", () => {
  // The command printed nothing: the empty text is its output, and the pattern of the empty text
  // answers to it.
  assert.equal(matchesSkillTrigger({ outputMatches: "^$" }, { command: "rattorney land", output: "" }), true)
  // The host passed nothing: the output is the empty text as well.
  assert.equal(matchesSkillTrigger({ outputMatches: "^$" }, { command: "rattorney land" }), true)
  // A pattern that needs a character answers to neither of them.
  assert.equal(matchesSkillTrigger({ outputMatches: "." }, { command: "rattorney land", output: "" }), false)
  assert.equal(matchesSkillTrigger({ outputMatches: "." }, { command: "rattorney land" }), false)
})

test("a trigger that names both patterns fires only when both match", () => {
  const trigger = { commandMatches: "rattorney land", outputMatches: "split base branch" }

  assert.equal(
    matchesSkillTrigger(trigger, { command: "rattorney land", output: "the split base branch of main" }),
    true,
  )
  // The command answers, the output does not.
  assert.equal(matchesSkillTrigger(trigger, { command: "rattorney land", output: "landed on main" }), false)
  // The output answers, the command does not.
  assert.equal(matchesSkillTrigger(trigger, { command: "git push", output: "split base branch" }), false)
})

test("the output of the command reaches the facts of the moment", () => {
  const payload = instructionPayload({ command: "rattorney land", output: "the split base branch of main" })

  assert.equal(payload.output, "the split base branch of main")
  // The engine reads the output out of the payload of the moment.
  assert.equal(factsOf(momentOf(payload), ["wsl"]).output, "the split base branch of main")
  // The skills of the session read it out of the facts of the service.
  assert.equal(
    workOfFacts({ command: "rattorney land", output: "the split base branch of main" }).output,
    "the split base branch of main",
  )
})

test("only the last 64 KiB of the output is matched", () => {
  const output = "x".repeat(MAX_MATCHED_OUTPUT_CHARS) + "the split base branch"

  const capped = outputForMatching(output)
  assert.equal(capped.length, MAX_MATCHED_OUTPUT_CHARS)
  assert.ok(capped.endsWith("the split base branch"))
  // The head of the output is dropped: it is too old to answer the question of the trigger.
  assert.equal(outputForMatching("the split base branch" + "x".repeat(MAX_MATCHED_OUTPUT_CHARS)).includes("split"), false)
})

test("the hook of Claude Code hands the output of the command to the trigger of a prompt", async () => {
  const root = mkdtempSync(join(tmpdir(), "rizz-output-"))
  try {
    writeFileSync(join(root, "targets.json"), JSON.stringify(REGISTRY, null, 2))
    const env = {
      ...process.env,
      RIZZSTRUCTIONS_STATE_DIR: join(root, "state"),
      RIZZSTRUCTIONS_CONFIG_DIR: root,
      // The test asks the tool, not a daemon: no service is started behind it.
      RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
    }
    const landing = await runHook({
      adapter: createClaudeCodeAdapter(),
      tools: [createRizzstructionsTool({ configDir: root, env })],
      payload: {
        session_id: "s1",
        cwd: "/work/sample-app",
        hook_event_name: "PostToolUse",
        prompt_id: "p1",
        tool_name: "Bash",
        tool_input: { command: "rattorney land" },
        tool_response: { stdout: "the split base branch of main" },
      },
    })

    // The output of the command holds the pattern, so the prompt speaks.
    assert.match(landing.stdout, /realign the primary branch/)

    // A command that printed something else says nothing.
    const quiet = await runHook({
      adapter: createClaudeCodeAdapter(),
      tools: [createRizzstructionsTool({ configDir: root, env })],
      payload: {
        session_id: "s2",
        cwd: "/work/sample-app",
        hook_event_name: "PostToolUse",
        prompt_id: "p2",
        tool_name: "Bash",
        tool_input: { command: "rattorney land" },
        tool_response: { stdout: "landed on main" },
      },
    })
    assert.doesNotMatch(quiet.stdout, /realign the primary branch/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
