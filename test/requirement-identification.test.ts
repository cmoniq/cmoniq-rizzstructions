import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  RizzstructionsEngine,
  compileServiceRules,
  createRequirementIdentificationInstruction,
  readOntology,
  renderRequirementIdentification,
  type ContractRequirementContext,
  type DeliverySink,
  type RequirementOpeningSnapshot,
} from "../src/index.js"

/**
 * Proves TST-RIZ-077 — the system requirements whose proof this suite carries.
 */

/**
 * The ontology of a workspace: the concepts and the words to avoid of its requirements.
 *
 * The file is the one of a workspace: its version, its concepts and its contracts. A file
 * without them is not an ontology that `reqcoon ontology --check` accepts.
 */
function writeOntology(dir: string, concepts: readonly unknown[]): void {
  mkdirSync(join(dir, ".reqcoon"), { recursive: true })
  writeFileSync(
    join(dir, ".reqcoon", "ontology.json"),
    JSON.stringify({ version: 1, concepts, dependsOn: [] }),
  )
}

/** The concept of the landing, as the ontology of the workspace holds it. */
const LANDING = {
  id: "landing",
  label: "Branch landing",
  definition:
    "Integration of committed work from a worktree into its base branch. Publishing and cleanup are separate outcomes.",
  srqs: [],
}

/** The concept that names the words to avoid, as the ontology of the workspace holds it. */
const PR_READY = {
  id: "pr-ready",
  label: "PR-ready branch",
  definition:
    "A branch that carries the commits of a batch task whose tests passed; the run of the batch task lands the branch on the base branch of the repository, and the work of the task reaches the base branch with the landing.",
  avoid: ["review-ready branch"],
  srqs: [],
}

/** The snapshot of the contract state of a session in the reading phase. */
function snapshot(
  context?: ContractRequirementContext,
  claimedTask?: { readonly id: string; readonly project?: string },
): RequirementOpeningSnapshot {
  return {
    phase: "reading",
    isChatOnly: false,
    requirements: {
      registered: true,
      searched: false,
      projects: ["rizzstructions", "rattorney"],
      ...(claimedTask ? { claimedTask } : {}),
      ...(context ? { context } : {}),
    },
  }
}

/** The text the instruction delivers for a session in the reading phase. */
async function delivered(workspace: string | undefined, state: RequirementOpeningSnapshot): Promise<string> {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("request-contract", [
    createRequirementIdentificationInstruction({ workspace }),
  ])
  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (text) => void pushed.push(text) }
  engine.setState("ses-1", "contract", state)
  engine.noteUserPrompt("ses-1")
  await engine.evaluate("ses-1", "prompt", {}, sink)
  return pushed.join("\n")
}

