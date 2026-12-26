import test from "node:test"
import assert from "node:assert/strict"
import {
  RizzstructionsEngine,
  buildChainPropagationInstruction,
  createChainPropagationInstructions,
  type ChainReport,
  type DeliverySink,
} from "../src/index.js"

/**
 * TST-RIZ-009: cross-IDE read/edit chain propagation, once-per-file deduplication,
 * read-only silence on unlinked and evidence files, and observe-only deferred flush.
 */

const REPORT: ChainReport = {
  workspaceRoot: "/workspace/repo",
  systems: [
    {
      id: "rizzstructions",
      name: "rizzstructions",
      mode: "internal",
      rootDir: "/workspace/repo/08_devOps_projects/rizzstructions",
      manifestPath: "/workspace/repo/.reqcoon/projects/rizzstructions.json",
      prqs: [
        {
          id: "PRQ-RIZ-001",
          title: "Keep agent aligned",
          directUcs: [{ id: "UC-RIZ-005", title: "Deliver workflow instructions", prqs: ["PRQ-RIZ-001"] }],
        },
      ],
      srqs: [
        {
          id: "SRQ-RIZ-009",
          requirement: "Surface requirement chains on read and edit.",
          alignmentState: "aligned",
          serves: ["UC-RIZ-005"],
          impl: [{ path: "src/conditional-instructions/chain-propagation.ts", exists: true }],
          tests: [{ path: "test/chain-propagation.test.ts", exists: true }],
          docs: [{ path: "README.md", exists: true }],
        },
      ],
      reverseImpl: [
        { path: "src/conditional-instructions/chain-propagation.ts", exists: true, srqs: ["SRQ-RIZ-009"], orphan: false },
        { path: "src/conditional-instructions/unlinked.ts", exists: true, srqs: [], orphan: true },
      ],
    },
  ],
}

test("TST-RIZ-009: buildChainPropagationInstruction in read mode suppresses orphans and evidence files", () => {
  const linked = buildChainPropagationInstruction(
    "src/conditional-instructions/chain-propagation.ts",
    REPORT,
    { mode: "read" },
  )
  assert.ok(linked)
  assert.match(linked.text, /^Requirement chain — reading /m)
  assert.match(linked.text, /SRQ-RIZ-009/)
  assert.match(linked.text, /reqcoon show/)

  assert.equal(
    buildChainPropagationInstruction("src/conditional-instructions/unlinked.ts", REPORT, { mode: "read" }),
    undefined,
    "unlinked implementation files stay silent on read",
  )
  assert.equal(
    buildChainPropagationInstruction("test/chain-propagation.test.ts", REPORT, { mode: "read" }),
    undefined,
    "test evidence files stay silent on read",
  )
  assert.equal(
    buildChainPropagationInstruction("README.md", REPORT, { mode: "read" }),
    undefined,
    "doc evidence files stay silent on read",
  )
})

test("TST-RIZ-009: Antigravity/IDE tool names (read_file, edit_file, write_file) and top-level path work across sessions", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("chain-propagation", createChainPropagationInstructions({ report: REPORT }))

  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (t) => void pushed.push(t) }

  // Read via top-level payload.path (as rizzstructions-tool/ide-adapter delivers).
  await engine.evaluate(
    "s-ide",
    "tool.after",
    { tool: "read_file", path: "/workspace/repo/08_devOps_projects/rizzstructions/src/conditional-instructions/chain-propagation.ts" },
    sink,
  )
  assert.equal(pushed.length, 1)
  assert.match(pushed[0] ?? "", /SRQ-RIZ-009/)

  // Subsequent edit_file on the already-surfaced linked file does not duplicate the chain.
  await engine.evaluate(
    "s-ide",
    "tool.after",
    { tool: "edit_file", input: { Path: "/workspace/repo/08_devOps_projects/rizzstructions/src/conditional-instructions/chain-propagation.ts" } },
    sink,
  )
  assert.equal(pushed.length, 1, "linked file surfaced on read is not repeated on edit")

  // write_file on an unlinked internal file warns once.
  await engine.evaluate(
    "s-ide",
    "tool.after",
    { tool: "write_file", path: "/workspace/repo/08_devOps_projects/rizzstructions/src/conditional-instructions/unlinked.ts" },
    sink,
  )
  assert.equal(pushed.length, 2)
  assert.match(pushed[1] ?? "", /orphan file/)

  // Second edit on the same unlinked file does not spam the orphan warning again.
  await engine.evaluate(
    "s-ide",
    "tool.after",
    { tool: "edit_file", path: "/workspace/repo/08_devOps_projects/rizzstructions/src/conditional-instructions/unlinked.ts" },
    sink,
  )
  assert.equal(pushed.length, 2)
})

