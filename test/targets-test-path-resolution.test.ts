import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { runCliInProcess } from "./in-process-cli.js"

interface TargetsTestOutput {
  readonly command: string
  readonly develop: readonly string[]
  readonly scores: ReadonlyArray<{ readonly id: string; readonly score: number }>
}

function makeWorkspace() {
  const work = mkdtempSync(join(tmpdir(), "rizz-targets-path-"))
  const repo = join(work, "shiki-repo")
  const sibling = join(work, "other-repo")
  const cfg = join(work, "playbook")
  mkdirSync(join(repo, "packages", "core", "src"), { recursive: true })
  mkdirSync(join(sibling, "src"), { recursive: true })
  mkdirSync(cfg, { recursive: true })
  writeFileSync(join(repo, "packages", "core", "src", "index.ts"), "export const x = 1\n", "utf8")
  writeFileSync(join(sibling, "src", "main.ts"), "export const y = 2\n", "utf8")
  writeFileSync(
    join(cfg, "targets.json"),
    JSON.stringify(
      {
        targets: {
          shiki: {
            description: "Shiki syntax highlighter.",
            match: { paths: [repo] },
          },
          other: {
            description: "Sibling repo.",
            match: { paths: [sibling] },
          },
          billing: {
            description: "Nested billing service.",
            match: { paths: ["services/billing"] },
          },
          dotrel: {
            description: "Relative dot-prefixed fragment.",
            match: { paths: ["./packages/dot-pkg"] },
          },
        },
      },
      null,
      2,
    ),
    "utf8",
  )
  return { work, repo, sibling, cfg, cleanup: () => rmSync(work, { recursive: true, force: true }) }
}

async function runTargetsTest(args: readonly string[], cwd?: string): Promise<TargetsTestOutput> {
  const res = await runCliInProcess(["targets", "test", ...args, "--json"], cwd ? { cwd } : {})
  assert.equal(res.status, 0, res.stderr)
  return JSON.parse(res.stdout) as TargetsTestOutput
}

test("SRQ-RIZ-077: targets test resolves relative --path against cwd to match absolute target match.paths", async () => {
  const { work, repo, cfg, cleanup } = makeWorkspace()
  try {
    const rel = await runTargetsTest(["--path", "packages/core/src/index.ts", "--config", cfg], repo)
    const abs = await runTargetsTest(["--path", join(repo, "packages/core/src/index.ts"), "--config", cfg], work)
    assert.ok(rel.develop.some((entry) => entry.startsWith("shiki ")), `relative path missed shiki: ${JSON.stringify(rel)}`)
    assert.deepEqual(rel.develop, abs.develop)

    // Dot-prefixed relative path, current directory ".", and uncreated file path all resolve against cwd.
    const dotPrefixed = await runTargetsTest(["--path", "./packages/core/src/index.ts", "--config", cfg], repo)
    assert.ok(dotPrefixed.develop.some((entry) => entry.startsWith("shiki ")), JSON.stringify(dotPrefixed))

    const dotDir = await runTargetsTest(["--path", ".", "--config", cfg], repo)
    assert.ok(dotDir.develop.some((entry) => entry.startsWith("shiki ")), JSON.stringify(dotDir))

    const futureFile = await runTargetsTest(["--path", "packages/core/src/brand-new.ts", "--config", cfg], repo)
    assert.ok(futureFile.develop.some((entry) => entry.startsWith("shiki ")), JSON.stringify(futureFile))

    // Parent traversal resolves to the sibling repo rather than falsely matching cwd's target.
    const parentRel = await runTargetsTest(["--path", "../other-repo/src/main.ts", "--config", cfg], repo)
    assert.ok(parentRel.develop.some((entry) => entry.startsWith("other ")), JSON.stringify(parentRel))
    assert.equal(parentRel.develop.some((entry) => entry.startsWith("shiki ")), false, JSON.stringify(parentRel))
  } finally {
    cleanup()
  }
})

test("SRQ-RIZ-077: targets test preserves partial-fragment matching and supports --project-dir with loud validation", async () => {
  const { work, repo, cfg, cleanup } = makeWorkspace()
  try {
    // Partial fragment matches from an unrelated cwd.
    const fragment = await runTargetsTest(["--path", "services/billing/src/app.py", "--config", cfg], work)
    assert.ok(fragment.develop.some((entry) => entry.startsWith("billing ")), JSON.stringify(fragment))

    // Relative fragment with leading "./" preserves raw matching.
    const dotFrag = await runTargetsTest(["--path", "./packages/dot-pkg/index.ts", "--config", cfg], work)
    assert.ok(dotFrag.develop.some((entry) => entry.startsWith("dotrel ")), JSON.stringify(dotFrag))

    // Explicit --project-dir resolves relative paths from another cwd.
    const viaProjectDir = await runTargetsTest(
      ["--project-dir", repo, "--path", "packages/core/src/index.ts", "--config", cfg],
      work,
    )
    assert.ok(viaProjectDir.develop.some((entry) => entry.startsWith("shiki ")), JSON.stringify(viaProjectDir))

    // Invalid --project-dir refuses loudly with exit code 2.
    const missingVal = await runCliInProcess(["targets", "test", "--project-dir", "--config", cfg])
    assert.equal(missingVal.status, 2)
    assert.match(missingVal.stderr, /--project-dir/)

    const missingDir = await runCliInProcess(["targets", "test", "--project-dir", join(work, "nope"), "--config", cfg])
    assert.equal(missingDir.status, 2)
    assert.match(missingDir.stderr, /nope/)

    const fileAsDir = await runCliInProcess([
      "targets",
      "test",
      "--project-dir",
      join(repo, "packages/core/src/index.ts"),
      "--config",
      cfg,
    ])
    assert.equal(fileAsDir.status, 2)
    assert.match(fileAsDir.stderr, /not an existing directory/i)
  } finally {
    cleanup()
  }
})
