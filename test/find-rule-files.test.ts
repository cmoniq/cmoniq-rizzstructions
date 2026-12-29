import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import test from "node:test"
import { findRuleFiles } from "../src/onboard/find-rule-files.js"

/** The files in which a project states its rules (`SRQ-RIZ-097`), found in a repository and outside of one. */

const RULES = "# Rules\n\nNever edit the lock file.\n"

/** A directory with these files, removed after the test. */
function withFiles(files: Readonly<Record<string, string>>, body: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "rizz-rule-files-"))
  try {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true })
      writeFileSync(join(dir, name), text, "utf8")
    }
    body(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function git(dir: string, ...args: string[]): void {
  const answer = spawnSync("git", ["-C", dir, "-c", "protocol.file.allow=always", ...args], { encoding: "utf8" })
  assert.equal(answer.status, 0, answer.stderr)
}

/** Files of every kind that counts, and beside each of them one that only resembles it. */
const TREE: Readonly<Record<string, string>> = {
  "AGENTS.md": RULES,
  "GEMINI.md": RULES,
  ".cursorrules": RULES,
  ".github/copilot-instructions.md": RULES,
  ".cursor/rules/api.mdc": RULES,
  ".cursor/rules/web/forms.md": RULES,
  "docs/CONTRIBUTING.md": RULES,
  "packages/a/b/c/d/e/CLAUDE.md": RULES,
  "docs/agents.md": RULES,
  "docs/AGENTS.md.bak": RULES,
  "docs/contributing.md": RULES,
  "docs/copilot-instructions.md": RULES,
  ".cursor/settings.json": "{}",
  "README.md": RULES,
  // The rules of others.
  "node_modules/dep/AGENTS.md": RULES,
  "web/node_modules/dep/CONTRIBUTING.md": RULES,
  "vendor/lib/CONTRIBUTING.md": RULES,
  "third_party/lib/CLAUDE.md": RULES,
}
const FOUND = [
  ".cursorrules",
  "AGENTS.md",
  "GEMINI.md",
  ".github/copilot-instructions.md",
  "docs/CONTRIBUTING.md",
  ".cursor/rules/api.mdc",
  ".cursor/rules/web/forms.md",
  "packages/a/b/c/d/e/CLAUDE.md",
]

test("every kind of rule file is found at every depth, with exact names and without dependencies", () => {
  withFiles(TREE, (dir) => {
    assert.deepEqual(findRuleFiles(dir), { files: FOUND })
    git(dir, "init", "-q")
    assert.deepEqual(findRuleFiles(dir), { files: FOUND }, "files that git does not track yet")
    git(dir, "add", "-A", "-f")
    assert.deepEqual(findRuleFiles(dir), { files: FOUND }, "tracked files")
  })
})

test("git decides what is ignored, and a file that is gone does not count", () => {
  withFiles({ "AGENTS.md": RULES, "local/AGENTS.md": RULES, "old/AGENTS.md": RULES, ".gitignore": "local/\n" }, (dir) => {
    git(dir, "init", "-q")
    git(dir, "add", "-A")
    rmSync(join(dir, "old/AGENTS.md"))
    assert.deepEqual(findRuleFiles(dir).files, ["AGENTS.md"])
    // A folder of its own that the repository around it ignores is still read when it is asked for.
    assert.deepEqual(findRuleFiles(join(dir, "local")).files, ["AGENTS.md"])
  })
})

test("a repository inside of the directory counts, tracked as a submodule or not", () => {
  withFiles({ "AGENTS.md": RULES, "tools/one/AGENTS.md": RULES, "tools/two/docs/AGENTS.md": RULES }, (dir) => {
    const inner = (name: string) => {
      const place = join(dir, name)
      git(place, "init", "-q")
      git(place, "add", "-A")
      git(place, "-c", "user.name=T", "-c", "user.email=test@localhost", "-c", "commit.gpgsign=false", "commit", "-q", "--no-verify", "-m", "x")
      return place
    }
    const expected = ["AGENTS.md", "tools/one/AGENTS.md", "tools/two/docs/AGENTS.md"]
    inner("tools/one")
    inner("tools/two")
    assert.deepEqual(findRuleFiles(dir).files, expected, "a folder that holds repositories")
    git(dir, "init", "-q")
    assert.deepEqual(findRuleFiles(dir).files, expected, "repositories that the outer one does not track")
    git(dir, "add", "tools/one")
    assert.deepEqual(findRuleFiles(dir).files, expected, "one of them as a submodule")
  })
})

test("one text counts once, and a file that only imports others does not count", () => {
  withFiles(
    {
      "AGENTS.md": RULES,
      "api/AGENTS.md": RULES,
      "api/CLAUDE.md": "@AGENTS.md\n",
      "web/AGENTS.md": RULES,
      "web/CLAUDE.md": ["# Claude", "", "<!-- one source", "for all agents -->", "@../AGENTS.md", "@AGENTS.md", ""].join("\n"),
      "app/CLAUDE.md": "@AGENTS.md\n\nNever start the emulator.\n",
      "bot/CLAUDE.md": "@docs/missing.md\n",
      "job/AGENTS.md": "\n",
    },
    (dir) => {
      symlinkSync("AGENTS.md", join(dir, "CLAUDE.md"))
      symlinkSync("gone.md", join(dir, "GEMINI.md"))
      const expected = ["AGENTS.md", "api/AGENTS.md", "app/CLAUDE.md", "bot/CLAUDE.md", "web/AGENTS.md"]
      assert.deepEqual(findRuleFiles(dir).files, expected)
      git(dir, "init", "-q")
      git(dir, "add", "-A")
      assert.deepEqual(findRuleFiles(dir).files, expected)
    },
  )
})

test("a search that runs out of time says so and keeps what it found", () => {
  withFiles({ "AGENTS.md": RULES, "a/AGENTS.md": RULES }, (dir) => {
    assert.deepEqual(findRuleFiles(dir, 0), { files: [], stoppedAfterMs: 0 })
    assert.deepEqual(findRuleFiles(dir), { files: ["AGENTS.md", "a/AGENTS.md"] })
  })
})

test("a directory without rule files has none", () => {
  withFiles({ "notes/monday.md": "# Monday\n" }, (dir) => assert.deepEqual(findRuleFiles(dir), { files: [] }))
})