test("TST-RIZ-009: the same file touched in a relative and in an absolute form surfaces its chain once", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("chain-propagation", createChainPropagationInstructions({ report: REPORT }))

  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (t) => void pushed.push(t) }

  const LINKED = "src/conditional-instructions/chain-propagation.ts"
  const ABSOLUTE = `/workspace/repo/08_devOps_projects/rizzstructions/${LINKED}`
  const WORKSPACE_RELATIVE = `08_devOps_projects/rizzstructions/${LINKED}`

  // The file is read with the path relative to the project.
  await engine.evaluate("s-mixed", "tool.after", { tool: "read_file", path: LINKED }, sink)
  assert.equal(pushed.length, 1)
  assert.match(pushed[0] ?? "", /SRQ-RIZ-009/)

  // The same file is edited with its absolute path: the chain does not come a second time.
  await engine.evaluate("s-mixed", "tool.after", { tool: "edit_file", path: ABSOLUTE }, sink)
  assert.equal(pushed.length, 1, "the chain of a file is surfaced once, however its path is written")

  // The path relative to the workspace names the same file as well.
  await engine.evaluate("s-mixed", "tool.after", { tool: "edit_file", path: WORKSPACE_RELATIVE }, sink)
  assert.equal(pushed.length, 1, "the path relative to the workspace names the same file")

  // The other way round: the absolute path first, the relative path after.
  await engine.evaluate("s-mixed-2", "tool.after", { tool: "edit_file", path: ABSOLUTE }, sink)
  assert.equal(pushed.length, 2)
  assert.match(pushed[1] ?? "", /SRQ-RIZ-009/)

  await engine.evaluate("s-mixed-2", "tool.after", { tool: "read_file", path: LINKED }, sink)
  assert.equal(pushed.length, 2, "the chain of a file is surfaced once, however its path is written")
})

test("TST-RIZ-009: the orphan warning of a file comes once, however its path is written", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("chain-propagation", createChainPropagationInstructions({ report: REPORT }))

  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (t) => void pushed.push(t) }

  const ORPHAN = "src/conditional-instructions/unlinked.ts"
  const ABSOLUTE = `/workspace/repo/08_devOps_projects/rizzstructions/${ORPHAN}`

  await engine.evaluate("s-orphan", "tool.after", { tool: "write_file", path: ABSOLUTE }, sink)
  assert.equal(pushed.length, 1)
  assert.match(pushed[0] ?? "", /orphan file/)

  // The same file, written with the path relative to the project: the warning does not repeat.
  await engine.evaluate("s-orphan", "tool.after", { tool: "edit_file", path: ORPHAN }, sink)
  assert.equal(pushed.length, 1, "the orphan warning of a file comes once, however its path is written")
})

test("TST-RIZ-009: observeOnly tool.after queues the chain and flushes on the next speakable prompt", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("chain-propagation", createChainPropagationInstructions({ report: REPORT }))

  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (t) => void pushed.push(t) }

  // Observe-only tool.after (Antigravity PostToolUse): tracker runs, no delivery emitted yet.
  await engine.evaluate(
    "s-obs",
    "tool.after",
    { tool: "edit_file", path: "/workspace/repo/08_devOps_projects/rizzstructions/src/conditional-instructions/chain-propagation.ts" },
    sink,
    { observeOnly: true },
  )
  assert.equal(pushed.length, 0)

  // Next speakable prompt flushes the queued chain.
  engine.noteUserPrompt("s-obs")
  await engine.evaluate("s-obs", "prompt", {}, sink)
  assert.equal(pushed.length, 1)
  assert.match(pushed[0] ?? "", /SRQ-RIZ-009/)
})
