import test from "node:test"
import assert from "node:assert/strict"
import { canonicalToolName, speaksAt } from "../src/conditional-instructions/cli-instruction.js"
import type { TargetInstructionSpec } from "../src/targets/types.js"
import {
  DOCS_PATH,
  WINDOWS_DOCS_PATH,
  evaluate,
  runInstruction,
  writeFixture,
} from "./fixtures/cli-instruction.js"

/**
 * The CLI of rizzstructions — the commands that answer the moment of a session.
 *
 * The tests of the hook of Antigravity live in `antigravity-cli.test.ts`: they share the
 * fixture of this file.
 */
test("the conditional instruction of a documentation edit speaks for the path of the edit", () => {
  const fixture = writeFixture()
  try {
    const matched = evaluate("post-tool", { tool: "edit_file", path: DOCS_PATH }, fixture.configDir)

    assert.deepEqual(
      matched.map((match) => match.id),
      ["docs-build-reminder", "docusaurus-link-check"],
    )
    assert.equal(matched[0].scope, "domain:technical-writing")
  } finally {
    fixture.cleanup()
  }
})

test("the path of a Windows host matches the conditional instruction as well", () => {
  const fixture = writeFixture()
  try {
    const matched = evaluate("post-tool", { tool: "edit_file", path: WINDOWS_DOCS_PATH }, fixture.configDir)

    assert.deepEqual(
      matched.map((match) => match.id),
      ["docs-build-reminder", "docusaurus-link-check"],
    )
  } finally {
    fixture.cleanup()
  }
})

test("the tools of the hosts are the tools of the conditional instructions", () => {
  const fixture = writeFixture()
  try {
    for (const tool of ["edit_file", "replace_file_content", "multi_replace_file_content", "edit", "apply_patch"]) {
      const matched = evaluate("post-tool", { tool, path: DOCS_PATH }, fixture.configDir)
      assert.ok(
        matched.some((match) => match.id === "docusaurus-link-check"),
        `"${tool}" reaches the conditional instruction of an edit`,
      )
    }

    // A tool that does not touch a file says nothing about an edit.
    const reading = evaluate("post-tool", { tool: "view_file", path: DOCS_PATH }, fixture.configDir)
    assert.deepEqual(reading, [])
  } finally {
    fixture.cleanup()
  }
})

test("the tools of Codex are the tools of the conditional instructions", () => {
  assert.equal(canonicalToolName("Bash"), "bash")
  assert.equal(canonicalToolName("apply_patch"), "edit")
  assert.equal(canonicalToolName("request_user_input_async"), "question")
})

test("an edit of an unrelated file speaks of nothing", () => {
  const fixture = writeFixture()
  try {
    assert.deepEqual(evaluate("post-tool", { tool: "edit_file", path: "README.md" }, fixture.configDir), [])
  } finally {
    fixture.cleanup()
  }
})

test("a conditional instruction speaks for each alternative of its trigger", () => {
  const spec: TargetInstructionSpec = {
    id: "docs-or-build",
    label: "docs or build",
    on: "tool.after",
    trigger: {
      when: { commandMatches: "npm run build" },
      any: [{ tools: ["edit_file"], pathContains: ["05_documentation/docs/"] }],
      followUpAction: "Run the fast link check.",
    },
    forms: { full: "Run the check.", brief: "Run the check.", nudge: "Check." },
  }
  assert.equal(speaksAt(spec, { event: "post-tool", tool: "bash", command: "npm run build" }), true)
  assert.equal(speaksAt(spec, { event: "post-tool", tool: "edit", path: DOCS_PATH }), true)
  assert.equal(speaksAt(spec, { event: "post-tool", tool: "edit", path: "README.md" }), false)
  assert.equal(speaksAt(spec, { event: "pre-tool", tool: "edit", path: DOCS_PATH }), false)
})

test("a conditional instruction that is switched off is never spoken", () => {
  const fixture = writeFixture()
  try {
    const matched = evaluate(
      "prompt",
      { prompt: "edit the plugin", path: "02_configs/opencode/agent-harness/plugins/x.ts" },
      fixture.configDir,
    )

    assert.deepEqual(
      matched.map((match) => match.id),
      ["validate-after-edit"],
    )
    assert.equal(matched.some((match) => match.id === "switched-off"), false)
  } finally {
    fixture.cleanup()
  }
})

