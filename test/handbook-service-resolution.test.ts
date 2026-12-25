import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Action, Event, ToolEventContext } from "@cmoniq/cmoniq-ide-adapter"
import {
  createProjectHandbooksTool,
  createRizzstructionsTool,
  startRizzstructionsService,
  type IdentificationOutcome,
  type RizzstructionsService,
  type ServiceEventAnswer,
  type TargetRegistry,
} from "../src/index.js"

/**
 * Service-side handbook resolution & hook-per-process regression tests (SRQ-RIZ-003, SRQ-RIZ-049).
 */

const WORKBENCH_REGISTRY: TargetRegistry = {
  general: { description: "Global rules." },
  targets: {
    "sample-workbench": {
      description: "Dotfiles repo sample-workbench.",
      scopes: {
        develop: {
          rules: "targets/sample-workbench/AGENTS.md",
          rulesBrief: "Workbench brief.",
          rulesNudge: "Workbench nudge.",
          match: { repos: ["sample-workbench"], paths: ["01_systems_init", "03_tools/startup"], keywords: ["dotfiles"] },
        },
      },
    },
    harness: {
      description: "Harness config under sample-workbench.",
      scopes: {
        develop: {
          rules: "targets/harness/AGENTS.md",
          rulesBrief: "Harness brief.",
          rulesNudge: "Harness nudge.",
          match: { paths: ["02_configs/opencode/dev-harness", "05_documentation/02_harness"], keywords: ["opencode", "rizzstructions", "rattorney"] },
        },
      },
    },
    board: {
      description: "Server host homelab-host and homelab-host-docker.",
      scopes: {
        develop: {
          rules: "targets/board/AGENTS.md",
          rulesBrief: "Board brief.",
          rulesNudge: "Board nudge.",
          match: {
            repos: ["homelab-host-docker"],
            paths: ["06_agents_working_directory/homelab-host-docker", "homelab-host-docker"],
            hosts: ["192.0.2.10", "homelab-host"],
            keywords: ["forgejo", "wireguard", "restic", "homelab"],
          },
        },
      },
    },
    marvin: {
      description: "Personal assistant stack inside homelab-host-docker.",
      scopes: {
        develop: {
          rules: "targets/marvin/AGENTS.md",
          rulesBrief: "Marvin brief.",
          rulesNudge: "Marvin nudge.",
          match: { paths: ["configs/personal-hermes-stack"], keywords: ["marvin", "hermes"] },
        },
      },
    },
    rizzstructions: {
      description: "Usage-only manual (not a develop target).",
      scopes: { use: { name: "write instructions", match: { keywords: ["conditional instruction"] } } },
    },
  },
}

interface WorkspaceFixture {
  readonly root: string
  readonly playbook: string
  readonly stateHome: string
  readonly toolState: string
  readonly workbenchDir: string
  readonly nestedBoardDir: string
  readonly service: RizzstructionsService
  cleanup(): Promise<void>
}

async function createWorkspaceFixture(registry: TargetRegistry = WORKBENCH_REGISTRY): Promise<WorkspaceFixture> {
  const root = mkdtempSync(join(tmpdir(), "rizz-svc-handbook-"))
  const playbook = join(root, "playbook")
  const stateHome = join(root, "state")
  const toolState = join(root, "tool-state")
  const workbenchDir = join(root, "sample-workbench")
  const nestedBoardDir = join(workbenchDir, "06_agents_working_directory", "homelab-host-docker")

  mkdirSync(join(workbenchDir, ".git"), { recursive: true })
  writeFileSync(join(workbenchDir, ".git", "config"), '[remote "origin"]\n\turl = https://git.example.invalid/dev/sample-workbench.git\n')
  mkdirSync(join(workbenchDir, "02_configs", "opencode", "dev-harness"), { recursive: true })
  mkdirSync(join(nestedBoardDir, ".git"), { recursive: true })
  writeFileSync(join(nestedBoardDir, ".git", "config"), '[remote "origin"]\n\turl = https://git.example.invalid/dev/homelab-host-docker.git\n')
  mkdirSync(join(nestedBoardDir, "configs", "personal-hermes-stack"), { recursive: true })

  for (const [id, text] of [
    ["sample-workbench", "# Sample Workbench rules"],
    ["harness", "# Harness rules"],
    ["board", "# Board rules"],
    ["marvin", "# Marvin rules"],
  ]) {
    mkdirSync(join(playbook, "targets", id), { recursive: true })
    writeFileSync(join(playbook, "targets", id, "AGENTS.md"), text)
  }
  writeFileSync(join(playbook, "targets.json"), JSON.stringify(registry, null, 2))
  writeFileSync(join(playbook, "cmoniq-tools.json"), JSON.stringify({ version: 1, tools: { rattorney: { enabled: true } } }, null, 2))

  const service = await startRizzstructionsService({
    configDir: playbook,
    port: 0,
    announce: false,
    env: { ...process.env, XDG_STATE_HOME: stateHome, CMONIQ_TOOLS_FILE: join(playbook, "cmoniq-tools.json"), RIZZSTRUCTIONS_CONFIG_DIR: playbook, SQUIRRELEVANT_ENDPOINT: "" },
  })

  return {
    root,
    playbook,
    stateHome,
    toolState,
    workbenchDir,
    nestedBoardDir,
    service,
    async cleanup() {
      await service.close()
      rmSync(root, { recursive: true, force: true })
    },
  }
}

