import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import test from "node:test"
import { findPossiblePlaces } from "../src/onboard/find-possible-places.js"
import { GitProject } from "./git-project.js"

/** The files, the folders and the commands at which a rule of a project may belong (`SRQ-RIZ-104`). */

const PROJECT = [
  "pyproject.toml",
  "Makefile",
  "db/schema.sql",
  "docs/index.md",
  "docs/api/spec.md",
  "src/app/page.tsx",
  "release notes/2026.md",
  "数据/说明.md",
  "packages/web/src/main.ts",
]

const NAMED: Readonly<Record<string, readonly [text: string, paths: readonly string[]]>> = {
  "files at every depth": ["Look at `pyproject.toml` and `db/schema.sql`.", ["pyproject.toml", "db/schema.sql"]],
  "folders with and without a last slash": ["Texts lie in `docs/`, pages in `src/app`.", ["docs/", "src/app/"]],
  "a slash or a point in front": ["`/docs/` and `./db`", ["docs/", "db/"]],
  "a gap and other scripts": ["`release notes/2026.md`, `数据/说明.md`", ["release notes/2026.md", "数据/说明.md"]],
  "patterns": ["`src/**/*.ts`, `docs/*/spec.md`, `db/{a,b}.sql`, `packages/<name>/src`", ["src/", "docs/", "db/", "packages/"]],
  "a heading, a list, a table and two signs": ["## Edit `pyproject.toml`\n\n- `docs/`\n\n| a |\n|---|\n| `db/` |\n\n``src/app``", ["pyproject.toml", "docs/", "db/", "src/app/"]],
  "one path in several forms": ["`docs/`, `./docs/`, `docs/.` and `docs/*.md`", ["docs/"]],

  "a path without code marks": ["Look at pyproject.toml and docs/.", []],
  "a name that can also be something else": ["`docs`, `Makefile`", []],
  "a path inside a command": ["`cat docs/index.md`, `cd docs/`, `pytest docs/api --fast`, `./docs/build <name>`, `ls src/*`", []],
  "a code block and a comment": ["```\ndocs/index.md\n`docs/index.md`\n```\n<!-- `docs/index.md` -->", []],
  "a comment inside of a line": ["Read `docs/` <!-- not `db/` --> first.", ["docs/"]],
  "what does not exist": ["`docs/old.md`, `v1.2.3`, `pyproject.toml/x`, `a\0b.md`, `https://example.org/docs/`", []],
  "what lies outside of the project": ["`../`, `../other/`, `/etc/hosts`, `~/.config/`", []],
  "the project itself": ["`.`, `./`, `docs/..`", []],
  "a pattern that names no folder": ["`*.md`, `**/*.ts`, `<name>/docs`", []],
  "a rule file": ["`AGENTS.md`, `./AGENTS.md`, `CLAUDE.md`, `packages/web/AGENTS.md`", []],
}

