import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { isolatedIdeEnv, type ActionReport, type Tool } from "@cmoniq/cmoniq-ide-adapter"
import { installFixtureContributionDeck } from "../contribution-companion-fixture.js"
import {
  createRizzstructionsTool,
  publishServiceState,
  startRizzstructionsService,
  type ContractOpeningSnapshot,
  type RizzstructionsService,
  type TargetRegistry,
} from "../../src/index.js"

const WORKFLOW_BODY = [
  "---",
  "name: preact-workflow",
  "description: Preact repo build and targeted test workflow",
  "---",
  "# Preact Workflow",
  "Run targeted karma tests via `npx karma start --grep=<suite>` before running the full test matrix.",
  "Inspect `src/diff/index.js` and `src/diff/children.js` together when modifying reconciliation.",
  "Keep bundle size under the CI gzip limit; avoid adding helper closures inside hot diff loops.",
  "Always run `npm run test:karma` on the affected test file after each edit and verify zero regressions.",
  "Check both keyed and unkeyed children ordering as well as component unmount hooks and ref cleanup.",
  "When updating hydration or hooks, test both `preact` and `preact/hooks` entrypoints cleanly.",
].join("\n")

export const CROSS_IDE_REGISTRY: TargetRegistry = {
  general: {
    reminders: [
      {
        id: "align",
        title: "BREATH & ALIGN",
        enabled: true,
        forms: {
          full: "Pause before edits: verify you are solving the requested problem directly.",
          brief: "Verify each edit solves the requested problem directly.",
          nudge: "Stay aligned with the request.",
        },
      },
    ],
  },
  skills: {
    "preact-workflow": {
      priority: "normal",
      brief: "Preact brief: run targeted karma tests and protect bundle size.",
      nudge: "Preact nudge: run targeted karma tests.",
    },
    "tdd-skill": {
      priority: "normal",
      brief: "TDD brief: reproduce failing behavior before editing production code.",
      nudge: "TDD nudge: write red test first.",
    },
  },
  targets: {
    preact: {
      description: "Preact library.",
      scopes: {
        develop: {
          rules: "targets/preact/AGENTS.md",
          rulesBrief: "Preact rules brief: keep diff hot paths lean and run karma tests.",
          rulesNudge: "Preact rules nudge: keep diff paths lean.",
          skills: ["preact-workflow"],
          match: { paths: ["src/diff/", "preact-app/"], keywords: ["preact", "vnode"] },
        },
      },
    },
  },
  domains: {
    "testing-craft": {
      description: "Automated testing craft.",
      rules: "domains/testing-craft/AGENTS.md",
      rulesBrief: "Testing craft brief: assert observable behavior with hermetic fixtures.",
      rulesNudge: "Testing craft nudge: test observable behavior.",
      skills: ["tdd-skill"],
      match: { paths: [".test.ts", ".test.js"] },
    },
  },
}

const FILES: Record<string, string> = {
  "targets/preact/AGENTS.md": "# Preact Rules\nKeep diff loops allocation-free and verify with karma.",
  "targets/preact/skills/preact-workflow/SKILL.md": WORKFLOW_BODY,
  "domains/testing-craft/AGENTS.md": "# Testing Craft Rules\nReproduce bugs with a red test first.",
  "domains/testing-craft/skills/tdd-skill/SKILL.md":
    "---\nname: tdd-skill\ndescription: repro first testing\n---\nReproduce the bug in a failing test before fixing.",
}

export interface CrossIdeFixture {
  readonly root: string
  readonly configDir: string
  readonly stateDir: string
  readonly env: NodeJS.ProcessEnv
  readonly service: RizzstructionsService
  readonly cardDigest: string
  readonly mirrorDigest: string
  readonly seenPathsBySession: Map<string, Set<string>>
  revision: number
  cleanup(): Promise<void>
}