async function postJson<T = unknown>(service: RizzstructionsService, route: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${service.url}${route}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  assert.equal(res.status, 200)
  return (await res.json()) as T
}

/** What the session hears: no IDE carries a withdrawal, so the tool speaks the text of it instead. */
function saidText(actions: readonly Action[]): string {
  return actions.flatMap((a) => (a.kind === "say" || a.kind === "withdraw" ? [a.text] : [])).join("\n")
}

function userPromptEvent(sessionId: string, promptId: string, prompt: string, cwd: string): Event {
  return {
    kind: "prompt",
    ide: "antigravity",
    sessionId,
    promptId,
    prompt,
    origin: "user",
    marks: ["hook:UserPromptSubmit"],
    cwd,
    ideDetails: {},
    sources: {},
  }
}

test("service selects nested git repo, explicit SSH/prompt hosts, and active task project ahead of cwd without switching on reads", async () => {
  const fx = await createWorkspaceFixture()
  try {
    // 1. Neutral prompt with cwd in sample-workbench -> falls back to ["sample-workbench"].
    const fallback = await postJson<IdentificationOutcome>(fx.service, "/identify", {
      program: "antigravity", session: "s-precedence", workText: "let us get started", cwd: fx.workbenchDir,
    })
    assert.equal(fallback.ok, true)
    if (fallback.ok) assert.deepEqual(fallback.identification.handbooks, ["sample-workbench"])

    // 2. Pure read inside nested repo homelab-host-docker -> NEVER switches handbook.
    const readRes = await postJson<IdentificationOutcome>(fx.service, "/identify", {
      program: "antigravity", session: "s-precedence", workText: "", tool: "read_file", path: join(fx.nestedBoardDir, "docker-compose.yml"), cwd: fx.workbenchDir,
    })
    assert.equal(readRes.ok, false)
    if (!readRes.ok) assert.equal(readRes.error.kind, "no-signal")

    const afterRead = await postJson<IdentificationOutcome>(fx.service, "/identify", {
      program: "antigravity", session: "s-precedence", workText: "summarize what you saw", cwd: fx.workbenchDir,
    })
    assert.equal(afterRead.ok, true)
    if (afterRead.ok) assert.deepEqual(afterRead.identification.handbooks, ["sample-workbench"])

    // 3. Writing inside nested git repo homelab-host-docker -> selects ["board"] ahead of outer sample-workbench.
    const nestedWrite = await postJson<IdentificationOutcome>(fx.service, "/identify", {
      program: "antigravity", session: "s-precedence", workText: "", tool: "replace_file_content", path: join(fx.nestedBoardDir, "docker-compose.yml"), cwd: fx.workbenchDir,
    })
    assert.equal(nestedWrite.ok, true)
    if (nestedWrite.ok) assert.deepEqual(nestedWrite.identification.handbooks, ["board"])

    // 4. Writing inside marvin under nested board repo -> joins ["board", "marvin"] (keeps sample-workbench out).
    const marvinWrite = await postJson<IdentificationOutcome>(fx.service, "/identify", {
      program: "antigravity", session: "s-precedence", workText: "", tool: "edit_file", path: join(fx.nestedBoardDir, "configs", "personal-hermes-stack", "SOUL.md"), cwd: fx.workbenchDir,
    })
    assert.equal(marvinWrite.ok, true)
    if (marvinWrite.ok) assert.deepEqual(marvinWrite.identification.handbooks, ["board", "marvin"])

    // 5. Non-host shell command never switches; explicit SSH host command switches to ["board"] ahead of cwd.
    const catCmd = await postJson<IdentificationOutcome>(fx.service, "/identify", {
      program: "antigravity", session: "s-host", workText: "", tool: "run_command", command: "cat 02_configs/opencode/dev-harness/plugin.ts", cwd: fx.workbenchDir,
    })
    assert.equal(catCmd.ok, false)

    const sshCmd = await postJson<IdentificationOutcome>(fx.service, "/identify", {
      program: "antigravity", session: "s-host", workText: "", tool: "run_command", command: "ssh homelab-host 'docker ps'", cwd: fx.workbenchDir,
    })
    assert.equal(sshCmd.ok, true)
    if (sshCmd.ok) assert.deepEqual(sshCmd.identification.handbooks, ["board"])

    const promptHost = await postJson<IdentificationOutcome>(fx.service, "/identify", {
      program: "antigravity", session: "s-precedence", workText: "check container health on 192.0.2.10", cwd: fx.workbenchDir,
    })
    assert.equal(promptHost.ok, true)
    if (promptHost.ok) assert.deepEqual(promptHost.identification.handbooks, ["board"])

    // 6. Claimed rattorney task project selects target ahead of cwd; use-only target does not hijack develop.
    await postJson(fx.service, "/state", {
      program: "antigravity", session: "s-task", namespace: "contract",
      value: { phase: "working", isChatOnly: false, taskProject: "board", requests: [], activeRequests: [], paths: [], settled: [] },
    })
    const byTask = await postJson<IdentificationOutcome>(fx.service, "/identify", {
      program: "antigravity", session: "s-task", workText: "implement the requested change", cwd: fx.workbenchDir,
    })
    assert.equal(byTask.ok, true)
    if (byTask.ok) assert.deepEqual(byTask.identification.handbooks, ["board"])

    await postJson(fx.service, "/state", {
      program: "antigravity", session: "s-use-only-task", namespace: "contract",
      value: { phase: "working", isChatOnly: false, taskProject: "rizzstructions", requests: [], activeRequests: [], paths: [], settled: [] },
    })
    const byUseOnlyTask = await postJson<IdentificationOutcome>(fx.service, "/identify", {
      program: "antigravity", session: "s-use-only-task", workText: "implement the requested change", cwd: fx.workbenchDir,
    })
    assert.equal(byUseOnlyTask.ok, true)
    if (byUseOnlyTask.ok) assert.deepEqual(byUseOnlyTask.identification.handbooks, ["sample-workbench"])
  } finally {
    await fx.cleanup()
  }
})

