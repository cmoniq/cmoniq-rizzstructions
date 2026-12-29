import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { readContributionGuides } from "../src/onboard/contribution-guides.js"
import { isCommandTautology, needsPrecedingContext } from "../src/onboard/instruction-sentences.js"
import { runCliInProcess } from "./in-process-cli.js"

function withGuide(markdown: string, check: (dir: string) => void | Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "rizz-contrib-guide-"))
  writeFileSync(join(dir, "CONTRIBUTING.md"), markdown, "utf8")
  return Promise.resolve(check(dir)).finally(() => rmSync(dir, { recursive: true, force: true }))
}

test("SRQ-RIZ-077 / SRQ-RIZ-087: drops self-referential command tautologies while keeping actionable rules", async () => {
  const markdown = [
    "# Contributing",
    "",
    "## Development",
    "",
    "Install dependencies with pnpm i.",
    "Install dependencies with `pnpm install`.",
    "Install all dependencies using `npm install`.",
    "Build all packages with pnpm build.",
    "Build the project with `npm run build`.",
    "Run pnpm test to start the test runner.",
    "Run `pnpm test` to run the tests.",
    "We use ESLint to lint and format the codebase.",
    "Use ESLint to lint and format the codebase.",
    "Run `pnpm lint` to lint and format the codebase.",
    "Lint and format the codebase with `pnpm lint`.",
    "Start the dev server with `pnpm dev`.",
    "First, install dependencies with `pnpm i`.",
    "",
    "Install dependencies:",
    "",
    "```sh",
    "pnpm i",
    "```",
    "",
    "## Real Rules",
    "",
    "Install dependencies with `pnpm i --frozen-lockfile`.",
    "Build all packages with `pnpm build` before running tests.",
    "Run `pnpm build` first so dist/ is up to date.",
    "Run `pnpm test --run` to avoid watch mode.",
    "Run `pnpm test` inside `packages/core`.",
    "Run `pnpm lint --fix` before opening a pull request.",
    "Never run `npm install`; use `pnpm i` instead.",
    "If you use an AI assistant, disclose it in your PR description.",
  ].join("\n")

  await withGuide(markdown, (dir) => {
    const [guide] = readContributionGuides(dir, null)
    assert.ok(guide)
    assert.deepEqual(guide.bindingRules, [
      "If you use an AI assistant, disclose it in your PR description.",
      "Never run `npm install`; use `pnpm i` instead.",
    ])
    assert.deepEqual(guide.instructions, [
      "Install dependencies with `pnpm i --frozen-lockfile`.",
      "Build all packages with `pnpm build` before running tests.",
      "Run `pnpm build` first so dist/ is up to date.",
      "Run `pnpm test --run` to avoid watch mode.",
      "Run `pnpm test` inside `packages/core`.",
      "Run `pnpm lint --fix` before opening a pull request.",
    ])
  })
})

test("SRQ-RIZ-077 / SRQ-RIZ-087: attaches immediately preceding context sentence to anaphoric instructions", async () => {
  const markdown = [
    "# Contributing",
    "",
    "## Commit Messages",
    "",
    "We use Conventional Commits. Please use a prefix.",
    "",
    "## Link Context",
    "",
    "We use [Conventional Commits](https://www.conventionalcommits.org/).",
    "",
    "Please use a prefix.",
    "",
    "## Demonstratives",
    "",
    "All public APIs are documented with JSDoc. Follow this convention.",
    "",
    "The build produces generated grammar files. Do not commit them.",
    "",
    "We run typecheck in CI. Make sure it passes before pushing.",
    "",
    "Formatting is enforced by ESLint. Otherwise, run `pnpm lint --fix`.",
    "",
    "Formatting is enforced by ESLint. Otherwise, the PR will be rejected.",
    "",
    "## Merged Binding Pair",
    "",
    "Commits must follow Conventional Commits. Please use a prefix.",
    "",
    "## Tautology Antecedent",
    "",
    "Run pnpm test to start the test runner. Do not skip this before opening a PR.",
    "",
    "## List Item Pair",
    "",
    "- We use Conventional Commits. Please use a prefix.",
  ].join("\n")

  await withGuide(markdown, (dir) => {
    const [guide] = readContributionGuides(dir, null)
    assert.ok(guide)
    assert.deepEqual(guide.bindingRules, [
      "The build produces generated grammar files. Do not commit them.",
      "Formatting is enforced by ESLint. Otherwise, the PR will be rejected.",
      "Commits must follow Conventional Commits. Please use a prefix.",
      "Run pnpm test to start the test runner. Do not skip this before opening a PR.",
    ])
    assert.deepEqual(guide.instructions, [
      "We use Conventional Commits. Please use a prefix.",
      "We use [Conventional Commits](https://www.conventionalcommits.org/). Please use a prefix.",
      "All public APIs are documented with JSDoc. Follow this convention.",
      "We run typecheck in CI. Make sure it passes before pushing.",
      "Formatting is enforced by ESLint. Otherwise, run `pnpm lint --fix`.",
      "We use Conventional Commits. Please use a prefix.",
    ])
  })
})

