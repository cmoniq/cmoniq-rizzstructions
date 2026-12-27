import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import {
  machine,
  pushEntry,
  rattorneyDeck,
  registryOf,
  run,
  writeRegistry,
} from "./governance-machine.js"

/**
 * The lifecycle commands of the machine: the init and the uninstall.
 *
 * The init stays read-only toward the other tools: it names the tools that could be adopted and
 * leaves every one of them as it is. The uninstall gives the skills of the governed tools back
 * to the tools before it takes itself out of the registry.
 */

test("the init lists the tools that could be adopted and writes nothing of the other tools", async () => {
  const box = machine()
  writeRegistry(box.env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    rattorney: { rizzdeck: rattorneyDeck(), governedBy: "self", pushFunction: pushEntry(box, "rattorney") },
    demo: { package: "@cmoniq/cmoniq-demo" },
  })
  const before = registryOf(box.env).tools["rattorney"]

  const answer = await run(["init", "--yes", "--json"], box.env)

  assert.equal(answer.status, 0, answer.stderr)
  const result = JSON.parse(answer.stdout) as { adoptable: string[] }
  assert.deepEqual(result.adoptable, ["rattorney"])
  assert.deepEqual(registryOf(box.env).tools["rattorney"], before, "the tool of the user is as it was")

  const lines = await run(["init", "--yes"], box.env)

  assert.equal(lines.status, 0, lines.stderr)
  assert.ok(lines.stdout.includes("rizzstructions adopt rattorney"), "the command of every tool is printed")
})

test("the init leaves a tool that rizzstructions governs already off its list", async () => {
  const box = machine()
  writeRegistry(box.env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    rattorney: { rizzdeck: rattorneyDeck(), governedBy: "rizzstructions" },
  })

  const answer = await run(["init", "--yes", "--json"], box.env)

  assert.equal(answer.status, 0, answer.stderr)
  const result = JSON.parse(answer.stdout) as { adoptable: string[] }
  assert.deepEqual(result.adoptable, [])
})

test("the uninstall gives the skills of the governed tools back before it removes itself", async () => {
  const box = machine()
  writeRegistry(box.env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    rattorney: { rizzdeck: rattorneyDeck(), governedBy: "rizzstructions" },
  })

  const answer = await run(["uninstall", "--json"], box.env)

  assert.equal(answer.status, 0, answer.stderr)
  const result = JSON.parse(answer.stdout) as { unadopted: string[] }
  assert.deepEqual(result.unadopted, ["rattorney"])
  const registry = registryOf(box.env)
  assert.equal(registry.tools["rizzstructions"], undefined, "rizzstructions is gone")
  assert.equal(registry.tools["rattorney"]?.governedBy, "self")
  assert.ok((registry.tools["rattorney"]?.nativeSkills ?? []).length > 0, "the tool got its skills back")
})

test("the adoption makes the playbook of a git work tree ignore the generated files", async () => {
  const box = machine()
  mkdirSync(join(box.playbook, ".git"), { recursive: true })
  writeRegistry(box.env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    rattorney: { rizzdeck: rattorneyDeck(), governedBy: "self", pushFunction: pushEntry(box, "rattorney") },
  })

  const answer = await run(["adopt", "rattorney", "--json"], box.env)

  assert.equal(answer.status, 0, answer.stderr)
  const gitignore = join(box.playbook, ".gitignore")
  assert.equal(existsSync(gitignore), true, "the playbook ignores the generated files")
  assert.ok(readFileSync(gitignore, "utf8").includes(".generated/"))
})
