import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { findProjectRoot } from "../src/core/find-project-root.js"

/** The root of the project in which a tool call happens; a path of a rule is read from there (`SRQ-RIZ-089`). */

test("the repository of the session counts, and the one of the path when the session runs outside of a repository", () => {
  const home = mkdtempSync(join(tmpdir(), "rizz-project-root-"))
  try {
    const shop = join(home, "work/shop")
    const tree = join(home, "work/shop-tree")
    mkdirSync(join(shop, ".git"), { recursive: true })
    mkdirSync(join(shop, "src/api"), { recursive: true })
    mkdirSync(join(tree, "src"), { recursive: true })
    writeFileSync(join(tree, ".git"), "gitdir: ../shop/.git/worktrees/tree\n", "utf8")
    for (const [cwd, path, expected] of [
      [shop, undefined, shop],
      [join(shop, "src/api"), undefined, shop],
      [tree, undefined, tree],
      [shop, join(tree, "src/a.ts"), shop],
      [join(home, "work"), join(shop, "src/api/new/file.ts"), shop],
      [undefined, join(shop, "src/a.ts"), shop],
      [join(home, "work"), "shop/src/a.ts", undefined],
      [join(home, "work"), undefined, undefined],
      ["shop", undefined, undefined],
      [undefined, undefined, undefined],
    ] as const) {
      assert.equal(findProjectRoot(cwd, path), expected, `${cwd} ${path}`)
    }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
