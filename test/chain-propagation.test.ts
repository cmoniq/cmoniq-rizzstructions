import test from "node:test"
import assert from "node:assert/strict"
import {
  RizzstructionsEngine,
  buildChainPropagationInstruction,
  canonicalFileKey,
  createChainPropagationInstructions,
  indexSystem,
  type ChainReport,
  type DeliverySink,
} from "../src/index.js"

const WORKSPACE = "/workspace/sample-app"
const PROJECT_ROOT = `${WORKSPACE}/08_devOps_projects/rizzstructions`

/**
 * A report shaped like the JSON of `reqcoon report --json`:
 *
 * - `src/core/engine.ts` is claimed by one requirement,
 * - `src/shared.ts` is claimed by two (the m:n case),
 * - `test/engine.test.ts` and `README.md` are claimed as evidence only,
 * - `src/orphan.ts` is known to reqcoon as an orphan,
 * - `vendor-tool` is an external project and never reports unlinked files.
 * Proves TST-RIZ-009, TST-RIZ-023 — the system requirements whose proof this suite carries.
 */
function buildReport(): ChainReport {
  return {
    workspaceRoot: WORKSPACE,
    systems: [
      {
        id: "rizzstructions",
        name: "rizzstructions",
        mode: "internal",
        rootDir: PROJECT_ROOT,
        manifestPath: `${WORKSPACE}/.reqcoon/projects/rizzstructions.json`,
        prqs: [
          {
            id: "PRQ-RIZ-001",
            title: "Keep the agent aligned with the work",
            file: "docs/requirements/intent.md",
            epics: [
              {
                id: "EPI-RIZ-001",
                title: "Context routing and accountability",
                file: "docs/requirements/epics/EPI-RIZ-001-context-routing.md",
                ucs: [
                  {
                    id: "UC-RIZ-001",
                    title: "Route targets and inject contextual conditional instructions",
                    file: "docs/requirements/use-cases/UC-RIZ-001-route-targets.md",
                    prqs: ["PRQ-RIZ-001"],
                    epics: ["EPI-RIZ-001"],
                  },
                  {
                    id: "UC-RIZ-002",
                    title: "Keep agents accountable and inspectable",
                    file: "docs/requirements/use-cases/UC-RIZ-002-accountability.md",
                    prqs: ["PRQ-RIZ-001"],
                    epics: ["EPI-RIZ-001"],
                  },
                ],
              },
            ],
            directUcs: [],
          },
        ],
        unattachedUcs: [],
        srqs: [
          {
            id: "SRQ-RIZ-001",
            requirement: "The core conditional instruction engine shall evaluate registered conditional instructions.",
            alignmentState: "stale",
            serves: ["UC-RIZ-001"],
            file: "docs/requirements/system-requirements/rizzstructions.md",
            impl: [{ path: "src/core/engine.ts", exists: true }],
            tests: [{ path: "test/engine.test.ts", exists: true }],
            docs: [{ path: "README.md", exists: true }],
          },
          {
            id: "SRQ-RIZ-002",
            requirement: "The accountability loop shall inject its three conditional instructions.",
            alignmentState: "aligned",
            serves: ["UC-RIZ-002"],
            file: "docs/requirements/system-requirements/rizzstructions.md",
            impl: [
              { path: "src/conditional-instructions/accountability.ts", exists: true },
              { path: "src/shared.ts", exists: true },
            ],
            tests: [{ path: "test/accountability.test.ts", exists: true }],
            docs: [{ path: "README.md", exists: true }],
          },
          {
            id: "SRQ-RIZ-003",
            requirement: "The shared helper shall be usable by every conditional instruction.",
            alignmentState: "aligned",
            serves: ["UC-RIZ-001"],
            file: "docs/requirements/system-requirements/rizzstructions.md",
            impl: [{ path: "src/shared.ts", exists: true }],
            tests: [{ path: "test/engine.test.ts", exists: true }],
            docs: [{ path: "README.md", exists: true }],
          },
        ],
        reverseImpl: [
          { path: "src/core/engine.ts", exists: true, srqs: ["SRQ-RIZ-001"], orphan: false },
          { path: "src/shared.ts", exists: true, srqs: ["SRQ-RIZ-002", "SRQ-RIZ-003"], orphan: false },
          { path: "src/orphan.ts", exists: true, srqs: [], orphan: true },
        ],
      },
      {
        id: "vendor-tool",
        name: "vendor-tool",
        mode: "external",
        rootDir: "/workspace/vendor-tool",
        srqs: [
          {
            id: "SRQ-VEN-001",
            requirement: "The vendor library shall expose its entry point.",
            serves: [],
            file: "docs/requirements/system-requirements/vendor.md",
            impl: [{ path: "lib/index.ts", exists: true }],
          },
        ],
      },
    ],
  }
}

