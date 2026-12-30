import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join, relative } from "node:path"
import test, { after } from "node:test"
import { findRepositories } from "../src/core/find-repositories.js"

/** The repositories that a tool call can write to: where it runs, and where its paths lead. */

const base = realpathSync(mkdtempSync(join(tmpdir(), "rizz-repositories-")))
after(() => rmSync(base, { recursive: true, force: true }))

for (const folder of ["shop/.git", "shop/src/api", "shop/vendor/parser/.git", "shop/vendor/parser/lib", "blog/.git", "blog/posts", "My Projects/site/.git", "tree/src"]) {
  mkdirSync(join(base, folder), { recursive: true })
}
// In a linked worktree and in a submodule `.git` is a file.
writeFileSync(join(base, "tree/.git"), "gitdir: ../shop/.git/worktrees/tree\n")

const shell = (path: string) => join(base, path).replaceAll("\\", "/")

/** The repositories of a call, relative to the folder that holds them all. */
const found = (call: Parameters<typeof findRepositories>[0]) => findRepositories(call).map((root) => relative(base, root).replaceAll("\\", "/"))

for (const [name, dir, call, expected] of [
  ["the repository in which the call runs", "shop/src/api", { command: "npm test" }, ["shop"]],
  ["the repository of its file", "", { path: join(base, "blog/posts/new.md") }, ["blog"]],
  ["a relative file", "shop", { path: "vendor/parser/lib/a.c" }, ["shop", "shop/vendor/parser"]],
  ["a file in a folder that the call creates", "blog", { path: join(base, "shop/new/folder/a.ts") }, ["blog", "shop"]],
  ["a linked worktree", "tree/src", { command: "make" }, ["tree"]],
  ["a folder that holds several projects", "", { command: "cd shop && npm test" }, ["shop"]],
  ["another folder that the command enters", "shop/src", { command: "cd ../../blog && sed -i s/a/b/ posts/a.md" }, ["shop", "blog"]],
  ["a repository inside the repository", "shop", { command: "make -C vendor/parser install" }, ["shop", "shop/vendor/parser"]],
  ["a path behind an option", "shop", { command: `tool --out=${shell("blog/posts")}` }, ["shop", "blog"]],
  ["the target of a redirection", "shop", { command: `echo x >${shell("blog/new/post.md")}` }, ["shop", "blog"]],
  ["a path in a script of the command", "shop", { command: `python3 -c "open('../blog/a.md', 'w').write('x')"` }, ["shop", "blog"]],
  ["a quoted folder with a blank", "shop", { command: `cd "${shell("My Projects/site")}" && make` }, ["shop", "My Projects/site"]],
  ["a folder with an escaped blank", "shop", { command: `cd ${shell("My Projects/site").replaceAll(" ", "\\ ")} && make` }, ["shop", "My Projects/site"]],
  ["a word that is no path", "shop", { command: "echo blog/posts" }, ["shop"]],
  ["no repository at all", "", { command: "ls" }, []],
] as const) {
  test(`found: ${name}`, () => assert.deepEqual(found({ dir: join(base, dir), ...call }), expected))
}

test("found: a path from the home directory", () => {
  const dir = join(base, "shop")
  const blog = relative(homedir(), join(base, "blog")).replaceAll("\\", "/")
  for (const home of ["~", "$HOME"]) assert.deepEqual(found({ dir, command: `cd ${home}/${blog} && make` }), ["shop", "blog"])
})

test("a call without a directory leads only to the paths that name the whole way", () => {
  assert.deepEqual(found({ path: "posts/a.md", command: "cd blog" }), [])
  assert.deepEqual(found({ path: join(base, "blog/posts/a.md") }), ["blog"])
})

test("a directory that is gone leads nowhere", () => {
  assert.deepEqual(found({ dir: join(base, "gone"), command: "cd shop" }), [])
})

test("a command that holds a whole file is searched in no time", () => {
  const script = Array.from({ length: 20_000 }, (_, index) => `word${index}/part`).join(" ")
  // A JPEG in Base64 begins like an absolute path.
  const picture = "/9j/".repeat(60_000)
  const start = performance.now()
  assert.deepEqual(found({ dir: join(base, "shop/src/api"), command: `cat > a <<'E'\n${script}\nE\necho ${picture} | base64 -d > b; cd ${shell("blog")}` }), ["shop", "blog"])
  // It takes about 10 ms; without the look into the folder and the limit of the length it takes seconds.
  assert.ok(performance.now() - start < 500)
})
