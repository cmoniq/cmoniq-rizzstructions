import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { compileRizzplay, loadRizzdeck, type Rizzplay } from "@cmoniq/cmoniq-rizzler"
import {
  RizzstructionsEngine,
  matchesPromptCondition,
  matchesSkillTrigger,
  startRizzstructionsService,
  type DeliverySink,
  type PromptFacts,
  type RizzstructionsService,
  type ServiceEventAnswer,
  type TargetRegistry,
} from "../src/index.js"
import { compileRizzplayPrompts } from "../src/rizzplays/prompts.js"
import { rizzplayPath, writeStoredRizzplay } from "../src/rizzplays/store.js"
import { machine, writeRegistry } from "./rizzplays-test-machine.js"

/**
 * Path conditions (`pathContains`) hear project files written by shell commands on the same tool
 * call, stay silent on read-only shell commands and files outside every project, and keep `tools`
 * gating intact (SRQ-RIZ-045, SRQ-RIZ-047).
 */

const REGISTRY: TargetRegistry = {
  general: { description: "Global rules." },
  skills: {
    "write-tests": {
      brief: "Write-tests brief.",
      nudge: "Write-tests nudge.",
      situation: "you change a test",
      triggers: [{ pathContains: [".test.ts"] }],
    },
    "edit-init-only": {
      brief: "Edit-init brief.",
      nudge: "Edit-init nudge.",
      situation: "you edit an init script directly",
      triggers: [{ tools: ["edit", "write"], pathContains: ["01_systems_init"] }],
    },
  },
  targets: {
    "sample-workbench": {
      description: "Sample workbench project.",
      scopes: {
        develop: {
          rules: "targets/sample-workbench/AGENTS.md",
          rulesBrief: "Workbench brief.",
          rulesNudge: "Workbench nudge.",
          match: { repos: ["sample-workbench"] },
          skills: ["write-tests", "edit-init-only"],
          conditionalInstructions: [
            {
              id: "distrolocs-rule",
              label: "distrolocs rule",
              on: ["tool.after"],
              priority: "normal",
              trigger: {
                when: { pathContains: ["02_configs/simon-distrolocs/"] },
                followUpAction: "Verify distrolocs mappings.",
              },
              forms: {
                full: "Distrolocs mapping changed — verify paths.",
                brief: "Verify distrolocs mappings.",
                nudge: "Check distrolocs.",
              },
            },
            {
              id: "init-edit-only",
              label: "init edit only",
              on: ["tool.after"],
              priority: "normal",
              trigger: {
                when: { tools: ["edit", "write"], pathContains: ["01_systems_init"] },
                followUpAction: "Check init script.",
              },
              forms: {
                full: "Init script edited — verify flags.",
                brief: "Verify init flags.",
                nudge: "Check init.",
              },
            },
          ],
        },
      },
    },
  },
}

const DEMO_RIZZPLAY: Rizzplay = {
  schemaVersion: 1,
  tool: "demo",
  version: "1.0.0",
  sourceRizzdeck: "rizzdeck/rizzdeck.json",
  inputHash: "0".repeat(64),
  readOnly: true,
  skills: [
    {
      id: "write-demo-deck",
      title: "Write demo deck",
      description: "Authoring rules for rizzdecks.",
      always: false,
      priority: "normal",
      triggers: [{ pathContains: ["rizzdeck"] }],
      emphasis: [],
      forms: {
        full: "Full guidance for authoring a rizzdeck.",
        brief: "Brief guidance for a rizzdeck.",
        nudge: "Check the rizzdeck.",
      },
    },
    {
      id: "shell-script-edit-only",
      title: "Shell script edit only",
      description: "Scripting rules gated on edit tools.",
      always: false,
      priority: "normal",
      triggers: [{ tools: ["edit", "write"], pathContains: ["01_systems_init"] }],
      emphasis: [],
      forms: {
        full: "Full guidance for editing init scripts.",
        brief: "Brief guidance for init scripts.",
        nudge: "Check init script.",
      },
    },
  ],
  reminders: [],
  conditionalInstructions: [],
}