test("Chain propagation: a file of one requirement names the SRQ, its parent UC, the linked TEST and the linked DOC", () => {
  const instruction = buildChainPropagationInstruction("src/core/engine.ts", buildReport())

  assert.ok(instruction)
  assert.equal(instruction.links.length, 1)
  assert.equal(instruction.links[0]?.srq.id, "SRQ-RIZ-001")
  assert.equal(instruction.links[0]?.ucs[0]?.id, "UC-RIZ-001")
  assert.equal(instruction.links[0]?.epics[0]?.id, "EPI-RIZ-001")
  assert.equal(instruction.links[0]?.prqs[0]?.id, "PRQ-RIZ-001")
  assert.deepEqual(instruction.links[0]?.tests, ["test/engine.test.ts"])
  assert.deepEqual(instruction.links[0]?.docs, ["README.md"])

  assert.match(instruction.text, /^Requirement chain — the edit of src\/core\/engine\.ts touches the chain:/m)
  assert.match(instruction.text, /SRQ-RIZ-001/)
  assert.match(instruction.text, /PRQ-RIZ-001 → EPI-RIZ-001 → UC-RIZ-001 → SRQ-RIZ-001/)
  assert.match(instruction.text, /linked test\(s\): test\/engine\.test\.ts/)
  assert.match(instruction.text, /linked doc\(s\): README\.md/)
  assert.match(instruction.text, /Move the whole chain with the edit/)
  assert.equal(instruction.summary, "Requirement chain: SRQ-RIZ-001")
  assert.equal(instruction.orphans.length, 0)
})

test("Chain propagation: a shared file names every claiming requirement without duplicates", () => {
  const instruction = buildChainPropagationInstruction("src/shared.ts", buildReport())

  assert.ok(instruction)
  const ids = instruction.links.map((l) => l.srq.id)
  assert.deepEqual([...ids].sort(), ["SRQ-RIZ-002", "SRQ-RIZ-003"])
  assert.equal(new Set(ids).size, ids.length)

  // One bullet per requirement — the same requirement is never named twice.
  const bullets = instruction.text.match(/^- SRQ-/gm) ?? []
  assert.equal(bullets.length, 2)
  assert.match(instruction.text, /UC-RIZ-002 → SRQ-RIZ-002/)
  assert.match(instruction.text, /UC-RIZ-001 → SRQ-RIZ-003/)
})

