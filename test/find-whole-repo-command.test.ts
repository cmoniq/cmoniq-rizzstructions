import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SCOPED_COMMAND_HINT, findWholeRepoCommand } from "../src/manage/find-whole-repo-command.js"
import { runCliInProcess } from "./in-process-cli.js"

/** Per tool: the command for everything, a command for a part, and a name that only begins like the first. */
const COMMANDS = [
  { whole: "pytest", part: "pytest tests/test_core.py", other: "pytest.ini" },
  { whole: "cargo test", part: "cargo test parse_header", other: "cargo test-utils" },
  { whole: "npm run lint", part: "npm run lint -- src/a.ts", other: "npm run lint:changed" },
  { whole: "yarn test", part: "yarn test <test file>", other: "yarn test:unit" },
  { whole: "make test", part: "TEST_ONLY=core make test", other: "make test-only" },
  { whole: "go test ./...", part: "go test ./... -run TestAuth", other: "go test ./internal/auth" },
  { whole: "./mvnw verify", part: "./mvnw verify -Dit.test=AuthIT", other: "./mvnw versions:set" },
  { whole: "./gradlew test", part: "./gradlew test --tests AuthTest", other: "./gradlew testClasses" },
]

const GIVES: ReadonlyArray<(command: string) => string> = [
  (command) => command,
  (command) => `Run \`${command}\` after every edit.`,
  (command) => `Run \`${command}\` immediately.`,
  (command) => `Run \`${command}\`: all of it has to pass.`,
  (command) => `Run the \`${command}\` command in the root directory.`,
  (command) => `Run ruff and ${command} before finishing.`,
  (command) => `Verify every change with ${command}.`,
  (command) => `After an edit: ${command}, then commit.`,
  (command) => `\`${command}\` must pass before you go on.`,
  (command) => `Prefer a focused ${command} command, else run \`${command}\`.`,
]

const GIVES_NONE: ReadonlyArray<(command: string) => string> = [
  (command) => `Verify with a focused single-file or single-package ${command} command.`,
  (command) => `Run a focused \`${command}\` command for the changed code.`,
  (command) => `Run the ${command} command that covers the changed code.`,
  (command) => `Report the observed ${command} output.`,
  (command) => `\`${command}\` needs a running server.`,
  (command) => `Never run \`${command}\` after an edit.`,
  (command) => `Do not run \`make lint\` or \`${command}\`; run the one test file.`,
]

test("a command for the whole repository is found wherever a text gives it", () => {
  for (const { whole } of COMMANDS) {
    for (const sentence of GIVES) assert.equal(findWholeRepoCommand(sentence(whole)), whole, sentence(whole))
  }
})

test("a text that describes or forbids a command, or names a part, gives none", () => {
  for (const { whole, part, other } of COMMANDS) {
    const texts = [...GIVES_NONE.map((sentence) => sentence(whole)), `Run \`${part}\` after edits.`, `Run \`${other}\` now.`]
    for (const text of texts) assert.equal(findWholeRepoCommand(text), undefined, text)
  }
  assert.equal(findWholeRepoCommand("Run the cargo test that covers the changed crate."), undefined)
  assert.equal(findWholeRepoCommand("Mark async tests with `pytest.mark.asyncio`."), undefined)
})

test("the check judges sentences from real handbooks as a reader does", () => {
  const given = {
    "babel: run npm test (make test) before finishing.": "npm test",
    "Run focused verification (npm test (npm run lint && npm run test-unit)) and confirm it passes.": "npm test",
    "Run focused npm run build (yarn build:packages && yarn build:website) after editing root files.": "npm run build",
    "Verify each change with one focused command (oxlint, biome format) before running the full npm test suite.": "npm test",
  }
  for (const [text, command] of Object.entries(given)) assert.equal(findWholeRepoCommand(text), command, text)
  const scoped = [
    "Never edit CHANGELOG.md or suppressions.json, and verify with a focused single-file or single-test pytest command.",
    "Verify with the narrowest test command (`npm run test:karma -- --grep=<file>` or `npm run test:mocha -- <file>`).",
    "Verify every change with one focused command: yarn test <one test file>, ./node_modules/.bin/eslint <file>.",
  ]
  for (const text of scoped) assert.equal(findWholeRepoCommand(text), undefined, text)
})

test("validate accepts a text that describes a command, and names commands to write instead of a refused one", async () => {
  const work = mkdtempSync(join(tmpdir(), "rizz-scoped-hint-"))
  try {
    const project = join(work, "demo")
    const config = join(work, "playbook")
    mkdirSync(project)
    mkdirSync(join(config, "targets", "demo"), { recursive: true })
    writeFileSync(join(config, "targets", "demo", "AGENTS.md"), "# demo\n")
    const validate = async (rulesBrief: string) => {
      const demo = { description: "demo", rules: "targets/demo/AGENTS.md", rulesBrief, rulesNudge: "Verify.", match: { paths: [project] } }
      writeFileSync(join(config, "targets.json"), JSON.stringify({ targets: { demo } }))
      return runCliInProcess(["validate", "--config", config, "--project-dir", project, "--json"])
    }

    const refused = await validate("Run `pytest` after every edit.")
    assert.equal(refused.status, 1)
    const { wayOut } = JSON.parse(refused.stdout) as { wayOut: string }
    assert.equal(wayOut, SCOPED_COMMAND_HINT)
    assert.ok(refused.stderr.includes(`The way out: ${wayOut}`), refused.stderr)

    const examples = [...wayOut.matchAll(/`([^`]+)`/g)].map(([, example]) => example!)
    assert.equal(examples.length, 3)
    const texts = ["Verify with a focused single-test pytest command.", ...examples.map((example) => `Run \`${example}\` after every edit.`)]
    for (const text of texts) {
      const accepted = await validate(text)
      assert.equal(accepted.status, 0, `${text}: ${accepted.stderr}`)
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})
