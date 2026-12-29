import assert from "node:assert/strict"
import test from "node:test"
import { namesOneOf, type PathFacts } from "../src/core/names-path.js"

/** Whether a tool call or a shell command names a file or a folder of the project (`SRQ-RIZ-089`). */

function assertNames(path: string, facts: PathFacts, expected: boolean): void {
  assert.equal(namesOneOf([path], facts), expected, `${path} in ${JSON.stringify(facts)}`)
}

test("a path is found in every shell form in which a file can be named", () => {
  const file = "src/api/orders.ts"
  for (const command of [
    `cat ${file}`,
    `cat "${file}"`,
    `grep -n total ${file}`,
    `wc -l < ${file}`,
    `echo x >> ${file}`,
    `FILE=${file}; cat $FILE`,
    `xargs cat <<< ${file}`,
    `for f in a.ts ${file} b.ts; do cat "$f"; done`,
    `python3 - <<'END'\nopen('${file}')\nEND`,
    `git diff HEAD -- ${file}:12`,
    "cat src\\api\\orders.ts",
    "cat src\\\\api\\\\orders.ts",
    `cat /work/shop/${file}`,
    `cat ./${file}.`,
  ]) {
    assertNames(file, { command, projectDir: "/work/shop" }, true)
  }
})

test("a path counts as whole names", () => {
  for (const [path, named, expected] of [
    ["docs/", "docs/a.md", true],
    ["docs/", "web/docs/a.md", true],
    ["docs/", "mydocs/a.md", false],
    ["docs/", "docs-old/a.md", false],
    ["docs/", "docs.md", false],
    ["orders.ts", "src/orders.ts", true],
    ["orders.ts", "src/orders.tsx", false],
    ["orders.ts", "src/old-orders.ts", false],
    ["orders.ts", "src/orders.ts.snap", true],
    ["Größe/", "Übergröße/a.md", false],
    ["größe.md", "docs/Größe.md", true],
    ["заметки/", "мои-заметки/a.md", false],
    // A path that begins or ends with a sign is the ending or the beginning of a name.
    [".env", ".env.example", true],
    [".env", "config.environment.ts", false],
    [".sql", "db/001_init.sql", true],
    ["src/render_", "src/render_frame.ts", true],
    ["app/[slug]/page.tsx", "app/[slug]/page.tsx", true],
    ["app/[slug]/page.tsx", "app/s/page.tsx", false],
  ] as const) {
    assertNames(path, { path: named }, expected)
    assertNames(path, { changedPaths: ["other.txt", named] }, expected)
  }
})

test("a folder is found without its last slash, and a single word only where it stands as a folder", () => {
  for (const [path, command, expected] of [
    ["src/api/", "cd src/api && ls", true],
    ["src/api/", "ls src/api-old", false],
    ["docs/", "cd docs/ && ls", true],
    ["docs/", "ls ./docs", true],
    ["docs/", "npm run docs", false],
    ["docs/", "git commit -m 'docs: a new page'", false],
  ] as const) {
    assertNames(path, { command, projectDir: "/work/shop" }, expected)
  }
})

test("the folders above the project are no place in it", () => {
  for (const [path, facts, expected] of [
    ["app/", { path: "/app/README.md", projectDir: "/app" }, false],
    ["app/", { path: "/app/src/app/page.tsx", projectDir: "/app" }, true],
    ["shop/", { command: "cat /work/shop/README.md", projectDir: "/work/shop/" }, false],
    ["shop/", { command: "cd /work/shop", projectDir: "/work/shop" }, false],
    // Only the whole directory is cut off: `/work/shop-old` is another one.
    ["shop-old/", { path: "/work/shop-old/a.md", projectDir: "/work/shop" }, true],
    ["shop/", { path: "C:\\work\\shop\\a.md", projectDir: "C:\\work\\shop" }, false],
    ["shop/", { path: "/work/shop/a.md" }, true],
  ] as const) {
    assertNames(path, facts, expected)
  }
})

test("no fact names no path, and one of several paths is enough", () => {
  assertNames("docs/", {}, false)
  assertNames("docs/", { path: "", command: "" }, false)
  assert.equal(namesOneOf([], { path: "docs/a.md" }), false)
  assert.equal(namesOneOf(["api/", "docs/"], { path: "docs/a.md" }), true)
})