test("SRQ-RIZ-077 / SRQ-RIZ-087: never crosses headings or separate list items and keeps self-contained pronouns untouched", async () => {
  const markdown = [
    "# Contributing",
    "",
    "## License",
    "",
    "This repository is MIT licensed.",
    "",
    "## Commits",
    "",
    "Please use a prefix.",
    "",
    "## Separate Items",
    "",
    "1. Never push to `main`.",
    "2. Please use a prefix.",
    "",
    "## Self-Contained",
    "",
    "The project uses TypeScript.",
    "",
    "Do not rebase a PR while it's being reviewed.",
    "",
    "Tests use Vitest.",
    "",
    "Every migration in `migrations/` needs a rollback file next to it.",
    "",
    "We prefer clean installs. Use this command: `npm ci`.",
  ].join("\n")

  await withGuide(markdown, (dir) => {
    const [guide] = readContributionGuides(dir, null)
    assert.ok(guide)
    assert.deepEqual(guide.bindingRules, [
      "Never push to `main`.",
      "Do not rebase a PR while it's being reviewed.",
    ])
    assert.deepEqual(guide.instructions, [
      "Please use a prefix.",
      "Please use a prefix.",
      "Every migration in `migrations/` needs a rollback file next to it.",
      "Use this command: `npm ci`.",
    ])
  })
})

test("SRQ-RIZ-077 / SRQ-RIZ-087: onboard CLI reflects filtered tautologies and context-enriched rules", async () => {
  const work = mkdtempSync(join(tmpdir(), "rizz-onboard-shiki-"))
  try {
    const repo = join(work, "shiki-sample")
    const cfg = join(work, "playbook")
    mkdirSync(join(repo, ".git"), { recursive: true })
    mkdirSync(join(repo, "packages", "core", "src"), { recursive: true })
    mkdirSync(cfg, { recursive: true })
    writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "shiki-sample", scripts: { test: "vitest" } }))
    writeFileSync(join(repo, "packages", "core", "src", "index.ts"), "export const ok = true\n")
    writeFileSync(
      join(repo, "CONTRIBUTING.md"),
      [
        "# Contributing",
        "",
        "Install dependencies with `pnpm i`.",
        "Build all packages with `pnpm build`.",
        "Run `pnpm test` to start the test runner.",
        "We use ESLint to lint and format the codebase.",
        "",
        "We use Conventional Commits. Please use a prefix.",
        "Never commit build artifacts under `dist/`.",
      ].join("\n"),
      "utf8",
    )

    const jsonRes = await runCliInProcess(["onboard", repo, "--config", cfg, "--json"])
    assert.equal(jsonRes.status, 0, jsonRes.stderr)
    const report = JSON.parse(jsonRes.stdout) as {
      signals: { contributionGuides: Array<{ bindingRules: string[]; instructions: string[] }> }
    }
    const [guide] = report.signals.contributionGuides
    assert.ok(guide)
    assert.deepEqual(guide.bindingRules, ["Never commit build artifacts under `dist/`."])
    assert.deepEqual(guide.instructions, ["We use Conventional Commits. Please use a prefix."])

    const mdRes = await runCliInProcess(["onboard", repo, "--config", cfg])
    assert.equal(mdRes.status, 0, mdRes.stderr)
    assert.ok(mdRes.stdout.includes("We use Conventional Commits. Please use a prefix."))
    assert.ok(!mdRes.stdout.includes("Install dependencies with `pnpm i`."))
    assert.ok(!mdRes.stdout.includes("Build all packages with `pnpm build`."))
    assert.ok(!mdRes.stdout.includes("Run `pnpm test` to start the test runner."))
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

test("SRQ-RIZ-077 / SRQ-RIZ-087: edge inputs for tautology and anaphora helpers", () => {
  assert.equal(isCommandTautology(""), false)
  assert.equal(isCommandTautology("   "), false)
  assert.equal(isCommandTautology("**Install dependencies with `pnpm i`.**"), true)
  assert.equal(isCommandTautology("To install dependencies, run `pnpm i`."), true)
  assert.equal(isCommandTautology("Build all packages with `pnpm run build`."), true)
  assert.equal(isCommandTautology("Lint and format the codebase with `pnpm lint`."), true)
  assert.equal(isCommandTautology("We use ESLint to lint and format the codebase."), true)
  assert.equal(isCommandTautology("Install the dependencies: `npm ci`"), false)
  assert.equal(isCommandTautology("Run `pnpm test` to start the test runner in watch mode."), false)
  assert.equal(isCommandTautology("Build with `NODE_ENV=production pnpm build`."), false)

  assert.equal(needsPrecedingContext("Please use a prefix."), true)
  assert.equal(needsPrecedingContext("Follow this format (e.g. `feat:`, `fix:`)."), true)
  assert.equal(needsPrecedingContext("Use this command: `npm ci`."), false)
  assert.equal(needsPrecedingContext("Do not rebase a PR while it's being reviewed."), false)
})
