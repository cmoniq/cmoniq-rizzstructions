import { deepStrictEqual, strictEqual } from "node:assert"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { test } from "node:test"

/** The sources of the package. */
const SRC = fileURLToPath(new URL("../src/", import.meta.url))

/** The modules a file imports, relative to the sources. */
function importsOf(file: string): string[] {
  if (!existsSync(file)) return []
  const source = readFileSync(file, "utf8")
  return [...source.matchAll(/from\s+"(\.[^"]+)"/g)].map((match) => match[1])
}

/** Every module the delivery of the conditional instructions reaches. */
function reachableFrom(entry: string): string[] {
  const seen = new Set<string>()
  const queue = [entry]
  while (queue.length > 0) {
    const current = queue.pop() as string
    if (seen.has(current)) continue
    seen.add(current)
    for (const specifier of importsOf(current)) {
      queue.push(resolve(dirname(current), specifier.replace(/\.js$/, ".ts")))
    }
  }
  return [...seen]
}

/** Every source file under a directory, recursively. */
function allSourceFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...allSourceFiles(full))
    else if (entry.isFile()) files.push(full)
  }
  return files
}

test("the delivery of the conditional instructions holds no host-specific code", () => {
  const reached = reachableFrom(join(SRC, "tools", "rizzstructions-tool.ts"))

  const hosts = reached.filter((file) => file.includes("/hosts/"))
  deepStrictEqual(hosts, [], "the tool of the interface reaches a module of a host")

  const programs = reached.filter((file) =>
    /(opencode|claude-code|antigravity)/.test(relative(SRC, file)),
  )
  deepStrictEqual(programs, [], "the tool of the interface reaches a module of a program")
})

test("the package holds no leftover host-specific source modules anywhere under src/", () => {
  strictEqual(existsSync(join(SRC, "hosts")), false, "src/hosts/ must not exist")

  const hostNamed = allSourceFiles(SRC)
    .map((file) => relative(SRC, file))
    .filter((rel) => /(opencode|claude-code|antigravity)/.test(rel))
  deepStrictEqual(hostNamed, [], "no host-specific source modules may remain under src/")
})
