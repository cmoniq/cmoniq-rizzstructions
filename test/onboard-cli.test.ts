import test from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { compileTargetInstructions, RizzstructionsEngine } from "../src/index.js"
import { MOMENT_EVENTS } from "../src/service/moments.js"
import { sessionSkillScopes } from "../src/skills/session.js"
import type { TargetRegistry, TargetSpec } from "../src/targets/types.js"
import { validateInstructions } from "../src/targets/validate-instructions.js"
import { runCliInProcess, type CliRunResult } from "./in-process-cli.js"

function run(args: readonly string[], options: { readonly cwd?: string; readonly stdin?: string } = {}): Promise<CliRunResult> {
  return runCliInProcess(args, options)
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

test("onboard inspects a git repository root, stays strictly read-only, and prints runnable playbook commands", async () => {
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
    const textRes = await run(["onboard", repo, "--config", cfg])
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
    assert.ok(textRes.stdout.includes("Run every command once in this workspace before you write it down."))
    assert.ok(textRes.stdout.includes("tool.after"))
    assert.ok(textRes.stdout.includes("tool.before"))
    assert.ok(textRes.stdout.includes('"when"'))
    assert.ok(textRes.stdout.includes("node --test"))

    // JSON output on stdout, diagnostics on stderr
    const jsonRes = await run(["onboard", repo, "--config", cfg, "--json"])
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
    const whenTools = (firstInstruction?.trigger?.when?.tools as string[] | undefined) ?? []
    for (const expectedTool of ["edit", "write", "multiedit", "apply_patch", "edit_file", "write_file", "replace_file_content", "write_to_file"]) {
      assert.ok(
        whenTools.some((entry) => entry.toLowerCase() === expectedTool),
        `onboard template trigger.when.tools must cover cross-IDE tool "${expectedTool}", got: ${JSON.stringify(whenTools)}`,
      )
    }
    assert.equal(
      typeof report.templates.skillDocument.situation,
      "string",
      "onboard skill template with triggers must declare a situation so it waits for its trigger",
    )
    assert.ok(String(report.templates.skillDocument.situation).trim().length > 0)

    // Verify waiting-skill semantics: without a matching path the skill waits; touching src/ brings it in.
    const savedRegistry = {
      targets: { [report.projectId]: report.templates.targetDocument },
      skills: { [report.templates.skillId]: report.templates.skillDocument },
    } as unknown as TargetRegistry
    const beforeTrigger = sessionSkillScopes(savedRegistry, { handbooks: [report.projectId], useTargets: [], domains: [] })
    assert.equal(
      beforeTrigger.some((entry) => entry.id === report.templates.skillId),
      false,
      "onboarded workflow skill should wait until its triggerPath is worked on",
    )
    const afterTrigger = sessionSkillScopes(
      savedRegistry,
      { handbooks: [report.projectId], useTargets: [], domains: [] },
      { work: { changedPaths: ["src/index.ts"] } },
    )
    assert.equal(
      afterTrigger.some((entry) => entry.id === report.templates.skillId),
      true,
      "onboarded workflow skill should arrive once a file under its triggerPath changes",
    )

    // Read-only invariant holds across both human and JSON runs
    assert.deepEqual(snapshotTree(repo), beforeRepo)
    assert.deepEqual(snapshotTree(cfg), beforeCfg)

    // End-to-end contract: executing the emitted templates passes `validate` and `targets test`
    const rulesFile = join(cfg, report.templates.rulesRelPath)
    mkdirSync(join(cfg, "targets", report.projectId), { recursive: true })
    writeFileSync(rulesFile, report.templates.rulesMarkdown, "utf8")

    const skillRes = await run(
      ["skill", "set", report.templates.skillId, "--stdin", "--config", cfg],
      { stdin: JSON.stringify(report.templates.skillDocument) },
    )
    assert.equal(skillRes.status, 0, skillRes.stderr)

    const targetRes = await run(
      ["targets", "set", report.projectId, "--stdin", "--config", cfg],
      { stdin: JSON.stringify(report.templates.targetDocument) },
    )
    assert.equal(targetRes.status, 0, targetRes.stderr)

    const validateRes = await run(["validate", "--config", cfg, "--json"])
    assert.equal(validateRes.status, 0, validateRes.stderr)
    const validated = JSON.parse(validateRes.stdout) as { ok: boolean }
    assert.equal(validated.ok, true)

    const testPath = report.signals.sampleFilePath ?? join(repo, "src", "index.ts")
    const routeRes = await run(["targets", "test", "--path", testPath, "--config", cfg, "--json"])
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

test("onboard supports a nested monorepo project subdirectory without its own .git", async () => {
  const work = makeTempDir("rizz-onboard-nested-")
  try {
    const monorepo = join(work, "mega-mono")
    const nested = join(monorepo, "services", "billing")
    mkdirSync(join(monorepo, ".git"), { recursive: true })
    mkdirSync(join(nested, "src"), { recursive: true })
    writeFileSync(join(nested, "pyproject.toml"), '[project]\nname = "billing-api"\n', "utf8")
    writeFileSync(join(nested, "src", "main.py"), "def run():\n    return 1\n", "utf8")

    const res = await run(["onboard", nested, "--json"])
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

test("onboard works on a plain non-git folder, empty directory boundary, and default cwd", async () => {
  const work = makeTempDir("rizz-onboard-plain-")
  try {
    const emptyPlain = join(work, "plain-sandbox")
    mkdirSync(emptyPlain, { recursive: true })

    // Default cwd with no positional path argument
    const res = await run(["onboard", "--json"], { cwd: emptyPlain })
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

test("onboard refuses missing path, non-directory path, invalid --id, and extra positional args with exit code 2", async () => {
  const work = makeTempDir("rizz-onboard-invalid-")
  try {
    const missing = join(work, "does-not-exist")
    const missingRes = await run(["onboard", missing])
    assert.equal(missingRes.status, 2)
    assert.equal(missingRes.stdout, "")
    assert.ok(missingRes.stderr.includes(missing))
    assert.ok(missingRes.stderr.includes("rizzstructions onboard"))

    const filePath = join(work, "not-a-dir.txt")
    writeFileSync(filePath, "hello\n", "utf8")
    const fileRes = await run(["onboard", filePath, "--json"])
    assert.equal(fileRes.status, 2)
    assert.equal(fileRes.stdout, "")
    assert.ok(fileRes.stderr.includes(filePath))
    assert.ok(fileRes.stderr.includes("rizzstructions onboard"))

    const badIdRes = await run(["onboard", work, "--id", "bad id!"])
    assert.equal(badIdRes.status, 2)
    assert.equal(badIdRes.stdout, "")
    assert.ok(badIdRes.stderr.includes("bad id!"))

    const missingIdValRes = await run(["onboard", work, "--id"])
    assert.equal(missingIdValRes.status, 2)
    assert.equal(missingIdValRes.stdout, "")

    const missingCfgValRes = await run(["onboard", work, "--config", "--json"])
    assert.equal(missingCfgValRes.status, 2)
    assert.equal(missingCfgValRes.stdout, "")

    const extraArgRes = await run(["onboard", work, work])
    assert.equal(extraArgRes.status, 2)
    assert.equal(extraArgRes.stdout, "")

    const helpRes = await run(["onboard", "--help"])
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

    const guideRes = await run(["onboard", repo])
    assert.equal(guideRes.status, 0, guideRes.stderr)
    assert.match(guideRes.stdout, /at most once per message/i, "onboard guide should say how often a tool.after rule speaks")
    assert.match(guideRes.stdout, /whole-monorepo|full repo|single-file/i, "onboard guide should warn against whole-monorepo verification loops")

    const jsonRes = await run(["onboard", repo, "--json"])
    assert.equal(jsonRes.status, 0, jsonRes.stderr)
    const report = JSON.parse(jsonRes.stdout) as {
      projectId: string
      templates: {
        targetDocument: {
          conditionalInstructions: Array<{
            id: string
            priority?: string
            until?: string
          }>
        }
      }
    }
    const ci = report.templates.targetDocument.conditionalInstructions[0]!
    assert.equal(ci.priority, "normal")
    assert.equal(ci.until, "turn-end")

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

interface GuideReport {
  readonly signals: {
    readonly docs: readonly string[]
    readonly contributionGuides: ReadonlyArray<{
      readonly path: string
      readonly bindingRules: readonly string[]
      readonly omittedRules: number
    }>
  }
  readonly templates: { readonly rulesMarkdown: string }
}

async function onboardJson(dir: string, cfg: string): Promise<GuideReport> {
  const result = await run(["onboard", dir, "--config", cfg, "--json"])
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout) as GuideReport
}

const LLM_GUIDE = [
  "# Contributing",
  "",
  "The spec is complicated.",
  "",
  "```sh",
  "npm install # npm v7 or later is required",
  "```",
  "",
  "If you are not a maintainer, your PRs MUST use the PR template,",
  "and they MUST reference a pre-existing issue.",
  "",
  "- Do not rebase a PR while it's being reviewed.",
  "",
  "## Use of LLMs",
  "",
  "If you would like to use an LLM to contribute code,",
  "please request and discuss this in an issue first.",
].join("\n")

test("onboard reads the contribution guide in docs/ and prints its binding rules before everything else, AI rules first", async () => {
  const work = makeTempDir("rizz-onboard-guide-")
  try {
    const repo = join(work, "acme-widget")
    mkdirSync(join(repo, ".git"), { recursive: true })
    mkdirSync(join(repo, "docs"))
    writeFileSync(join(repo, "docs", "CONTRIBUTING.md"), LLM_GUIDE, "utf8")
    const before = snapshotTree(repo)

    const report = await onboardJson(repo, work)
    assert.deepEqual(report.signals.docs, ["docs/CONTRIBUTING.md"])
    assert.deepEqual(report.signals.contributionGuides, [
      {
        path: "docs/CONTRIBUTING.md",
        bindingRules: [
          "If you would like to use an LLM to contribute code, please request and discuss this in an issue first.",
          "If you are not a maintainer, your PRs MUST use the PR template, and they MUST reference a pre-existing issue.",
          "Do not rebase a PR while it's being reviewed.",
        ],
        omittedRules: 0, instructions: [],
      },
    ])
    const handbook = report.templates.rulesMarkdown
    assert.ok(handbook.indexOf("use an LLM") > 0 && handbook.indexOf("use an LLM") < handbook.indexOf("## Structure"))

    const guide = (await run(["onboard", repo, "--config", work])).stdout
    assert.ok(guide.indexOf("use an LLM") > 0 && guide.indexOf("use an LLM") < guide.indexOf("## 1. Detected Project Signals"))
    assert.ok(guide.includes("Read `docs/CONTRIBUTING.md` in full"))
    assert.deepEqual(snapshotTree(repo), before)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

test("onboard finds guides in the root, .github/ and the repository above a nested project, whatever their case and ending", async () => {
  const work = makeTempDir("rizz-onboard-guides-")
  try {
    const repo = join(work, "acme-mono")
    const nested = join(repo, "packages", "core")
    mkdirSync(join(repo, ".git"), { recursive: true })
    mkdirSync(join(repo, ".github"))
    mkdirSync(nested, { recursive: true })
    writeFileSync(join(repo, "contributing.rst"), "Commits must be signed.\r\n", "utf8")
    writeFileSync(join(repo, ".github", "CONTRIBUTING.md"), "Be kind.\n", "utf8")
    writeFileSync(join(nested, "CONTRIBUTING"), "Never edit generated files.\n", "utf8")

    assert.deepEqual((await onboardJson(repo, work)).signals.contributionGuides, [
      { path: "contributing.rst", bindingRules: ["Commits must be signed."], omittedRules: 0, instructions: [] },
      { path: ".github/CONTRIBUTING.md", bindingRules: [], omittedRules: 0, instructions: [] },
    ])
    assert.deepEqual(
      (await onboardJson(nested, work)).signals.contributionGuides.map((guide) => guide.path),
      ["CONTRIBUTING", "../../contributing.rst", "../../.github/CONTRIBUTING.md"],
    )
    assert.ok((await run(["onboard", repo, "--config", work])).stdout.includes("no binding rule recognised"))
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

test("onboard names how many binding rules it left out of a long guide, and stays silent without a guide", async () => {
  const work = makeTempDir("rizz-onboard-long-guide-")
  try {
    const rules = (count: number): string =>
      Array.from({ length: count }, (_, i) => `- You must follow rule ${i + 1}.`).join("\n")
    const counts = async (count: number): Promise<readonly [number, number]> => {
      const repo = join(work, `guide-${count}`)
      mkdirSync(repo)
      writeFileSync(join(repo, "CONTRIBUTING.md"), rules(count), "utf8")
      const guide = (await onboardJson(repo, work)).signals.contributionGuides[0]!
      return [guide.bindingRules.length, guide.omittedRules]
    }
    assert.deepEqual(await counts(12), [12, 0])
    assert.deepEqual(await counts(13), [12, 1])
    assert.ok((await run(["onboard", join(work, "guide-13"), "--config", work])).stdout.includes("1 more"))

    const bare = join(work, "bare")
    mkdirSync(bare)
    assert.deepEqual((await onboardJson(bare, work)).signals.contributionGuides, [])
    assert.ok(!(await run(["onboard", bare, "--config", work])).stdout.includes("Rules of the project"))
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

test("onboard infers monorepo projectId from workspace packages when root package name is generic ('root')", async () => {
  const work = makeTempDir("rizz-onboard-mono-root-")
  try {
    const repo = join(work, "workspace")
    mkdirSync(join(repo, ".git"), { recursive: true })
    mkdirSync(join(repo, "packages", "core"), { recursive: true })
    mkdirSync(join(repo, "packages", "utils"), { recursive: true })
    writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "root", private: true }), "utf8")
    writeFileSync(join(repo, "packages", "core", "package.json"), JSON.stringify({ name: "@acme-docs/core" }), "utf8")
    writeFileSync(join(repo, "packages", "utils", "package.json"), JSON.stringify({ name: "@acme-docs/utils" }), "utf8")

    const res = await run(["onboard", repo, "--config", work, "--json"])
    assert.equal(res.status, 0, res.stderr)
    const report = JSON.parse(res.stdout) as { projectId: string; suggestedMatch: { keywords: string[] } }
    assert.equal(report.projectId, "acme-docs")
    assert.ok(report.suggestedMatch.keywords.includes("acme-docs"))
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

test("onboard filters non-binding conversational negations from CONTRIBUTING.md and includes build-before-test guidance", async () => {
  const work = makeTempDir("rizz-onboard-contrib-noise-")
  try {
    const repo = join(work, "noisy-contrib")
    mkdirSync(repo, { recursive: true })
    // The guidance about builds and tests stands in the guide only where the scan finds source code.
    writeFileSync(join(repo, "main.py"), "", "utf8")
    writeFileSync(
      join(repo, "CONTRIBUTING.md"),
      [
        "# Contributing",
        "",
        "Many ways to contribute do not involve writing code.",
        "Don't take this personally if your issue is closed.",
        "Don't worry too much about styles in general.",
        "Tests run in CI so you don't always need to run local tests.",
        "Do not edit auto-generated files under versioned_docs/.",
        "Every new file must start with the MIT license header.",
      ].join("\n"),
      "utf8",
    )

    const report = await onboardJson(repo, work)
    assert.deepEqual(report.signals.contributionGuides[0]?.bindingRules, [
      "Do not edit auto-generated files under versioned_docs/.",
      "Every new file must start with the MIT license header.",
    ])
    assert.match(report.templates.rulesMarkdown, /compiled build output/i)
    const guideText = (await run(["onboard", repo, "--config", work])).stdout
    assert.match(guideText, /distill only concrete code, test, AI-policy, and PR rules/i)
    assert.match(guideText, /raw source or compiled output/i)
    assert.match(guideText, /read the actual contents/i)
    assert.match(guideText, /Code Idioms/i)
    assert.doesNotMatch(guideText, /\bmangle\.json\b/, "onboard guide must not leak repo-specific example filenames")
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

test("onboard lists imperative instructions, hook and CI commands and release steps, and proposes instructions at their place", async () => {
  const work = makeTempDir("rizz-onboard-procedures-")
  try {
    const repo = join(work, "parcel")
    const cfg = join(work, "playbook")
    for (const dir of [join(repo, "docs"), join(repo, ".husky"), join(repo, ".github/workflows"), join(repo, "migrations"), cfg]) {
      mkdirSync(dir, { recursive: true })
    }
    writeFileSync(
      join(repo, "CONTRIBUTING.md"),
      [
        "# Contributing",
        "Open source lives from people like you.",
        "",
        "1. Run `npm test` and `npm run lint` before every commit.",
        "2. Commit messages follow Conventional Commits.",
        "3. Never push to `main`.",
        "4. Every migration in `migrations/` needs a rollback file next to it.",
        "",
        "Install the dependencies:",
        "",
        "```sh",
        "npm ci",
        "```",
        "",
      ].join("\n"),
    )
    writeFileSync(join(repo, "docs/release.md"), "# Release\n1. Make sure\n   `main` is green.\n2. Run `npm run build && npm publish`.\n3. Tell the team.\n")
    writeFileSync(join(repo, ".husky/pre-commit"), "#!/bin/sh\nset -e\nnpm run lint && npm test\n")
    writeFileSync(
      join(repo, ".github/workflows/ci.yml"),
      "jobs:\n  test:\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm ci\n      - name: checks\n        run: |\n          npm run lint\n          npm test\n      - run: \"npm run build\"\n",
    )
    const before = snapshotTree(work)
    const result = await run(["onboard", repo, "--config", cfg, "--json"])
    assert.equal(result.status, 0, result.stderr)
    const report = JSON.parse(result.stdout)
    const { contributionGuides, procedures } = report.signals
    assert.deepEqual(contributionGuides[0].bindingRules, ["Never push to `main`."])
    assert.deepEqual(contributionGuides[0].instructions, [
      "Run `npm test` and `npm run lint` before every commit.",
      "Commit messages follow Conventional Commits.",
      "Every migration in `migrations/` needs a rollback file next to it.",
      "Install the dependencies: `npm ci`",
    ])
    assert.deepEqual(procedures.commitHooks, [{ path: ".husky/pre-commit", commands: ["npm run lint && npm test"] }])
    assert.deepEqual(procedures.ciWorkflows, [
      { path: ".github/workflows/ci.yml", commands: ["npm ci", "npm run lint", "npm test", "npm run build"] },
    ])
    assert.deepEqual(procedures.releasePages, [
      { path: "docs/release.md", steps: ["Make sure `main` is green.", "Run `npm run build && npm publish`.", "Tell the team."] },
    ])

    const proposals = new Map<string, any>(report.proposedInstructions.map((p: any) => [p.instruction.id, p.instruction]))
    const commit = proposals.get("parcel-at-git-commit")
    assert.match("git commit -m x", new RegExp(commit.trigger.when.commandMatches))
    assert.doesNotMatch("git commit-tree x", new RegExp(commit.trigger.when.commandMatches))
    assert.match(commit.forms.full, /Conventional Commits/)
    assert.match(commit.forms.full, /npm run lint/)
    assert.deepEqual(proposals.get("parcel-at-migrations").trigger.when.pathContains, ["migrations/"])
    assert.match(proposals.get("parcel-at-npm-publish").forms.full, /1\. Make sure `main` is green\.\n2\. [^\n]+\n3\. Tell the team\./)
    assert.equal(proposals.has("parcel-at-npm-ci"), true, "the rule tells more than the command")
    assert.equal(proposals.has("parcel-at-npm-run-build"), false, "a step before the release command is no release command")

    const guide = (await run(["onboard", repo, "--config", cfg])).stdout
    assert.match(guide, /ask the developer first/)
    assert.deepEqual(snapshotTree(work), before)

    const { conditionalInstructions: _generic, skills: _skills, ...target } = report.templates.targetDocument
    writeFileSync(join(cfg, "targets.json"), JSON.stringify({ version: 1, targets: {} }))
    mkdirSync(join(cfg, "targets", "parcel"), { recursive: true })
    writeFileSync(join(cfg, "targets", "parcel", "AGENTS.md"), report.templates.rulesMarkdown)
    const approved = JSON.stringify({ ...target, conditionalInstructions: [...proposals.values()] })
    const written = await run(["targets", "set", "parcel", "--config", cfg, "--stdin"], { stdin: approved })
    assert.equal(written.status, 0, written.stderr)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

/** The words that make sense only in a directory with source code. */
const CODE_WORDS =
  /src\/|lib\/|dist\/|packages\/|\b(?:source|code|codegen|compiled|mangling|lint\w*|build|rebuild|typecheck|monorepo|manifests?|packages?|addons?|architecture|repository|tests?|single-file)\b/i

/** The lines of a guide that speak about source code; the line that says that none was found does not count. */
function codeLines(guide: string): string[] {
  return guide.split("\n").filter((line) => !line.startsWith("- **Source code:** none found") && CODE_WORDS.test(line))
}

test("onboard speaks about source code, tests and builds only where the scan finds source code", async () => {
  const work = makeTempDir("rizz-onboard-fit-")
  try {
    const files: Record<string, readonly string[]> = {
      "nothing-here": [],
      "my-notes": ["2026/monday.md", "ideas.txt"],
      "setup-steps": ["linux/desktop/install.sh"],
      "many-parts": ["parts/one/tool.py", "parts/two/main.go"],
    }
    for (const [name, paths] of Object.entries(files)) {
      mkdirSync(join(work, name))
      for (const path of paths) {
        mkdirSync(join(work, name, path, ".."), { recursive: true })
        writeFileSync(join(work, name, path), "", "utf8")
      }
    }
    // A dependency and a hidden folder hold the code of others: they make no source code.
    for (const path of ["my-notes/node_modules/dep/index.js", "my-notes/.obsidian/plugin.js"]) {
      mkdirSync(join(work, path, ".."), { recursive: true })
      writeFileSync(join(work, path), "", "utf8")
    }

    for (const name of ["nothing-here", "my-notes"]) {
      const guide = await run(["onboard", join(work, name), "--config", join(work, "cfg")])
      assert.equal(guide.status, 0, guide.stderr)
      const lines = codeLines(guide.stdout).filter((line) => !line.includes("targets test") && !line.includes("rizzstructions validate"))
      assert.deepEqual(lines, [], `the guide of ${name} speaks about code`)
      assert.match(guide.stdout, /^- \*\*Source code:\*\* none found \(searched 3 levels down/m)
      assert.ok(guide.stdout.includes("Run every command once in this workspace before you write it down."))
    }

    const languages: Record<string, readonly string[]> = { "setup-steps": ["shell"], "many-parts": ["go", "python"] }
    for (const [name, expected] of Object.entries(languages)) {
      const report = await run(["onboard", join(work, name), "--config", join(work, "cfg"), "--json"])
      assert.deepEqual((JSON.parse(report.stdout) as { signals: { languages: string[] } }).signals.languages.sort(), expected)
      const guide = await run(["onboard", join(work, name), "--config", join(work, "cfg")])
      assert.ok(guide.stdout.includes("## Architecture Gotchas"), `the guide of ${name} misses the lines about code`)
      assert.ok(guide.stdout.includes("**Single-Test Loop**"), `the guide of ${name} misses the lines about tests`)
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

test("the commands of the guide set up a valid handbook in an empty directory", async () => {
  const work = makeTempDir("rizz-onboard-empty-")
  try {
    const empty = join(work, "nothing-yet")
    const cfg = join(work, "cfg")
    mkdirSync(empty)
    mkdirSync(cfg)
    writeFileSync(join(cfg, "targets.json"), "{}\n", "utf8")
    const res = await run(["onboard", empty, "--config", cfg, "--json"])
    assert.equal(res.status, 0, res.stderr)
    const report = JSON.parse(res.stdout) as {
      projectId: string
      templates: { rulesRelPath: string; rulesMarkdown: string; skillId: string; skillDocument: unknown; targetDocument: unknown }
      commands: { targetsTest: string }
    }
    mkdirSync(join(cfg, "targets", report.projectId), { recursive: true })
    writeFileSync(join(cfg, report.templates.rulesRelPath), report.templates.rulesMarkdown, "utf8")
    for (const [args, document] of [
      [["skill", "set", report.templates.skillId], report.templates.skillDocument],
      [["targets", "set", report.projectId], report.templates.targetDocument],
    ] as const) {
      const written = await run([...args, "--stdin", "--config", cfg], { stdin: JSON.stringify(document) })
      assert.equal(written.status, 0, written.stderr)
    }

    const validated = await run(["validate", "--config", cfg, "--project-dir", empty, "--json"])
    assert.equal(validated.status, 0, validated.stdout + validated.stderr)

    // The guide has no file to name here: its command tests the directory itself, and that selects the handbook.
    assert.ok(report.commands.targetsTest.includes(`--path '${empty}'`), report.commands.targetsTest)
    const routed = await run(["targets", "test", "--path", empty, "--config", cfg, "--json"])
    const { develop } = JSON.parse(routed.stdout) as { develop: string[] }
    assert.ok(develop.some((entry) => entry.startsWith(`${report.projectId} `)), JSON.stringify(develop))
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

test("the guide offers only moments that a session raises, and validate refuses the two that none raises", async () => {
  const work = makeTempDir("rizz-onboard-moments-")
  try {
    const raised = new Set(Object.values(MOMENT_EVENTS).flatMap((moment) => moment.canonical))
    const guide = await run(["onboard", work, "--config", join(work, "cfg")])
    const offered = /`on` must be one \(or an array\) of (.+?) \(never/.exec(guide.stdout)?.[1] ?? ""
    const names = [...offered.matchAll(/"([^"]+)"/g)].map((match) => match[1]!)
    assert.ok(names.length > 0, "the guide names no moment")
    assert.deepEqual(names.filter((name) => !raised.has(name)), [])

    const instruction = (on: string): TargetSpec["conditionalInstructions"] => [
      { id: "at-the-end", label: "At the end", on, trigger: { when: {}, followUpAction: "Run the check." }, forms: { full: "Run the check.", brief: "Run the check.", nudge: "Check." } },
    ]
    for (const on of ["turn.ended", "idle"]) {
      assert.match(validateInstructions(instruction(on), "demo") ?? "", new RegExp(`uses unknown event "${on}"\\. Valid events: `))
    }
    assert.equal(validateInstructions(instruction("tool.after"), "demo"), undefined)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})
