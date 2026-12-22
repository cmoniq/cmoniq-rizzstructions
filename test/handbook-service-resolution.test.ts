import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Action, Event, ToolEventContext } from "@cmoniq/cmoniq-ide-adapter"
import {
  createProjectHandbooksTool,
  createRizzstructionsTool,
  startRizzstructionsService,
  type IdentificationOutcome,
  type RizzstructionsService,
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

function saidText(actions: readonly Action[]): string {
  return actions.filter((a): a is Extract<Action, { kind: "say" }> => a.kind === "say").map((a) => a.text).join("\n")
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
