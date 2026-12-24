import test from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileTargetInstructions, RizzstructionsEngine } from "../src/index.js"
import type { TargetRegistry } from "../src/targets/types.js"

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url))

interface RunResult {
  readonly status: number | null
  readonly stdout: string
  readonly stderr: string
}

function run(args: readonly string[], options: { readonly cwd?: string; readonly stdin?: string } = {}): RunResult {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    cwd: options.cwd,
    input: options.stdin ?? "",
  })
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" }
}

function snapshotTree(root: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name)
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        out[`${rel}/`] = "DIR"
        walk(full, rel)
      } else if (entry.isFile()) {
        out[rel] = createHash("sha256").update(readFileSync(full)).digest("hex")
      }
    }
  }
  if (existsSync(root)) walk(root, "")
  return out
}

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix))
}

test("onboard inspects a git repository root, stays strictly read-only, and prints runnable playbook commands", () => {
  const work = makeTempDir("rizz-onboard-repo-")
  try {
    const repo = join(work, "acme-widget")
    const cfg = join(work, "playbook")
    mkdirSync(join(repo, ".git"), { recursive: true })
    mkdirSync(join(repo, "src"), { recursive: true })
    mkdirSync(join(repo, "test"), { recursive: true })
    mkdirSync(cfg, { recursive: true })
    writeFileSync(
      join(repo, "package.json"),
      JSON.stringify({
        name: "@acme/widget",
        description: "Widget calculation library",
        scripts: { build: "tsc -p tsconfig.json", test: "node --test", lint: "eslint src" },
      }),
      "utf8",
    )
    writeFileSync(join(repo, "tsconfig.json"), "{}\n", "utf8")
    writeFileSync(join(repo, "README.md"), "# Acme Widget\n", "utf8")
    writeFileSync(join(repo, "src", "index.ts"), "export const answer = 42\n", "utf8")
    writeFileSync(join(repo, "test", "index.test.ts"), "export {}\n", "utf8")
    writeFileSync(join(cfg, "targets.json"), "{}\n", "utf8")

    const beforeRepo = snapshotTree(repo)
    const beforeCfg = snapshotTree(cfg)

    // Human-readable Markdown guide
    const textRes = run(["onboard", repo, "--config", cfg])
    assert.equal(textRes.status, 0, textRes.stderr)
    assert.ok(textRes.stdout.includes("rizzstructions targets set"))
    assert.ok(textRes.stdout.includes("rizzstructions skill set"))
    assert.ok(textRes.stdout.includes("rizzstructions validate"))
    assert.ok(textRes.stdout.includes("rizzstructions targets test"))
    assert.ok(textRes.stdout.includes("full") && textRes.stdout.includes("brief") && textRes.stdout.includes("nudge"))
    assert.ok(textRes.stdout.includes("followUpAction"))
    assert.ok(textRes.stdout.includes("targets/<id>/AGENTS.md"))
    assert.ok(textRes.stdout.includes("never"))
    assert.ok(textRes.stdout.includes("Architecture Gotchas"))
    assert.ok(textRes.stdout.includes("Single-Test Loop"))
    assert.ok(textRes.stdout.includes("tool.after"))
    assert.ok(textRes.stdout.includes("tool.before"))
    assert.ok(textRes.stdout.includes('"when"'))
    assert.ok(textRes.stdout.includes("node --test"))

    // JSON output on stdout, diagnostics on stderr
    const jsonRes = run(["onboard", repo, "--config", cfg, "--json"])
    assert.equal(jsonRes.status, 0, jsonRes.stderr)
    const report = JSON.parse(jsonRes.stdout) as {
      command: string
      projectId: string
      projectDir: string
      configDir: string
      git: { isGitRepo: boolean; isRepoRoot: boolean; isNestedProject: boolean; repoName: string | null }
      signals: { manifests: string[]; testCommands: string[]; sampleFilePath: string | null }
      suggestedMatch: { paths: string[]; repos: string[]; keywords: string[] }
      templates: {
        rulesRelPath: string
        rulesMarkdown: string
        skillId: string
        skillDocument: Record<string, unknown>
        targetDocument: Record<string, unknown>
      }
      commands: { validate: string; targetsTest: string; skillSet: string; targetSet: string }
    }
    assert.equal(report.command, "onboard")
    assert.equal(report.projectId, "widget")
    assert.equal(report.git.isGitRepo, true)
    assert.equal(report.git.isRepoRoot, true)
    assert.equal(report.git.isNestedProject, false)
    assert.equal(report.git.repoName, "acme-widget")
    assert.ok(report.signals.manifests.includes("package.json"))
    assert.ok(report.signals.manifests.includes("tsconfig.json"))
    assert.ok(report.signals.testCommands.some((cmd) => cmd.includes("npm test")))
    assert.ok(report.signals.sampleFilePath?.endsWith("src/index.ts"))
    assert.ok(report.suggestedMatch.repos.includes("acme-widget"))
    assert.equal(typeof report.templates.targetDocument.rulesBrief, "string")
    assert.equal(typeof report.templates.targetDocument.rulesNudge, "string")
    assert.doesNotMatch(String(report.templates.targetDocument.rulesBrief), /targets\/|AGENTS\.md/)
    assert.doesNotMatch(String(report.templates.targetDocument.rulesNudge), /targets\/|AGENTS\.md/)
    assert.ok(report.templates.rulesMarkdown.includes("## Architecture Gotchas"))
    assert.ok(report.templates.rulesMarkdown.includes("single-file") || report.templates.rulesMarkdown.includes("single-test"))
    const firstInstruction = (report.templates.targetDocument.conditionalInstructions as Array<{
      on?: unknown
      trigger?: { when?: Record<string, unknown>; tools?: unknown; followUpAction?: unknown }
    }>)[0]
    assert.equal(firstInstruction?.on, "tool.after", "onboard template must emit canonical tool.after event")
    assert.equal(typeof firstInstruction?.trigger?.when, "object", "onboard template must nest conditions under trigger.when")
    assert.equal(firstInstruction?.trigger?.tools, undefined, "onboard template must not put tools directly on trigger")

    // Read-only invariant holds across both human and JSON runs
    assert.deepEqual(snapshotTree(repo), beforeRepo)
    assert.deepEqual(snapshotTree(cfg), beforeCfg)

    // End-to-end contract: executing the emitted templates passes `validate` and `targets test`
    const rulesFile = join(cfg, report.templates.rulesRelPath)
    mkdirSync(join(cfg, "targets", report.projectId), { recursive: true })
    writeFileSync(rulesFile, report.templates.rulesMarkdown, "utf8")

    const skillRes = run(
      ["skill", "set", report.templates.skillId, "--stdin", "--config", cfg],
      { stdin: JSON.stringify(report.templates.skillDocument) },
    )
    assert.equal(skillRes.status, 0, skillRes.stderr)

    const targetRes = run(
      ["targets", "set", report.projectId, "--stdin", "--config", cfg],
      { stdin: JSON.stringify(report.templates.targetDocument) },
    )
    assert.equal(targetRes.status, 0, targetRes.stderr)

    const validateRes = run(["validate", "--config", cfg, "--json"])
    assert.equal(validateRes.status, 0, validateRes.stderr)
    const validated = JSON.parse(validateRes.stdout) as { ok: boolean }
    assert.equal(validated.ok, true)

    const testPath = report.signals.sampleFilePath ?? join(repo, "src", "index.ts")
    const routeRes = run(["targets", "test", "--path", testPath, "--config", cfg, "--json"])
    assert.equal(routeRes.status, 0, routeRes.stderr)
    const routed = JSON.parse(routeRes.stdout) as { develop: string[] }
    assert.ok(
      routed.develop.some((entry) => entry.startsWith(`${report.projectId} `)),
      `Expected targets test to select ${report.projectId}, got: ${JSON.stringify(routed.develop)}`,
    )
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

test("onboard supports a nested monorepo project subdirectory without its own .git", () => {
  const work = makeTempDir("rizz-onboard-nested-")
  try {
    const monorepo = join(work, "mega-mono")
    const nested = join(monorepo, "services", "billing")
    mkdirSync(join(monorepo, ".git"), { recursive: true })
    mkdirSync(join(nested, "src"), { recursive: true })
    writeFileSync(join(nested, "pyproject.toml"), '[project]\nname = "billing-api"\n', "utf8")
    writeFileSync(join(nested, "src", "main.py"), "def run():\n    return 1\n", "utf8")

    const res = run(["onboard", nested, "--json"])
    assert.equal(res.status, 0, res.stderr)
    const report = JSON.parse(res.stdout) as {
      projectId: string
      git: { isGitRepo: boolean; isRepoRoot: boolean; isNestedProject: boolean; relativePathFromRepoRoot: string | null }
      suggestedMatch: { paths: string[]; repos: string[] }
      signals: { manifests: string[]; languages: string[] }
    }
    assert.equal(report.projectId, "billing-api")
    assert.equal(report.git.isGitRepo, true)
    assert.equal(report.git.isRepoRoot, false)
    assert.equal(report.git.isNestedProject, true)
    assert.equal(report.git.relativePathFromRepoRoot, "services/billing")
    assert.ok(report.suggestedMatch.paths.includes("services/billing"))
    assert.deepEqual(report.suggestedMatch.repos, [])
    assert.ok(report.signals.manifests.includes("pyproject.toml"))
    assert.ok(report.signals.languages.includes("python"))
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

test("onboard works on a plain non-git folder, empty directory boundary, and default cwd", () => {
  const work = makeTempDir("rizz-onboard-plain-")
  try {
    const emptyPlain = join(work, "plain-sandbox")
    mkdirSync(emptyPlain, { recursive: true })

    // Default cwd with no positional path argument
    const res = run(["onboard", "--json"], { cwd: emptyPlain })
    assert.equal(res.status, 0, res.stderr)
    const report = JSON.parse(res.stdout) as {
      projectId: string
      projectDir: string
      git: { isGitRepo: boolean; isRepoRoot: boolean; isNestedProject: boolean }
      suggestedMatch: { paths: string[] }
    }
    assert.equal(report.projectId, "plain-sandbox")
    assert.equal(report.projectDir, emptyPlain)
    assert.equal(report.git.isGitRepo, false)
    assert.equal(report.git.isRepoRoot, false)
    assert.equal(report.git.isNestedProject, false)
    assert.ok(report.suggestedMatch.paths.includes(emptyPlain))
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

test("onboard refuses missing path, non-directory path, invalid --id, and extra positional args with exit code 2", () => {
  const work = makeTempDir("rizz-onboard-invalid-")
  try {
    const missing = join(work, "does-not-exist")
    const missingRes = run(["onboard", missing])
    assert.equal(missingRes.status, 2)
    assert.equal(missingRes.stdout, "")
    assert.ok(missingRes.stderr.includes(missing))
    assert.ok(missingRes.stderr.includes("rizzstructions onboard"))

    const filePath = join(work, "not-a-dir.txt")
    writeFileSync(filePath, "hello\n", "utf8")
    const fileRes = run(["onboard", filePath, "--json"])
    assert.equal(fileRes.status, 2)
    assert.equal(fileRes.stdout, "")
    assert.ok(fileRes.stderr.includes(filePath))
    assert.ok(fileRes.stderr.includes("rizzstructions onboard"))

    const badIdRes = run(["onboard", work, "--id", "bad id!"])
    assert.equal(badIdRes.status, 2)
    assert.equal(badIdRes.stdout, "")
    assert.ok(badIdRes.stderr.includes("bad id!"))

    const missingIdValRes = run(["onboard", work, "--id"])
    assert.equal(missingIdValRes.status, 2)
    assert.equal(missingIdValRes.stdout, "")

    const missingCfgValRes = run(["onboard", work, "--config", "--json"])
    assert.equal(missingCfgValRes.status, 2)
    assert.equal(missingCfgValRes.stdout, "")

    const extraArgRes = run(["onboard", work, work])
    assert.equal(extraArgRes.status, 2)
    assert.equal(extraArgRes.stdout, "")

    const helpRes = run(["onboard", "--help"])
    assert.equal(helpRes.status, 0)
    assert.ok(helpRes.stdout.includes("rizzstructions onboard"))
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

test("onboard scaffolds paced post-edit conditional instructions and warns against whole-monorepo verification loops", async () => {
  const work = makeTempDir("rizz-onboard-pacing-")
  try {
    const repo = join(work, "big-mono")
    mkdirSync(join(repo, ".git"), { recursive: true })
    mkdirSync(join(repo, "packages", "core", "src"), { recursive: true })
    writeFileSync(
      join(repo, "package.json"),
      JSON.stringify({ name: "big-mono", scripts: { test: "jest" } }),
      "utf8",
    )
    writeFileSync(join(repo, "packages", "core", "src", "index.ts"), "export const v = 1\n", "utf8")

    const guideRes = run(["onboard", repo])
    assert.equal(guideRes.status, 0, guideRes.stderr)
    assert.match(guideRes.stdout, /every-n/i, "onboard guide should explain cadence pacing for tool.after rules")
    assert.match(guideRes.stdout, /whole-monorepo|full repo|single-file/i, "onboard guide should warn against whole-monorepo verification loops")

    const jsonRes = run(["onboard", repo, "--json"])
    assert.equal(jsonRes.status, 0, jsonRes.stderr)
    const report = JSON.parse(jsonRes.stdout) as {
      projectId: string
      templates: {
        targetDocument: {
          conditionalInstructions: Array<{
            id: string
            priority?: string
            until?: string
            cadence?: { kind: string; n?: number }
          }>
        }
      }
    }
    const ci = report.templates.targetDocument.conditionalInstructions[0]!
    assert.equal(ci.priority, "normal")
    assert.equal(ci.until, "turn-end")
    assert.deepEqual(ci.cadence, { kind: "every-n", n: 20 })

    // Verify with real engine: 5 consecutive edits + 10 reads in one turn fire post-edit-verify ONLY once
    const registry = {
      targets: { [report.projectId]: report.templates.targetDocument },
    } as unknown as TargetRegistry
    const engine = new RizzstructionsEngine()
    engine.replaceOwnerRules("project-handbooks", compileTargetInstructions(registry))
    const sid = "sess-onboard-pacing"
    engine.setState(sid, "target", {
      handbooks: [report.projectId],
      derived: true,
      unmatched: false,
      skills: [],
      lastPrompt: "fix bug",
    })
    engine.noteUserPrompt(sid)
    let fires = 0
    const sink = {
      pushTranscript: () => {
        fires += 1
      },
    }
    for (let i = 1; i <= 5; i++) {
      await engine.evaluate(sid, "tool.after", { tool: "Edit", path: `packages/core/src/file${i}.ts` }, sink)
    }
    for (let i = 1; i <= 10; i++) {
      await engine.evaluate(sid, "tool.after", { tool: "Read", path: `packages/core/src/file${i}.ts` }, sink)
    }
    assert.equal(fires, 1, `expected paced onboard post-edit-verify to fire once across 15 tool calls, fired ${fires} times`)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})