interface ShellTriggerFixture {
  readonly root: string
  readonly workbenchDir: string
  readonly scratchDir: string
  readonly unknownRepoDir: string
  readonly symlinkDir: string
  readonly service: RizzstructionsService
  cleanup(): Promise<void>
}

async function createFixture(): Promise<ShellTriggerFixture> {
  const { env, dir } = machine()
  const playbook = join(dir, "playbook")
  const workbenchDir = join(dir, "sample-workbench")
  const scratchDir = join(dir, "scratch-outside")
  const unknownRepoDir = join(dir, "unknown-repo")
  const symlinkDir = join(dir, "live-distrolocs")

  mkdirSync(join(workbenchDir, ".git"), { recursive: true })
  writeFileSync(
    join(workbenchDir, ".git", "config"),
    '[remote "origin"]\n\turl = https://git.example.invalid/dev/sample-workbench.git\n',
  )
  mkdirSync(join(workbenchDir, "rizzdeck"), { recursive: true })
  mkdirSync(join(workbenchDir, "02_configs", "simon-distrolocs"), { recursive: true })
  mkdirSync(join(workbenchDir, "01_systems_init"), { recursive: true })
  mkdirSync(join(workbenchDir, "src"), { recursive: true })

  mkdirSync(join(scratchDir, "rizzdeck"), { recursive: true })
  mkdirSync(join(scratchDir, "02_configs", "simon-distrolocs"), { recursive: true })
  mkdirSync(join(scratchDir, "src"), { recursive: true })

  mkdirSync(join(unknownRepoDir, ".git"), { recursive: true })
  writeFileSync(
    join(unknownRepoDir, ".git", "config"),
    '[remote "origin"]\n\turl = https://git.example.invalid/dev/unknown-repo.git\n',
  )
  mkdirSync(join(unknownRepoDir, "rizzdeck"), { recursive: true })

  symlinkSync(join(workbenchDir, "02_configs", "simon-distrolocs"), symlinkDir)

  mkdirSync(join(playbook, "targets", "sample-workbench", "skills", "write-tests"), { recursive: true })
  mkdirSync(join(playbook, "targets", "sample-workbench", "skills", "edit-init-only"), { recursive: true })
  writeFileSync(join(playbook, "targets", "sample-workbench", "AGENTS.md"), "# Sample Workbench rules")
  writeFileSync(
    join(playbook, "targets", "sample-workbench", "skills", "write-tests", "SKILL.md"),
    "---\nname: write-tests\ndescription: write tests\n---\nFull write-tests body.",
  )
  writeFileSync(
    join(playbook, "targets", "sample-workbench", "skills", "edit-init-only", "SKILL.md"),
    "---\nname: edit-init-only\ndescription: edit init\n---\nFull edit-init-only body.",
  )
  writeFileSync(join(playbook, "targets.json"), JSON.stringify(REGISTRY, null, 2))

  writeStoredRizzplay(rizzplayPath(env, "demo", "any"), {
    tool: "demo",
    surface: "any",
    compiledAt: new Date().toISOString(),
    inputHash: DEMO_RIZZPLAY.inputHash,
    rizzplay: DEMO_RIZZPLAY,
  })
  writeRegistry(env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    demo: { rizzdeck: join(dir, "missing-deck"), governedBy: "rizzstructions" },
  })

  const service = await startRizzstructionsService({
    configDir: playbook,
    port: 0,
    announce: false,
    env: { ...env, XDG_STATE_HOME: join(dir, "state"), RIZZSTRUCTIONS_CONFIG_DIR: playbook, SQUIRRELEVANT_ENDPOINT: "" },
  })

  return {
    root: dir,
    workbenchDir,
    scratchDir,
    unknownRepoDir,
    symlinkDir,
    service,
    async cleanup() {
      await service.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

async function postJson<T = unknown>(
  service: RizzstructionsService,
  route: string,
  body: Record<string, unknown>,
): Promise<T> {
  const response = await fetch(`${service.url}${route}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  assert.equal(response.status, 200)
  return (await response.json()) as T
}

const BASE_TIME = Date.now() - 60_000
const ts = (step: number): string => new Date(BASE_TIME + step * 1000).toISOString()

function deliveredIds(answer: ServiceEventAnswer): string[] {
  return answer.deliveries.filter((d) => d.form !== "withdrawal").map((d) => d.id)
}

test("unit: matchesPromptCondition and matchesSkillTrigger read changedPaths, ignore read commands, and enforce tools", () => {
  const shellFacts: PromptFacts = {
    tool: "bash",
    command: "python3 update.py",
    changedPaths: ["/repo/08_devOps_projects/rizzler/rizzdeck/rizzdeck.json"],
    env: [],
  }
  assert.equal(matchesPromptCondition({ pathContains: ["rizzdeck"] }, shellFacts), true)
  assert.equal(matchesPromptCondition({ tools: ["edit", "write"], pathContains: ["rizzdeck"] }, shellFacts), false)

  const readOnlyFacts: PromptFacts = {
    tool: "bash",
    command: "cat /repo/08_devOps_projects/rizzler/rizzdeck/rizzdeck.json",
    env: [],
  }
  assert.equal(matchesPromptCondition({ pathContains: ["rizzdeck"] }, readOnlyFacts), false)

  assert.equal(
    matchesSkillTrigger(
      { pathContains: [".test.ts"] },
      { tool: "bash", command: "python3 gen.py", changedPaths: ["/repo/src/a.test.ts"] },
    ),
    true,
  )
  assert.equal(
    matchesSkillTrigger({ pathContains: [".test.ts"] }, { tool: "bash", command: "cat /repo/src/a.test.ts" }),
    false,
  )
  assert.equal(
    matchesSkillTrigger(
      { tools: ["edit"], pathContains: [".test.ts"] },
      { tool: "bash", command: "python3 gen.py", changedPaths: ["/repo/src/a.test.ts"] },
    ),
    false,
  )
})

test("a project file written by a shell command opens pathContains-only rizzplay, CI, and skill triggers on the same tool call", async () => {
  const fx = await createFixture()
  const session = { program: "claude-code", session: "s-shell-write" }
  const publishWrite = (step: number, paths: readonly string[]) =>
    postJson(fx.service, "/state", {
      ...session,
      namespace: "contract",
      value: {
        phase: "working",
        isChatOnly: false,
        requests: [],
        activeRequests: [],
        settled: [],
        focus: { abilities: ["domain:testing"] },
        paths,
        lastWrite: { at: ts(step), paths },
      },
    })
  const postTool = (command: string) =>
    postJson<ServiceEventAnswer>(fx.service, "/event", {
      ...session,
      moments: ["post-tool"],
      overrides: { tool: "bash", command, output: "ok", cwd: fx.workbenchDir },
    })

  try {
    // 1. Rizzplay skill (pathContains only) opens on the same shell tool call.
    await publishWrite(1, [join(fx.workbenchDir, "rizzdeck", "rizzdeck.json")])
    const deckAnswer = await postTool("python3 build_deck.py")
    assert.ok(
      deliveredIds(deckAnswer).includes("rizzplay:demo:skill:write-demo-deck"),
      `expected write-demo-deck in ${JSON.stringify(deliveredIds(deckAnswer))}`,
    )

    // 2. Playbook conditional instruction (pathContains only) opens on the same shell tool call, including through a symlink into the project.
    await publishWrite(2, [join(fx.symlinkDir, "manifest.toml")])
    const distrolocsAnswer = await postTool("python3 sync.py")
    assert.ok(
      deliveredIds(distrolocsAnswer).includes("sample-workbench:distrolocs-rule"),
      `expected distrolocs-rule in ${JSON.stringify(deliveredIds(distrolocsAnswer))}`,
    )

    // 3. Playbook skill (pathContains only) opens on the same shell tool call.
    await publishWrite(3, [join(fx.workbenchDir, "src", "feature.test.ts")])
    const testSkillAnswer = await postTool("python3 gen_test.py")
    assert.ok(
      deliveredIds(testSkillAnswer).includes("skill:write-tests:full"),
      `expected write-tests skill in ${JSON.stringify(deliveredIds(testSkillAnswer))}`,
    )
  } finally {
    await fx.cleanup()
  }
})

test("a file that a shell command only reads, and a file outside every project, open no path condition", async () => {
  const fx = await createFixture()
  const session = { program: "claude-code", session: "s-no-false-open" }
  const postContract = (lastWrite?: { at: string; paths: readonly string[] }) =>
    postJson(fx.service, "/state", {
      ...session,
      namespace: "contract",
      value: {
        phase: "working",
        isChatOnly: false,
        requests: [],
        activeRequests: [],
        settled: [],
        focus: { abilities: ["domain:testing"] },
        paths: lastWrite?.paths ?? [],
        ...(lastWrite ? { lastWrite } : {}),
      },
    })
  const postTool = (command: string) =>
    postJson<ServiceEventAnswer>(fx.service, "/event", {
      ...session,
      moments: ["post-tool"],
      overrides: { tool: "bash", command, output: "ok", cwd: fx.workbenchDir },
    })

  try {
    // Load the project handbook via an unrelated project write so playbook rules/skills are in scope.
    await postContract({ at: ts(1), paths: [join(fx.workbenchDir, "README.md")] })
    await postTool("echo hello > README.md")

    // 1. Read-only shell commands mentioning matching project paths open no path condition.
    for (const cmd of [
      `cat ${join(fx.workbenchDir, "rizzdeck", "rizzdeck.json")}`,
      `grep -n mapping ${join(fx.workbenchDir, "02_configs", "simon-distrolocs", "manifest.toml")}`,
      `rg test ${join(fx.workbenchDir, "src", "feature.test.ts")}`,
    ]) {
      const ids = deliveredIds(await postTool(cmd))
      assert.equal(ids.includes("rizzplay:demo:skill:write-demo-deck"), false, cmd)
      assert.equal(ids.includes("sample-workbench:distrolocs-rule"), false, cmd)
      assert.equal(ids.includes("skill:write-tests:full"), false, cmd)
    }

    // 2. Shell writes outside every project (temp scratch, unregistered git repo, system path) open no path condition.
    const outsidePaths = [
      join(fx.scratchDir, "rizzdeck", "rizzdeck.json"),
      join(fx.scratchDir, "02_configs", "simon-distrolocs", "manifest.toml"),
      join(fx.scratchDir, "src", "feature.test.ts"),
      join(fx.unknownRepoDir, "rizzdeck", "rizzdeck.json"),
      "/usr/local/share/rizzdeck/rizzdeck.json",
    ]
    await postContract({ at: ts(2), paths: outsidePaths })
    const outsideIds = deliveredIds(await postTool("python3 write_scratch.py"))
    assert.equal(outsideIds.includes("rizzplay:demo:skill:write-demo-deck"), false)
    assert.equal(outsideIds.includes("sample-workbench:distrolocs-rule"), false)
    assert.equal(outsideIds.includes("skill:write-tests:full"), false)
  } finally {
    await fx.cleanup()
  }
})

test("a condition with tools and pathContains still requires one of its tools", async () => {
  const fx = await createFixture()
  const session = { program: "claude-code", session: "s-tools-gated" }
  const initScript = join(fx.workbenchDir, "01_systems_init", "setup.sh")

  try {
    await postJson(fx.service, "/state", {
      ...session,
      namespace: "contract",
      value: {
        phase: "working",
        isChatOnly: false,
        requests: [],
        activeRequests: [],
        settled: [],
        focus: { abilities: ["domain:testing"] },
        paths: [initScript],
        lastWrite: { at: ts(1), paths: [initScript] },
      },
    })

    // Shell command writing the file must NOT open tools-gated conditions.
    const shellIds = deliveredIds(
      await postJson<ServiceEventAnswer>(fx.service, "/event", {
        ...session,
        moments: ["post-tool"],
        overrides: { tool: "bash", command: `echo hi > ${initScript}`, output: "ok", cwd: fx.workbenchDir },
      }),
    )
    assert.equal(shellIds.includes("sample-workbench:init-edit-only"), false)
    assert.equal(shellIds.includes("rizzplay:demo:skill:shell-script-edit-only"), false)
    assert.equal(shellIds.includes("skill:edit-init-only:full"), false)

    // Matching edit tool DOES open all three.
    const editIds = deliveredIds(
      await postJson<ServiceEventAnswer>(fx.service, "/event", {
        ...session,
        moments: ["post-tool"],
        overrides: { tool: "edit", path: initScript, output: "ok", cwd: fx.workbenchDir },
      }),
    )
    assert.equal(editIds.includes("sample-workbench:init-edit-only"), true)
    assert.equal(editIds.includes("rizzplay:demo:skill:shell-script-edit-only"), true)
    assert.equal(editIds.includes("skill:edit-init-only:full"), true)
  } finally {
    await fx.cleanup()
  }
})

const RATTORNEY_DECK_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../../rattorney/rizzdeck")

test(
  "rattorney land and rattorney worktree create deliver worktree-and-land in full, once per context",
  { skip: existsSync(join(RATTORNEY_DECK_DIR, "rizzdeck.json")) ? false : "monorepo sibling rattorney rizzdeck not present" },
  async () => {
    const deck = loadRizzdeck(RATTORNEY_DECK_DIR)
    const rizzplay = compileRizzplay(deck, {
      config: { features: { worktrees: true }, store: { backend: "local", offline_cache: false } },
      tools: {},
      target: { ide: "claude-code", surface: "cli" },
    })
    const prompts = compileRizzplayPrompts(rizzplay, "rattorney")
    const worktreeSkill = prompts.find((p) => p.id === "rizzplay:rattorney:skill:worktree-and-land")
    assert.ok(worktreeSkill !== undefined, "worktree-and-land prompt is missing")

    const sink: DeliverySink = { pushTranscript: () => {} }

    for (const command of ["rattorney land --dry-run", "rattorney worktree create feat/demo"]) {
      const engine = new RizzstructionsEngine()
      engine.register(worktreeSkill)

      // First call brings worktree-and-land in full.
      const first = await engine.evaluate("s1", "tool.before", { tool: "bash", command }, sink)
      assert.equal(first.length, 1, `"${command}" did not deliver worktree-and-land`)
      assert.equal(first[0]!.form, "full")
      assert.match(first[0]!.text, /rattorney land/)

      // Repeat call in the same context stays silent (once per context).
      const repeat = await engine.evaluate("s1", "tool.before", { tool: "bash", command }, sink)
      assert.equal(repeat.length, 0, `"${command}" delivered worktree-and-land twice in one context`)

      // After compaction (new context), it arrives in full once again.
      const afterCompaction = await engine.evaluate("s1", "compaction", {}, sink)
      assert.equal(afterCompaction.length, 1)
      assert.equal(afterCompaction[0]!.form, "full")
    }

    // Unrelated worktree subcommand does not trigger worktree-and-land.
    const engine = new RizzstructionsEngine()
    engine.register(worktreeSkill)
    const unrelated = await engine.evaluate("s2", "tool.before", { tool: "bash", command: "rattorney worktree list" }, sink)
    assert.equal(unrelated.length, 0)
  },
)