test("without a claimed task the instruction stays silent on untasked turns", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-requirement-identification-"))
  try {
    writeOntology(dir, [LANDING, PR_READY])
    const text = await delivered(dir, snapshot())
    assert.equal(text, "", "untasked sessions omit the requirement-search prompt (SRQ-RIZ-075)")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a claimed task without a requirement context scopes the search prompt to the task project", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-requirement-identification-"))
  try {
    writeOntology(dir, [LANDING, PR_READY])
    const text = await delivered(dir, snapshot(undefined, { id: "task:t-1", project: "rizzstructions" }))
    assert.match(text, /reqcoon search --project rizzstructions/, "the search targets the claimed task's project")
    assert.match(text, /Record the governing IDs in `requests\[\]\.requirements`/, "instructs citing governing requirement IDs")
    assert.match(text, /Cite only what governs the work/, "instructs citing only governing requirements")
    assert.doesNotMatch(text, /rattorney/, "other workspace projects are omitted")
    assert.doesNotMatch(text, /SRQ-RIZ-075/, "no requirement is named")
    assert.doesNotMatch(text, /Branch landing/, "no concept is named")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a fresh requirement context replaces the search with the governing requirements and the concepts of the ontology", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-requirement-identification-"))
  try {
    writeOntology(dir, [LANDING, PR_READY])
    const text = await delivered(
      dir,
      snapshot({
        governing: [{ id: "SRQ-RIZ-075" }, { id: "SRQ-RAT-187" }],
        concepts: ["landing", "pr-ready"],
        fresh: true,
        changed: [],
        source: "task",
      }),
    )
    assert.match(text, /SRQ-RIZ-075/, "the governing requirement is named")
    assert.match(text, /SRQ-RAT-187/, "every governing requirement is named")
    assert.match(text, /Branch landing/, "the label of the concept is named")
    assert.match(
      text,
      /Integration of committed work from a worktree into its base branch/,
      "the definition of the concept is named",
    )
    assert.match(text, /review-ready branch/, "the word to avoid is named")
    assert.doesNotMatch(text, /reqcoon search/, "the search is not asked for")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a requirement context that is not fresh names the changed requirements with the instruction to show them again", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-requirement-identification-"))
  try {
    writeOntology(dir, [LANDING, PR_READY])
    const text = await delivered(
      dir,
      snapshot({
        governing: [{ id: "SRQ-RIZ-075" }, { id: "SRQ-RAT-187" }],
        concepts: ["landing"],
        fresh: false,
        changed: ["SRQ-RAT-187"],
        source: "task",
      }),
    )
    assert.match(text, /SRQ-RAT-187/, "the changed requirement is named")
    assert.match(text, /reqcoon show/, "the instruction to show it again is given")
    assert.doesNotMatch(text, /Branch landing/, "the concepts are not named")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the ontology of the workspace is read when the instruction is rendered", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-requirement-identification-"))
  try {
    const instruction = createRequirementIdentificationInstruction({ workspace: dir })
    const state = snapshot({
      governing: [{ id: "SRQ-RIZ-075" }],
      concepts: ["landing"],
      fresh: true,
      changed: [],
      source: "task",
    })
    // The workspace holds no ontology yet: the instruction names the governing requirements alone.
    const engine = new RizzstructionsEngine()
    engine.replaceOwnerRules("request-contract", [instruction])
    const pushed: string[] = []
    const sink: DeliverySink = { pushTranscript: (text) => void pushed.push(text) }
    engine.setState("ses-1", "contract", state)
    engine.noteUserPrompt("ses-1")
    await engine.evaluate("ses-1", "prompt", {}, sink)
    assert.doesNotMatch(pushed.join("\n"), /Branch landing/, "the concept is not named yet")

    // The ontology arrives: the next rendering names the concept.
    writeOntology(dir, [LANDING, PR_READY])
    pushed.length = 0
    engine.noteUserPrompt("ses-1")
    await engine.evaluate("ses-1", "prompt", {}, sink)
    assert.match(pushed.join("\n"), /Branch landing/, "the concept is named")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the service reads the ontology of the workspace of the requirements", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-requirement-identification-"))
  try {
    mkdirSync(join(dir, ".reqcoon", "projects"), { recursive: true })
    writeOntology(dir, [LANDING, PR_READY])
    const registry = join(dir, "cmoniq-tools.json")
    writeFileSync(
      registry,
      JSON.stringify({
        version: 1,
        tools: {
          rattorney: { package: "@cmoniq/cmoniq-rattorney" },
          reqcoon: { package: "@cmoniq/cmoniq-reqcoon", enabled: true },
        },
      }),
    )
    const machine = { CMONIQ_TOOLS_FILE: registry, RIZZSTRUCTIONS_CONFIG_DIR: join(dir, "playbook") }
    const rules = await compileServiceRules(undefined, dir, [], machine)
    const instruction = rules.byOwner.get("request-contract")?.find(
      (rule) => rule.id === "requirement-identification",
    )
    assert.ok(instruction, "the instruction of the requirements is compiled")
    const rendered = await instruction.render?.({
      sessionID: "ses-1",
      event: "prompt",
      payload: {},
      turn: 1,
      toolCalls: 0,
      now: 0,
      notes: new Map(),
      state: <T = unknown>() =>
        snapshot({
          governing: [{ id: "SRQ-RIZ-075" }],
          concepts: ["landing"],
          fresh: true,
          changed: [],
          source: "task",
        }) as unknown as T,
    })
    assert.match(String(rendered?.forms.full), /Branch landing/, "the concept of the workspace is named")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the requirement identification obeys all three reqcoon registry states and reqcoonLookup opt-out (SRQ-REQ-081)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-requirement-identification-"))
  try {
    mkdirSync(join(dir, ".reqcoon", "projects"), { recursive: true })
    writeOntology(dir, [LANDING, PR_READY])
    const registry = join(dir, "cmoniq-tools.json")
    // The toggles of rattorney reach the service through the registry: the entry of rattorney
    // names the file they live in. The service never looks for them in the environment.
    const rattorneyConfigDir = join(dir, "rattorney-config")
    mkdirSync(rattorneyConfigDir, { recursive: true })
    const machine = {
      CMONIQ_TOOLS_FILE: registry,
      RIZZSTRUCTIONS_CONFIG_DIR: join(dir, "playbook"),
    }

    // 1. Unregistered: rattorney alone (default reqcoonLookup: true) must NOT prompt for reqcoon.
    writeFileSync(
      registry,
      JSON.stringify({
        version: 1,
        tools: { rattorney: { package: "@cmoniq/cmoniq-rattorney" } },
      }),
    )
    let rules = await compileServiceRules(undefined, dir, [], machine)
    assert.equal(
      (rules.byOwner.get("request-contract") ?? []).some((rule) => rule.id === "requirement-identification"),
      false,
      "unregistered reqcoon keeps requirement-identification silent",
    )

    // 2. Registered but disabled: must stay silent.
    writeFileSync(
      registry,
      JSON.stringify({
        version: 1,
        tools: {
          rattorney: { package: "@cmoniq/cmoniq-rattorney" },
          reqcoon: { package: "@cmoniq/cmoniq-reqcoon", enabled: false },
        },
      }),
    )
    rules = await compileServiceRules(undefined, dir, [], machine)
    assert.equal(
      (rules.byOwner.get("request-contract") ?? []).some((rule) => rule.id === "requirement-identification"),
      false,
      "disabled reqcoon keeps requirement-identification silent",
    )

    // 3. Registered and enabled: speaks.
    writeFileSync(
      registry,
      JSON.stringify({
        version: 1,
        tools: {
          rattorney: { package: "@cmoniq/cmoniq-rattorney" },
          reqcoon: { package: "@cmoniq/cmoniq-reqcoon", enabled: true },
        },
      }),
    )
    rules = await compileServiceRules(undefined, dir, [], machine)
    assert.equal(
      (rules.byOwner.get("request-contract") ?? []).some((rule) => rule.id === "requirement-identification"),
      true,
      "registered and enabled reqcoon activates requirement-identification",
    )

    // 4. Registered and enabled, but rattorney config opts out via reqcoonLookup: false.
    const rattorneyConfigPath = join(rattorneyConfigDir, "config.json")
    writeFileSync(
      rattorneyConfigPath,
      JSON.stringify({ features: { reqcoonLookup: false } }),
    )
    writeFileSync(
      registry,
      JSON.stringify({
        version: 1,
        tools: {
          rattorney: { package: "@cmoniq/cmoniq-rattorney", configFiles: [rattorneyConfigPath] },
          reqcoon: { package: "@cmoniq/cmoniq-reqcoon", enabled: true },
        },
      }),
    )
    rules = await compileServiceRules(undefined, dir, [], machine)
    assert.equal(
      (rules.byOwner.get("request-contract") ?? []).some((rule) => rule.id === "requirement-identification"),
      false,
      "explicit rattorney reqcoonLookup: false still opts out even when reqcoon is enabled",
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a workspace without an ontology names the governing requirements alone", () => {
  const text = renderRequirementIdentification(
    snapshot({
      governing: [{ id: "SRQ-RIZ-075" }],
      concepts: ["landing"],
      fresh: true,
      changed: [],
      source: "task",
    }),
  )
  assert.match(String(text), /SRQ-RIZ-075/, "the governing requirement is named")
  assert.doesNotMatch(String(text), /landing/, "the concept is not named")
})

test("an ontology that cannot be read holds no concept and refuses nothing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-requirement-identification-"))
  try {
    mkdirSync(join(dir, ".reqcoon"), { recursive: true })
    writeFileSync(join(dir, ".reqcoon", "ontology.json"), "{ not json")
    const text = await delivered(
      dir,
      snapshot({
        governing: [{ id: "SRQ-RIZ-075" }],
        concepts: ["landing"],
        fresh: true,
        changed: [],
        source: "task",
      }),
    )
    assert.match(text, /SRQ-RIZ-075/, "the governing requirement is named")
    assert.doesNotMatch(text, /landing/, "the concept of a broken file is not named")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a concept the ontology does not know is not named", () => {
  const text = renderRequirementIdentification(
    snapshot({
      governing: [{ id: "SRQ-RIZ-075" }],
      concepts: ["landing", "unknown-concept"],
      fresh: true,
      changed: [],
      source: "task",
    }),
    readOntology(undefined),
  )
  assert.match(String(text), /SRQ-RIZ-075/, "the governing requirement is named")
  assert.doesNotMatch(String(text), /unknown-concept/, "the unknown concept is not named")
})

test("a fresh context that names no requirement tells the agent to leave the list empty", () => {
  const text = renderRequirementIdentification(
    snapshot({ governing: [], concepts: [], fresh: true, changed: [], source: "task" }),
  )
  assert.match(String(text), /names no requirement/, "the empty context is named")
  assert.doesNotMatch(String(text), /reqcoon search/, "the search is not asked for")
})