test("Chain propagation: an unlinked file in an internal project asks to be linked or documented", () => {
  const report = buildReport()

  const orphan = buildChainPropagationInstruction("src/orphan.ts", report)
  assert.ok(orphan)
  assert.equal(orphan.links.length, 0)
  assert.equal(orphan.orphans.length, 1)
  assert.equal(orphan.orphans[0]?.confirmed, true)
  assert.match(orphan.text, /orphan file in the internal project rizzstructions: src\/orphan\.ts/)
  // The difference between the two kinds is stated: reqcoon knows this file as an orphan.
  assert.match(orphan.text, /reqcoon's reverse view lists it as an implementation file/)
  // The affordance is named: the manifest holds the links.
  assert.match(
    orphan.text,
    /link it in \.reqcoon\/projects\/rizzstructions\.json \(impl \/ test \/ doc\) or document why it exists/,
  )
  assert.equal(orphan.orphans[0]?.manifest, ".reqcoon/projects/rizzstructions.json")
  assert.match(orphan.text, /^Requirement chain — the edit of src\/orphan\.ts belongs to no chain:/m)

  // A file the report has never seen, but in the surface the project tracks.
  const fresh = buildChainPropagationInstruction("src/brand-new.ts", report)
  assert.ok(fresh)
  assert.equal(fresh.links.length, 0)
  assert.equal(fresh.orphans.length, 1)
  assert.equal(fresh.orphans[0]?.confirmed, false)
  assert.equal(fresh.orphans[0]?.path, "src/brand-new.ts")
  assert.match(fresh.text, /unlinked file in the internal project rizzstructions: src\/brand-new\.ts/)
  // The reverse view does not know this file either — that is what makes it unlinked.
  assert.match(fresh.text, /no requirement claims it, and reqcoon's reverse view does not list it either/)
  assert.equal(fresh.summary, "Requirement chain: 1 unlinked file(s)")
})

test("Chain propagation: a file that carries only evidence produces no conditional instruction", () => {
  const report = buildReport()

  // A test file is the evidence of a requirement: it moves with the chain, it does not
  // start it — an edit of it says nothing about what the requirement demands.
  assert.equal(buildChainPropagationInstruction("test/engine.test.ts", report), undefined)
  assert.equal(buildChainPropagationInstruction("test/accountability.test.ts", report), undefined)

  // A linked document is evidence as well.
  assert.equal(buildChainPropagationInstruction("README.md", report), undefined)
})

test("Chain propagation: the requirement document and the document of an ancestor carry the chain", () => {
  const report = buildReport()

  // The document of the requirement itself — every requirement of the system lives there.
  const requirement = buildChainPropagationInstruction(
    "docs/requirements/system-requirements/rizzstructions.md",
    report,
  )
  assert.ok(requirement)
  assert.deepEqual(
    requirement.links.map((l) => l.srq.id).sort(),
    ["SRQ-RIZ-001", "SRQ-RIZ-002", "SRQ-RIZ-003"],
  )

  // The document of an ancestor — the use case that serves the requirement.
  const ancestor = buildChainPropagationInstruction(
    "docs/requirements/use-cases/UC-RIZ-001-route-targets.md",
    report,
  )
  assert.ok(ancestor)
  assert.deepEqual(
    ancestor.links.map((l) => l.srq.id).sort(),
    ["SRQ-RIZ-001", "SRQ-RIZ-003"],
  )
})

test("Chain propagation: a file outside the tracked projects produces no conditional instruction", () => {
  const report = buildReport()

  assert.equal(buildChainPropagationInstruction("/tmp/scratch.txt", report), undefined)
  assert.equal(buildChainPropagationInstruction("notes/scratch.md", report), undefined)
  assert.equal(buildChainPropagationInstruction([], report), undefined)

  // An external project never reports an unlinked file either.
  assert.equal(buildChainPropagationInstruction("/workspace/vendor-tool/lib/new.ts", report), undefined)
})

test("Chain propagation: the absolute path of an edit resolves to the same chain", () => {
  const report = buildReport()

  const relative = buildChainPropagationInstruction("src/core/engine.ts", report)
  const absolute = buildChainPropagationInstruction(`${PROJECT_ROOT}/src/core/engine.ts`, report)
  assert.equal(absolute?.links[0]?.srq.id, "SRQ-RIZ-001")

  // Both name the same chain; the conditional instruction echoes the path the agent actually touched.
  const chainOf = (text: string): string => text.match(/^ {2}chain: .*/m)?.[0] ?? ""
  assert.equal(chainOf(relative?.text ?? ""), chainOf(absolute?.text ?? ""))
  assert.match(absolute?.text ?? "", new RegExp(`the edit of ${PROJECT_ROOT}/src/core/engine\\.ts`))
})

test("Chain propagation: the canonical name of a file is the same in every form of its path", () => {
  const report = buildReport()
  const indexes = report.systems.map((system) => indexSystem(system))

  // The path relative to the project, the path relative to the workspace and the absolute path
  // name one file, so they carry one name.
  const key = canonicalFileKey("src/core/engine.ts", indexes, report.workspaceRoot)
  assert.equal(
    canonicalFileKey(`${PROJECT_ROOT}/src/core/engine.ts`, indexes, report.workspaceRoot),
    key,
    "the absolute path names the same file as the path relative to the project",
  )
  assert.equal(
    canonicalFileKey("08_devOps_projects/rizzstructions/src/core/engine.ts", indexes, report.workspaceRoot),
    key,
    "the path relative to the workspace names the same file",
  )

  // A file of another project is another file, even when its path inside the project is the same.
  assert.notEqual(
    canonicalFileKey("/workspace/vendor-tool/lib/index.ts", indexes, report.workspaceRoot),
    key,
  )

  // A file no project owns keeps its own path.
  assert.equal(
    canonicalFileKey("/tmp/scratch.txt", indexes, report.workspaceRoot),
    "path|/tmp/scratch.txt",
  )
})

test("Chain propagation: the report may arrive as the JSON text of `reqcoon report --json`", () => {
  const instruction = buildChainPropagationInstruction("src/core/engine.ts", JSON.stringify(buildReport()))

  assert.equal(instruction?.links[0]?.srq.id, "SRQ-RIZ-001")
})

test("Chain propagation: the conditional instruction fires immediately on tool.after and deduplicates per file per session", async () => {
  const engine = new RizzstructionsEngine()
  engine.replaceOwnerRules("chain-propagation", createChainPropagationInstructions({ report: buildReport() }))

  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (t) => void pushed.push(t) }

  await engine.evaluate("s1", "tool.after", { tool: "edit", input: { filePath: "src/core/engine.ts" } }, sink)
  assert.equal(pushed.length, 1, "edit fires immediately on speakable tool.after")
  assert.match(pushed[0] ?? "", /Requirement chain/)
  assert.match(pushed[0] ?? "", /SRQ-RIZ-001/)

  // A subsequent read of the same already-surfaced file does not repeat the chain.
  await engine.evaluate("s1", "tool.after", { tool: "read", input: { filePath: "src/core/engine.ts" } }, sink)
  assert.equal(pushed.length, 1)

  // Reading a newly seen linked file surfaces its chain once.
  await engine.evaluate("s1", "tool.after", { tool: "read_file", path: "src/shared.ts" }, sink)
  assert.equal(pushed.length, 2)
  assert.match(pushed[1] ?? "", /reading src\/shared\.ts/)
  assert.match(pushed[1] ?? "", /SRQ-RIZ-002/)
  assert.match(pushed[1] ?? "", /SRQ-RIZ-003/)

  // Reading an unlinked orphan file stays completely silent.
  await engine.evaluate("s1", "tool.after", { tool: "read_file", path: "src/orphan.ts" }, sink)
  assert.equal(pushed.length, 2)

  // Editing an unlinked orphan file warns once.
  await engine.evaluate("s1", "tool.after", { tool: "edit_file", path: "src/orphan.ts" }, sink)
  assert.equal(pushed.length, 3)
  assert.match(pushed[2] ?? "", /orphan file/)

  // A file outside every tracked project says nothing at all.
  await engine.evaluate("s1", "tool.after", { tool: "edit_file", path: "/tmp/scratch.txt" }, sink)
  assert.equal(pushed.length, 3)
})

test("Chain propagation: a chain that the session has seen stays silent after a restart of the service", async () => {
  const pushed: string[] = []
  const sink: DeliverySink = { pushTranscript: (t) => void pushed.push(t) }
  const start = () => {
    const engine = new RizzstructionsEngine()
    engine.replaceOwnerRules("chain-propagation", createChainPropagationInstructions({ report: buildReport() }))
    return engine
  }
  const read = (engine: RizzstructionsEngine, path: string) => engine.evaluate("s1", "tool.after", { tool: "read_file", path }, sink)

  const before = start()
  await read(before, "src/core/engine.ts")
  assert.equal(pushed.length, 1)

  const after = start()
  after.importSessions(JSON.parse(JSON.stringify(before.exportSessions())))
  await read(after, "src/core/engine.ts")
  assert.equal(pushed.length, 1)
  await read(after, "src/shared.ts")
  assert.equal(pushed.length, 2, "a file that the session has not seen names its chain")
})

test("Chain propagation: unattachedUcs propagate on both implementation and ancestor UC edits", () => {
  const base = buildReport()
  const system = base.systems[0]!
  const report: ChainReport = {
    ...base,
    systems: [
      {
        ...system,
        unattachedUcs: [
          {
            id: "UC-RIZ-099",
            title: "Run standalone workflow outside an epic",
            file: "docs/requirements/use-cases/UC-RIZ-099-standalone.md",
            prqs: [],
            epics: [],
          },
        ],
        srqs: [
          ...(system.srqs ?? []),
          {
            id: "SRQ-RIZ-099",
            requirement: "The standalone workflow shall propagate its unattached use case.",
            alignmentState: "aligned",
            serves: ["UC-RIZ-099"],
            file: "docs/requirements/system-requirements/standalone.md",
            impl: [{ path: "src/standalone.ts", exists: true }],
            tests: [{ path: "test/standalone.test.ts", exists: true }],
          },
        ],
      },
      ...base.systems.slice(1),
    ],
  }

  const fromImpl = buildChainPropagationInstruction("src/standalone.ts", report)
  assert.ok(fromImpl)
  assert.equal(fromImpl.links.length, 1)
  assert.equal(fromImpl.links[0]?.srq.id, "SRQ-RIZ-099")
  assert.equal(fromImpl.links[0]?.ucs[0]?.id, "UC-RIZ-099")
  assert.deepEqual(fromImpl.links[0]?.epics, [])
  assert.deepEqual(fromImpl.links[0]?.prqs, [])
  assert.match(fromImpl.text, /chain: UC-RIZ-099 → SRQ-RIZ-099/)

  const fromUcDoc = buildChainPropagationInstruction(
    "docs/requirements/use-cases/UC-RIZ-099-standalone.md",
    report,
  )
  assert.ok(fromUcDoc)
  assert.deepEqual(
    fromUcDoc.links.map((l) => l.srq.id),
    ["SRQ-RIZ-099"],
  )
  assert.match(fromUcDoc.text, /chain: UC-RIZ-099 → SRQ-RIZ-099/)
})