test("hook-per-process regression: fresh tool instances switch from harness to board on nested repo edit and withdraw harness", async () => {
  const fx = await createWorkspaceFixture()
  const sessionId = "hook-per-process-regression"
  const hookEnv: NodeJS.ProcessEnv = {
    ...process.env,
    XDG_STATE_HOME: fx.stateHome,
    CMONIQ_TOOLS_FILE: join(fx.playbook, "cmoniq-tools.json"),
    RIZZSTRUCTIONS_CONFIG_DIR: fx.playbook,
    RIZZSTRUCTIONS_STATE_DIR: fx.toolState,
    RIZZSTRUCTIONS_SERVICE_URL: fx.service.url,
    RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
  }

  // Simulate hook-per-process IDE (Antigravity): brand-new tool instances on every hook invocation.
  const runFreshHook = async (event: Event, toolContext?: ToolEventContext) => {
    const handbookTool = createProjectHandbooksTool({ configDir: fx.playbook, env: hookEnv, cwd: fx.workbenchDir })
    const rizzTool = createRizzstructionsTool({ configDir: fx.playbook, env: hookEnv, logDir: null })
    const handbookActions = await handbookTool.handle(event, toolContext)
    const rizzActions = await rizzTool.handle(event, toolContext)
    return { handbookActions, rizzActions }
  }

  const readPersistedHandbooks = (): readonly string[] => {
    const file = join(fx.stateHome, "opencode", "harness", `${sessionId}.json`)
    const data = JSON.parse(readFileSync(file, "utf8")) as { target?: { handbooks?: readonly string[] } }
    return data.target?.handbooks ?? []
  }

  try {
    // Turn 1: prompt editing dev-harness under cwd sample-workbench -> loads ["sample-workbench", "harness"].
    const turn1 = await runFreshHook(userPromptEvent(sessionId, "p1", "update 02_configs/opencode/dev-harness/cmoniq-ide-adapter.js", fx.workbenchDir))
    assert.deepEqual(readPersistedHandbooks(), ["sample-workbench", "harness"])
    const turn1Text = saidText(turn1.rizzActions)
    assert.match(turn1Text, /# Sample Workbench rules/)
    assert.match(turn1Text, /# Harness rules/)
    assert.doesNotMatch(turn1Text, /# Board rules/)

    // Turn 2: neutral prompt, then Antigravity PreToolUse (canSay: false) editing nested homelab-host-docker repo.
    await runFreshHook(userPromptEvent(sessionId, "p2", "now fix the compose port mapping", fx.workbenchDir))
    assert.deepEqual(readPersistedHandbooks(), ["sample-workbench", "harness"])

    await runFreshHook(
      {
        kind: "tool.before",
        ide: "antigravity",
        sessionId,
        promptId: "p2",
        tool: "replace_file_content",
        path: join(fx.nestedBoardDir, "docker-compose.yml"),
        cwd: fx.workbenchDir,
        input: { TargetFile: join(fx.nestedBoardDir, "docker-compose.yml") },
      },
      { canSay: false, supportsContextMarks: false },
    )
    assert.deepEqual(readPersistedHandbooks(), ["board"])

    // Turn 3: brand-new hook process on next neutral prompt -> delivers board rules and withdraws harness + sample-workbench.
    const turn3 = await runFreshHook(userPromptEvent(sessionId, "p3", "now verify the container logs", fx.workbenchDir))
    assert.deepEqual(readPersistedHandbooks(), ["board"])
    const turn3Text = saidText(turn3.rizzActions)
    assert.match(turn3Text, /# Board rules/)
    assert.match(turn3Text, /"rule:target:harness".*does not belong to this session any more/)
    assert.match(turn3Text, /"rule:target:sample-workbench".*does not belong to this session any more/)
    assert.doesNotMatch(turn3Text, /# Harness rules/)

    // Turn 4: pure read of dev-harness file in fresh hook process never switches back from board.
    await runFreshHook(
      {
        kind: "tool.before",
        ide: "antigravity",
        sessionId,
        promptId: "p3",
        tool: "view_file",
        path: join(fx.workbenchDir, "02_configs", "opencode", "dev-harness", "plugin.ts"),
        cwd: fx.workbenchDir,
      },
      { canSay: false, supportsContextMarks: false },
    )
    await runFreshHook(userPromptEvent(sessionId, "p4", "keep going", fx.workbenchDir))
    assert.deepEqual(readPersistedHandbooks(), ["board"])
  } finally {
    await fx.cleanup()
  }
})

/** The contract of a session with a focus, as rattorney publishes it. */
function focusedContract(change?: { readonly at: string; readonly paths: readonly string[] }, paths: readonly string[] = change?.paths ?? []) {
  return {
    phase: "working", isChatOnly: false, requests: [], activeRequests: [], settled: [],
    focus: { abilities: ["domain:testing"] },
    paths,
    ...(change ? { lastWrite: change } : {}),
  }
}

/** The changes the contracts of the tests name happened in the minute before the tests ran. */
const FIRST_CHANGE = Date.now() - 60_000

/** The moment of the n-th change of a test: a later change has a later time. */
const at = (n: number): string => new Date(FIRST_CHANGE + n * 1000).toISOString()

/** The words of a message that name marvin twice, which is enough to select marvin without a focus. */
const WORDS_OF_MARVIN = "the report says that marvin runs on hermes"

/** One session of a service, seen through the two questions a hook asks. */
function sessionOf(fx: WorkspaceFixture, session: string) {
  const program = "claude-code"
  const post = <T,>(route: string, body: Record<string, unknown>) => postJson<T>(fx.service, route, { program, session, ...body })
  // Every hook names the folder and the repository of the session, whatever file the work is about.
  const overrides = { cwd: fx.workbenchDir, repo: "https://git.example.invalid/dev/sample-workbench.git" }
  return {
    contract: (value: unknown) => post("/state", { namespace: "contract", value }),
    wears: (...handbooks: string[]) =>
      post("/state", {
        namespace: "target",
        value: { handbooks, derived: true, unmatched: false, skills: [], lastPrompt: "", useTargets: [], activeDomains: [] },
      }),
    /** The project handbooks the service names for a prompt or a tool call; nothing when it names no change. */
    async names(question: Record<string, unknown>): Promise<readonly string[] | undefined> {
      const answer = await post<IdentificationOutcome>("/identify", { workText: "", ...overrides, ...question })
      return answer.ok ? answer.identification.handbooks : undefined
    },
    /** The rules of project handbooks that come in and go out at a moment. */
    async at(moment: string, facts: Record<string, unknown>) {
      const answer = await post<ServiceEventAnswer>("/event", { moments: [moment], overrides: { ...overrides, ...facts } })
      const projects = (ids: readonly string[]) => ids.filter((id) => id.startsWith("rule:target:")).map((id) => id.slice("rule:target:".length)).sort()
      const rules = answer.deliveries.filter((delivery) => delivery.form !== "withdrawal")
      return { in: projects(rules.map((d) => d.id)), out: projects(answer.withdrawals.map((w) => w.id)) }
    },
  }
}

const SHELL_CALL = { tool: "bash", command: "python3 build.py", output: "ok" }

async function withWorkspace(run: (fx: WorkspaceFixture) => Promise<void>, registry?: TargetRegistry): Promise<void> {
  const fx = await createWorkspaceFixture(registry)
  try {
    await run(fx)
  } finally {
    await fx.cleanup()
  }
}

test("words, a host, the repository and a claimed task select no project while a session has a focus", () =>
  withWorkspace(async (fx) => {
    const free = sessionOf(fx, "s-free")
    assert.deepEqual(await free.names({ workText: WORDS_OF_MARVIN }), ["sample-workbench", "marvin"], "without a focus the words decide")

    const focused = sessionOf(fx, "s-focused")
    await focused.contract({ ...focusedContract(), taskProject: "board" })
    assert.deepEqual(await focused.names({ workText: WORDS_OF_MARVIN }), [])
    assert.deepEqual(await focused.names({ workText: "go on" }), [], "neither the repository nor the claimed task")
    assert.deepEqual(await focused.names({ tool: "bash", command: "ssh homelab-host 'docker ps'" }), [])
    assert.deepEqual(await focused.at("prompt", { prompt: WORDS_OF_MARVIN }), { in: [], out: [] })
    assert.deepEqual(await focused.names({ tool: "edit", path: join(fx.nestedBoardDir, "docker-compose.yml") }), ["board"])
    assert.deepEqual(await focused.names({ workText: WORDS_OF_MARVIN }), ["board"], "the changed file still decides")
  }))

for (const [name, contractOf] of [
  ["with a focus", focusedContract],
  ["without a focus", (change: { at: string; paths: string[] }) => ({ ...focusedContract(change), focus: undefined })],
] as const) {
  test(`a shell command that changed files selects their project, ${name}`, () =>
    withWorkspace(async (fx) => {
      const session = sessionOf(fx, "s-shell")
      const harnessFile = join(fx.workbenchDir, "02_configs", "opencode", "dev-harness", "plugin.ts")
      const marvinFile = join(fx.nestedBoardDir, "configs", "personal-hermes-stack", "SOUL.md")

      await session.contract(contractOf({ at: at(1), paths: [harnessFile] }))
      assert.deepEqual((await session.at("post-tool", SHELL_CALL)).in, ["harness", "sample-workbench"])

      // The later file of a command decides, as if the files were edited one after the other.
      await session.contract(contractOf({ at: at(2), paths: [harnessFile, marvinFile] }))
      assert.deepEqual(await session.at("post-tool", SHELL_CALL), { in: ["board", "marvin"], out: ["harness", "sample-workbench"] })

      // The work comes back to a file it changed before.
      await session.contract(contractOf({ at: at(3), paths: [harnessFile] }))
      assert.deepEqual(await session.at("post-tool", SHELL_CALL), { in: ["harness", "sample-workbench"], out: ["board", "marvin"] })
    }))
}

test("a changed file outside every project and a call that changes nothing keep the project", () =>
  withWorkspace(async (fx) => {
    const session = sessionOf(fx, "s-scratch")
    await session.contract(focusedContract({ at: at(1), paths: [join(fx.nestedBoardDir, "docker-compose.yml")] }))
    assert.deepEqual((await session.at("post-tool", SHELL_CALL)).in, ["board"])
    // The notes and the copies of an agent lie in no repository, whatever their folders are called.
    const scratch = join(fx.root, "scratch-of-sample-workbench")
    mkdirSync(scratch)
    const outside = [join(scratch, "notes.txt"), join(scratch, "02_configs", "opencode", "dev-harness", "plugin.ts"), "/usr/notes.txt"]
    await session.contract(focusedContract({ at: at(2), paths: outside }))
    assert.deepEqual(await session.at("post-tool", SHELL_CALL), { in: [], out: [] })
    for (const path of outside) assert.deepEqual(await session.names({ tool: "write", path }), ["board"], path)
    // The next publication names no change of its own: the last one stays known.
    await session.contract(focusedContract(undefined, ["06_agents_working_directory/homelab-host-docker/docker-compose.yml"]))
    assert.deepEqual(await session.at("post-tool", { tool: "bash", command: "ls", output: "ok" }), { in: [], out: [] })
    assert.deepEqual(await session.names({ workText: "go on" }), ["board"])
  }))

/** The workbench with projects whose description mentions the repository and a host by name. */
const REGISTRY_WITH_MENTIONS: TargetRegistry = {
  ...WORKBENCH_REGISTRY,
  targets: {
    ...WORKBENCH_REGISTRY.targets,
    harness: { ...WORKBENCH_REGISTRY.targets?.harness, description: "Harness config under `sample-workbench`." },
    marvin: { ...WORKBENCH_REGISTRY.targets?.marvin, description: "Assistant on `homelab-host`, set up from `sample-workbench`." },
  },
}

test("a changed file selects by its path and its repository, not by a name that the description of a project mentions", () =>
  withWorkspace(async (fx) => {
    const session = sessionOf(fx, "s-mentions")
    await session.contract(focusedContract())
    const editOf = (...path: string[]) => session.names({ tool: "edit", path: join(...path) })
    assert.deepEqual(await editOf(fx.workbenchDir, "08_projects", "tool", "index.ts"), ["sample-workbench"])
    assert.deepEqual(await editOf(fx.workbenchDir, "02_configs", "opencode", "dev-harness", "plugin.ts"), ["sample-workbench", "harness"])
    assert.deepEqual(await editOf(fx.nestedBoardDir, "docker-compose.yml"), ["board"])
    const shell = sessionOf(fx, "s-mentions-shell")
    await shell.contract(focusedContract({ at: at(1), paths: [join(fx.workbenchDir, "README.md")] }))
    assert.deepEqual((await shell.at("post-tool", SHELL_CALL)).in, ["sample-workbench"])
  }, REGISTRY_WITH_MENTIONS))

test("a changed folder is its own place, and a link leads to the files behind it", () =>
  withWorkspace(async (fx) => {
    const session = sessionOf(fx, "s-places")
    await session.contract(focusedContract())
    const link = join(fx.root, "live-config")
    symlinkSync(join(fx.workbenchDir, "02_configs", "opencode", "dev-harness"), link)
    assert.deepEqual(await session.names({ tool: "edit", path: join(link, "plugin.ts") }), ["sample-workbench", "harness"])
    // A copy into the root of a repository names the root itself, and this one is no project.
    const unknownRepository = join(fx.root, "unknown-repository")
    mkdirSync(join(unknownRepository, ".git"), { recursive: true })
    assert.deepEqual(await session.names({ tool: "write", path: unknownRepository }), ["sample-workbench", "harness"])
    assert.deepEqual(await session.names({ tool: "write", path: fx.nestedBoardDir }), ["board"])
    // The folder a command wrote to may be gone when the call has finished.
    assert.deepEqual(await session.names({ tool: "write", path: join(fx.root, "gone", "notes.txt") }), ["board"])
    assert.deepEqual(await session.names({ tool: "write", path: join(fx.workbenchDir, "gone", "notes.txt") }), ["sample-workbench"])
  }))

test("the newer one of an edit and a shell command decides", () =>
  withWorkspace(async (fx) => {
    const session = sessionOf(fx, "s-order")
    await session.contract(focusedContract({ at: at(1), paths: [join(fx.workbenchDir, "02_configs", "opencode", "dev-harness", "plugin.ts")] }))
    assert.deepEqual((await session.at("post-tool", SHELL_CALL)).in, ["harness", "sample-workbench"])
    // The edit is newer than the change the contract still names.
    await session.at("post-tool", { tool: "edit", path: join(fx.nestedBoardDir, "docker-compose.yml"), output: "ok" })
    assert.deepEqual(await session.names({ tool: "bash", command: "ls" }), ["board"])
  }))

test("the first focus takes out the project that no changed file selected, and the first changed file brings it back", () =>
  withWorkspace(async (fx) => {
    const session = sessionOf(fx, "s-first-focus")
    assert.deepEqual((await session.at("prompt", { prompt: "let us get started" })).in, ["sample-workbench"])
    const scratch = join(fx.root, "scratch")
    mkdirSync(scratch)
    await session.contract(focusedContract({ at: at(0), paths: [join(scratch, "notes.txt")] }))
    assert.deepEqual(await session.at("post-tool", { tool: "bash", command: "ls", output: "ok" }), { in: [], out: ["sample-workbench"] })
    await session.contract(focusedContract({ at: at(1), paths: [join(fx.workbenchDir, "README.md")] }))
    assert.deepEqual(await session.at("post-tool", SHELL_CALL), { in: ["sample-workbench"], out: [] })
  }))

test("the project stays when the focus changes, until a file of another project changes", () =>
  withWorkspace(async (fx) => {
    const session = sessionOf(fx, "s-next-focus")
    const focusOn = (ability: string, change?: { at: string; paths: string[] }) =>
      session.contract({ ...focusedContract(change), focus: { abilities: [ability] } })
    const boardChange = { at: at(1), paths: [join(fx.nestedBoardDir, "docker-compose.yml")] }
    await focusOn("domain:testing", boardChange)
    assert.deepEqual((await session.at("post-tool", SHELL_CALL)).in, ["board"])

    // The next focus starts without a change of its own, whether the contract still names the last one or none.
    for (const lastChange of [boardChange, undefined]) {
      await focusOn("domain:writing", lastChange)
      assert.deepEqual(await session.at("prompt", { prompt: WORDS_OF_MARVIN }), { in: [], out: [] })
      assert.deepEqual(await session.names({ tool: "bash", command: "ls" }), ["board"])
    }

    await focusOn("domain:writing", { at: at(2), paths: [join(fx.nestedBoardDir, "docs", "outside.md"), join(fx.workbenchDir, "README.md")] })
    assert.deepEqual(await session.at("post-tool", SHELL_CALL), { in: ["sample-workbench"], out: ["board"] })
  }))

test("a program that has not heard of the last change cannot bring the earlier project back", () =>
  withWorkspace(async (fx) => {
    for (const contractOf of [focusedContract, (change: { at: string; paths: string[] }) => ({ ...focusedContract(change), focus: undefined })]) {
      const session = sessionOf(fx, `s-compaction-${contractOf === focusedContract ? "focus" : "free"}`)
      await session.contract(contractOf({ at: at(1), paths: [join(fx.nestedBoardDir, "docker-compose.yml")] }))
      assert.deepEqual((await session.at("post-tool", SHELL_CALL)).in, ["board"])
      // After a compaction a program publishes the project it wore when it last asked.
      await session.wears("sample-workbench")
      assert.deepEqual(await session.at("compaction", {}), { in: ["board"], out: [] })
    }
  }))

test("a session with a focus asks no model for its project", () =>
  withWorkspace(async (fx) => {
    const missingFor = async (session: string, contract: unknown) => {
      const place = { program: "claude-code", session }
      await postJson(fx.service, "/state", { ...place, namespace: "contract", value: contract })
      const answer = await postJson<ServiceEventAnswer>(fx.service, "/event", { ...place, moments: ["prompt"], overrides: { prompt: "write a poem" } })
      return answer.missing.map((entry) => entry.reason)
    }
    assert.deepEqual(await missingFor("s-no-model-free", { ...focusedContract(), focus: undefined }), ["model-unavailable"])
    assert.deepEqual(await missingFor("s-no-model-focus", { ...focusedContract(), paths: undefined }), [])
  }))

test("a service that starts again keeps the project of a session that changed files before", () =>
  withWorkspace(async (fx) => {
    const session = sessionOf(fx, "s-restart")
    await session.wears("board")
    await session.contract(focusedContract(undefined, ["docker-compose.yml"]))
    assert.deepEqual((await session.at("post-tool", { tool: "bash", command: "ls", output: "ok" })).out, [])
    assert.equal(await session.names({ workText: WORDS_OF_MARVIN }), undefined, "the service names no change, so the session keeps what it wears")
  }))

for (const [name, isLongLived] of [["one process per hook", false], ["one process per session", true]] as const) {
test(`the hooks of a session follow its focus, ${name}: the first one drops the guessed project, a shell command brings in the changed one`, () =>
  withWorkspace(async (fx) => {
    const sessionId = "hooks-under-a-focus"
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      XDG_STATE_HOME: fx.stateHome,
      CMONIQ_TOOLS_FILE: join(fx.playbook, "cmoniq-tools.json"),
      RIZZSTRUCTIONS_CONFIG_DIR: fx.playbook,
      RIZZSTRUCTIONS_STATE_DIR: fx.toolState,
      RIZZSTRUCTIONS_SERVICE_URL: fx.service.url,
      RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
    }
    const startProcess = () => [
      createProjectHandbooksTool({ configDir: fx.playbook, env, cwd: fx.workbenchDir }),
      createRizzstructionsTool({ configDir: fx.playbook, env, logDir: null }),
    ]
    const session = isLongLived ? startProcess() : undefined
    const hook = async (event: Event): Promise<string> => {
      const said: Action[] = []
      for (const tool of session ?? startProcess()) said.push(...(await tool.handle(event)))
      return saidText(said)
    }
    const worn = () =>
      (JSON.parse(readFileSync(join(fx.stateHome, "opencode", "harness", `${sessionId}.json`), "utf8")) as { target: { handbooks: string[] } }).target.handbooks
    const shell = (kind: "tool.before" | "tool.after") =>
      ({ kind, ide: "antigravity", sessionId, promptId: "p1", tool: "run_command", command: "python3 build.py", cwd: fx.workbenchDir, input: {}, ...(kind === "tool.after" ? { result: "ok" } : {}) }) as Event
    const contract = (value: unknown) => postJson(fx.service, "/state", { program: "antigravity", session: sessionId, namespace: "contract", value })

    await hook(userPromptEvent(sessionId, "p1", "let us get started", fx.workbenchDir))
    assert.deepEqual(worn(), ["sample-workbench"])

    await contract(focusedContract())
    await hook(shell("tool.before"))
    assert.deepEqual(worn(), [])
    const withoutProject = await hook(userPromptEvent(sessionId, "p1b", "go on", fx.workbenchDir))
    assert.match(withoutProject, /No project handbook is loaded\./)
    assert.doesNotMatch(withoutProject, /The work moved to|Ask the user/)

    await contract(focusedContract({ at: at(1), paths: [join(fx.nestedBoardDir, "docker-compose.yml")] }))
    assert.match(await hook(shell("tool.after")), /# Board rules/)
    await hook(shell("tool.before"))
    assert.deepEqual(worn(), ["board"])

    const nextTurn = await hook(userPromptEvent(sessionId, "p2", `${WORDS_OF_MARVIN}, and dotfiles`, fx.workbenchDir))
    assert.deepEqual(worn(), ["board"])
    assert.doesNotMatch(nextTurn, /# Marvin|# Sample Workbench/)
  }))
}