export async function startCrossIdeFixture(): Promise<CrossIdeFixture> {
  const root = mkdtempSync(join(tmpdir(), "rizz-cross-ide-"))
  for (const [rel, body] of Object.entries(FILES)) {
    const full = join(root, rel)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, body)
  }
  writeFileSync(join(root, "targets.json"), JSON.stringify(CROSS_IDE_REGISTRY, null, 2))
  const toolsFile = join(root, "cmoniq-tools.json")
  writeFileSync(toolsFile, JSON.stringify({ version: 1, tools: { rattorney: { enabled: true } } }))
  const baseEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...isolatedIdeEnv(root),
    XDG_CONFIG_HOME: join(root, "xdg-config"),
    CMONIQ_TOOLS_FILE: toolsFile,
    RIZZSTRUCTIONS_CONFIG_DIR: root,
    RIZZSTRUCTIONS_STATE_DIR: join(root, "state"),
    RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
  }
  const compiled = installFixtureContributionDeck(baseEnv, {
    tool: "beacon",
    files: {
      "files/card.md": "Active requests in this session:\n{{rows}}",
      "files/mirror.md": "Accountability check — newly modified file(s): {{paths}}. Does an active request need this change?",
    },
    contributions: [
      {
        id: "accountability-card",
        label: "active requests card",
        wireId: "accountability-card",
        on: ["prompt", "compaction.after"],
        priority: "high",
        cadence: "per-turn",
        factKeys: ["rows", "nudgeRows"],
        factJoin: { rows: "\n", nudgeRows: " | " },
        forms: {
          fullFile: "files/card.md",
          brief: "Active requests: {{nudgeRows}}.",
          nudge: "Active requests: {{nudgeRows}}.",
        },
      },
      {
        id: "post-edit-mirror",
        label: "post-edit accountability mirror",
        wireId: "post-edit-mirror",
        on: ["tool.after", "prompt"],
        priority: "high",
        cadence: "step",
        pace: { perRevision: true },
        factKeys: ["paths"],
        factJoin: { paths: ", " },
        forms: {
          fullFile: "files/mirror.md",
          brief: "Post-edit check — newly modified file(s): {{paths}}.",
          nudge: "Post-edit check — newly modified file(s): {{paths}}.",
        },
      },
    ],
  })
  const service = await startRizzstructionsService({
    configDir: root,
    port: 0,
    announce: false,
    env: baseEnv,
  })
  return {
    root,
    configDir: root,
    stateDir: join(root, "state"),
    env: { ...baseEnv, RIZZSTRUCTIONS_SERVICE_URL: service.url },
    service,
    cardDigest: compiled.get("beacon/accountability-card")!.digest,
    mirrorDigest: compiled.get("beacon/post-edit-mirror")!.digest,
    seenPathsBySession: new Map(),
    revision: 0,
    cleanup: async () => {
      await service.close()
      rmSync(root, { recursive: true, force: true })
    },
  }
}

export async function publishWorkingContract(
  fx: CrossIdeFixture,
  program: string,
  session: string,
  paths: readonly string[] = [],
): Promise<void> {
  const value: ContractOpeningSnapshot = {
    phase: "working",
    isChatOnly: false,
    requests: [],
    activeRequests: [
      { meaning: "Fix preact diff ordering", expectedResult: "karma test passes", phase: "working" },
    ],
    paths: [...paths],
    settled: [],
  }
  await publishServiceState(
    { program, session, namespace: "contract", value },
    { env: fx.env, startOnDemand: false },
  )
  const key = `${program}:${session}`
  let seen = fx.seenPathsBySession.get(key)
  if (!seen) {
    seen = new Set()
    fx.seenPathsBySession.set(key, seen)
    fx.revision += 1
    await fetch(`${fx.service.url}/state`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        program,
        session,
        contribute: {
          owner: "beacon",
          id: "accountability-card",
          revision: fx.revision,
          contract: 1,
          content: { ref: "beacon/accountability-card", digest: fx.cardDigest },
          facts: {
            rows: ["- [working] Fix preact diff ordering → expected: karma test passes"],
            nudgeRows: ["Fix preact diff ordering"],
          },
          observedAt: new Date().toISOString(),
        },
      }),
    })
  }
  const newPaths = paths.filter((p) => !seen!.has(p))
  if (newPaths.length > 0) {
    for (const p of newPaths) seen.add(p)
    fx.revision += 1
    await fetch(`${fx.service.url}/state`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        program,
        session,
        contribute: {
          owner: "beacon",
          id: "post-edit-mirror",
          revision: fx.revision,
          contract: 1,
          content: { ref: "beacon/post-edit-mirror", digest: fx.mirrorDigest },
          facts: { paths: newPaths },
          observedAt: new Date().toISOString(),
        },
      }),
    })
  }
}

export function createSpiedRizzTool(
  configDir: string,
  env: NodeJS.ProcessEnv,
): { readonly tool: Tool; readonly uncarried: ActionReport[] } {
  const base = createRizzstructionsTool({ configDir, env, logDir: null })
  const uncarried: ActionReport[] = []
  const tool: Tool = {
    ...base,
    report: (report) => {
      if (report.action.kind !== "withdraw") uncarried.push(report)
      return base.report ? base.report(report) : []
    },
  }
  return { tool, uncarried }
}

export function parseAdditionalContext(stdout: string): string {
  const trimmed = stdout.trim()
  if (!trimmed) return ""
  const parsed = JSON.parse(trimmed) as { hookSpecificOutput?: { additionalContext?: string } }
  return parsed.hookSpecificOutput?.additionalContext ?? ""
}

export function parseAntigravityText(stdout: string): string {
  const trimmed = stdout.trim()
  if (!trimmed) return ""
  const parsed = JSON.parse(trimmed) as { injectSteps?: Array<{ systemMessage: { systemMessage: string } }> }
  return (parsed.injectSteps ?? []).map((step) => step.systemMessage.systemMessage).join("\n")
}