async function withProject(body: (dir: string, put: (files: Readonly<Record<string, string>>) => void) => void | Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "rizz-places-"))
  const put = (files: Readonly<Record<string, string>>) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true })
      writeFileSync(join(dir, name), text, "utf8")
    }
  }
  try {
    put(Object.fromEntries(PROJECT.map((name) => [name, ""])))
    await body(dir, put)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const RULE_FILES = ["AGENTS.md", "packages/web/AGENTS.md"]
const pathsOf = (dir: string) => findPossiblePlaces(dir, RULE_FILES, null).map(({ path }) => path)

test("a section names a file or a folder when the path stands alone in code marks and exists", async () => {
  await withProject((dir, put) => {
    symlinkSync("AGENTS.md", join(dir, "CLAUDE.md"))
    for (const [name, [text, paths]] of Object.entries(NAMED)) {
      put({ "AGENTS.md": `${text}\n`, "packages/web/AGENTS.md": "" })
      assert.deepEqual(pathsOf(dir), paths, name)
    }
  })
})

test("a path is read from the folder of the rule file, and only then from the project directory", async () => {
  await withProject((dir, put) => {
    put({ "AGENTS.md": "`src/`\n", "packages/web/AGENTS.md": "`src/`, `src/main.ts`, `src/app/`, `docs/index.md`, `../../db/`\n" })
    assert.deepEqual(pathsOf(dir), ["src/", "packages/web/src/", "packages/web/src/main.ts", "src/app/", "docs/index.md", "db/"])
  })
})

test("a place comes with every section that names it, once each", async () => {
  await withProject((dir, put) => {
    put({
      "AGENTS.md": "# Rules\n\n## Texts\n\n`docs/`, again `docs/`.\n\n## Build\n\nRun it.\n\n## Release\n\n`docs/`\n\n## Texts\n\n`docs/`\n",
      "packages/web/AGENTS.md": "Read `docs/` first.\n",
    })
    assert.deepEqual(findPossiblePlaces(dir, RULE_FILES, null), [
      {
        path: "docs/",
        sections: [
          { file: "AGENTS.md", section: "Texts" },
          { file: "AGENTS.md", section: "Release" },
          { file: "packages/web/AGENTS.md", section: undefined },
        ],
      },
    ])
  })
})

const GIT = ["git commit", "git push"]
const GITHUB = ["gh pr create", "gh issue create"]
const GITLAB = ["glab mr create", "glab issue create"]

test("the commands are those of git and of the host on which the repository lies", async () => {
  for (const [name, remotes, files, commands] of [
    ["no remote", [], [], GIT],
    ["GitHub", ["https://github.com/a/b.git"], [], [...GIT, ...GITHUB]],
    ["a GitHub of a company", ["GitHub.example.org:a/b.git"], [], [...GIT, ...GITHUB]],
    ["GitLab", ["gitlab.example.org:a/b.git"], [], [...GIT, ...GITLAB]],
    ["one remote on each host", ["https://github.com/a/b.git", "https://gitlab.com/a/b.git"], [], [...GIT, ...GITHUB, ...GITLAB]],
    ["the folder of GitHub", [], [".github/workflows/ci.yml"], [...GIT, ...GITHUB]],
    ["a file with the name of the folder", [], [".github"], GIT],
    ["the file of GitLab", [], [".gitlab-ci.yml"], [...GIT, ...GITLAB]],
    // The remotes of the test are called github-0, github-1: the name says nothing about the host.
    ["another host", ["https://codeberg.org/a/b.git"], [".forgejo/workflows/ci.yml"], GIT],
  ] as const) {
    await withProject((dir, put) => {
      const project = new GitProject(dir)
      project.git("init", "-q")
      for (const [index, url] of remotes.entries()) project.git("remote", "add", `github-${index}`, url)
      put({ "AGENTS.md": "Be kind.\n", "packages/web/AGENTS.md": "", ...Object.fromEntries(files.map((file) => [file, ""])) })
      const commandsOf = (ruleFiles: readonly string[], repoRoot: string | null) => findPossiblePlaces(dir, ruleFiles, repoRoot).map(({ command }) => command)
      assert.deepEqual(commandsOf(RULE_FILES, dir), commands, name)
      assert.deepEqual(commandsOf(RULE_FILES, null), [], `${name}, without git`)
      assert.deepEqual(commandsOf([], dir), [], `${name}, without a rule file`)
    })
  }
})

test("a command comes with the sections whose text holds it, in a sentence or in a code block", async () => {
  await withProject((dir, put) => {
    new GitProject(dir).git("init", "-q")
    put({
      "AGENTS.md": "# Rules\n\nAsk before a git\npush.\n\n## Release\n\n```sh\ngit push origin main\n```\n\n## Tests\n\nRun `git status`.\n\n## Never `git push`\n\nNever.\n",
      "packages/web/AGENTS.md": "Never run `git push --force`.\n",
    })
    assert.deepEqual(findPossiblePlaces(dir, RULE_FILES, dir), [
      { command: "git commit", sections: [] },
      {
        command: "git push",
        sections: [
          { file: "AGENTS.md", section: "Rules" },
          { file: "AGENTS.md", section: "Release" },
          { file: "AGENTS.md", section: "Never `git push`" },
          { file: "packages/web/AGENTS.md", section: undefined },
        ],
      },
    ])
  })
})