test("the conditional instruction of a prompt speaks when the prompt says it", () => {
  const fixture = writeFixture()
  try {
    const matched = evaluate(
      "prompt",
      { prompt: "please edit the plugin", path: "02_configs/opencode/agent-harness/plugins/x.ts" },
      fixture.configDir,
    )

    assert.deepEqual(
      matched.map((match) => match.id),
      ["validate-after-edit"],
    )
  } finally {
    fixture.cleanup()
  }
})

test("the cli prints the conditional instruction of the moment and nothing else", async () => {
  const fixture = writeFixture()
  try {
    const spoken = await runInstruction([
      "hook",
      "--event",
      "post-tool",
      "--tool",
      "edit_file",
      "--path",
      DOCS_PATH,
      "--config",
      fixture.configDir,
    ])

    assert.equal(spoken.status, 0)
    assert.ok(spoken.stdout.includes("Docusaurus docs edited — run the fast link check."))

    const silent = await runInstruction([
      "hook",
      "--event",
      "post-tool",
      "--tool",
      "edit_file",
      "--path",
      "README.md",
      "--config",
      fixture.configDir,
    ])

    assert.equal(silent.status, 0)
    assert.equal(silent.stdout, "")
  } finally {
    fixture.cleanup()
  }
})

test("the cli reads the payload of a hook from stdin", async () => {
  const fixture = writeFixture()
  try {
    const payload = JSON.stringify({
      conversationId: "c1",
      workspacePaths: ["/workspace/project"],
      toolCall: {
        name: "replace_file_content",
        args: { TargetFile: DOCS_PATH, Instruction: "fix the typo" },
      },
      stepIdx: 3,
    })

    const result = await runInstruction(["hook", "--event", "post-tool", "--stdin", "--config", fixture.configDir], {
      input: payload,
    })

    assert.equal(result.status, 0)
    assert.ok(result.stdout.includes("Docusaurus docs edited — run the fast link check."))
  } finally {
    fixture.cleanup()
  }
})

test("a payload that is not JSON never blocks a tool call", async () => {
  const fixture = writeFixture()
  try {
    const result = await runInstruction(["hook", "--event", "post-tool", "--stdin", "--config", fixture.configDir], {
      input: "{not json at all",
    })

    assert.equal(result.status, 0)
    assert.equal(result.stdout, "")
    assert.ok(result.stderr.length > 0)
  } finally {
    fixture.cleanup()
  }
})

test("a config that is not there never blocks a tool call", async () => {
  const result = await runInstruction(["hook", "--event", "post-tool", "--path", DOCS_PATH, "--config", "/tmp/does-not-exist"])

  assert.equal(result.status, 0)
  assert.equal(result.stdout, "")
})

test("the json of the cli is sorted by priority and free of duplicates", async () => {
  const fixture = writeFixture()
  try {
    const result = await runInstruction([
      "hook",
      "--event",
      "post-tool",
      "--tool",
      "edit_file",
      "--path",
      DOCS_PATH,
      "--config",
      fixture.configDir,
      "--json",
    ])

    assert.equal(result.status, 0)
    const parsed = JSON.parse(result.stdout) as {
      event: string
      matched: Array<{ id: string; priority: string }>
    }

    assert.equal(parsed.event, "post-tool")
    assert.deepEqual(
      parsed.matched.map((match) => match.id),
      ["docs-build-reminder", "docusaurus-link-check"],
    )
    // The priority of a prompt is a name, not a number: the rank of the names is what orders them.
    const rank: Record<string, number> = { critical: 4, high: 3, normal: 2, low: 1 }
    assert.ok(rank[parsed.matched[0].priority] >= rank[parsed.matched[1].priority])

    // The ids are unique: one conditional instruction speaks once.
    const ids = parsed.matched.map((match) => match.id)
    assert.equal(new Set(ids).size, ids.length)
  } finally {
    fixture.cleanup()
  }
})
