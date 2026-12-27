import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import {
  machine,
  nativeSkill,
  pushEntry,
  rattorneyDeck,
  registryOf,
  rizzplayFiles,
  run,
  writeRegistry,
} from "./governance-machine.js"

/**
 * The governance of the skills of a tool: `adopt <tool>` and `unadopt <tool>`.
 *
 * The user moves a tool between the two hands with the two commands: rizzstructions delivers
 * the skills of a tool from its rizzplay, or the tool writes them itself again. Nothing else
 * changes the governor of a tool.
 */

test("the adoption of a tool deletes the recorded native skills and keeps the skills of the user", async () => {
  const box = machine()
  const native = nativeSkill(box.home, "tool-skill")
  const user = nativeSkill(box.home, "user-skill")
  writeRegistry(box.env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    rattorney: {
      rizzdeck: rattorneyDeck(),
      governedBy: "self",
      nativeSkills: [native],
      pushFunction: pushEntry(box, "rattorney"),
    },
  })

  const answer = await run(["adopt", "rattorney", "--json"], box.env)

  assert.equal(answer.status, 0, answer.stderr)
  const result = JSON.parse(answer.stdout) as { ok: boolean; removed: string[]; kept: string[] }
  assert.equal(result.ok, true)
  assert.deepEqual(result.removed, [native])
  assert.deepEqual(result.kept, [])
  assert.equal(existsSync(native), false, "the native skill of the tool is gone")
  assert.equal(existsSync(dirname(native)), false, "the folder of the skill is gone")
  assert.equal(existsSync(user), true, "the skill of the user stays")
  const entry = registryOf(box.env).tools["rattorney"]
  assert.equal(entry.governedBy, "rizzstructions")
  assert.deepEqual(entry.nativeSkills, [])
  assert.ok(
    rizzplayFiles(box).some((path) => path.includes("rattorney")),
    "the rizzplay of the tool is in the store",
  )
})

test("the adoption of a tool names the file of its rizzplay in the registry of the tools", async () => {
  const box = machine()
  writeRegistry(box.env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    rattorney: { rizzdeck: rattorneyDeck(), governedBy: "self", pushFunction: pushEntry(box, "rattorney") },
  })

  const answer = await run(["adopt", "rattorney", "--json"], box.env)

  assert.equal(answer.status, 0, answer.stderr)
  const result = JSON.parse(answer.stdout) as { rizzplay: string; rizzplays: string[] }
  const entry = registryOf(box.env).tools["rattorney"]
  assert.equal(entry.rizzplay, result.rizzplay, "the registry names the file of the rizzplay")
  assert.ok(result.rizzplay.length > 0, "the adoption names a file")
  assert.ok(existsSync(result.rizzplay), "the file the registry names is there")
  assert.ok(result.rizzplays.includes(result.rizzplay), "the named file is one of the compiled files")
  assert.ok(rizzplayFiles(box).includes(result.rizzplay), "the named file is in the store of the machine")
})

test("the unadoption of a tool takes the record of the rizzplay out of the registry", async () => {
  const box = machine()
  writeRegistry(box.env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    rattorney: { rizzdeck: rattorneyDeck(), governedBy: "self", pushFunction: pushEntry(box, "rattorney") },
  })
  assert.equal((await run(["adopt", "rattorney", "--json"], box.env)).status, 0)
  assert.ok(registryOf(box.env).tools["rattorney"]?.rizzplay, "the adoption named the rizzplay")

  const answer = await run(["unadopt", "rattorney", "--ide", "claude-code", "--json"], box.env)

  assert.equal(answer.status, 0, answer.stderr)
  const entry = registryOf(box.env).tools["rattorney"]
  assert.equal(entry.rizzplay, undefined, "the registry names no rizzplay of a tool that has none")
  assert.equal(entry.governedBy, "self")
})

test("the adoption of a tool keeps a recorded file that is not the skill file of an IDE", async () => {
  const box = machine()
  const elsewhere = join(box.home, "elsewhere", "SKILL.md")
  writeRegistry(box.env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    rattorney: {
      rizzdeck: rattorneyDeck(),
      governedBy: "self",
      nativeSkills: [elsewhere],
      pushFunction: pushEntry(box, "rattorney"),
    },
  })

  const answer = await run(["adopt", "rattorney", "--json"], box.env)

  assert.equal(answer.status, 0, answer.stderr)
  const result = JSON.parse(answer.stdout) as { removed: string[]; kept: string[] }
  assert.deepEqual(result.removed, [])
  assert.deepEqual(result.kept, [elsewhere])
})

test("the adoption of a tool without a rizzdeck is refused", async () => {
  const box = machine()
  writeRegistry(box.env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    demo: { governedBy: "self" },
  })

  const answer = await run(["adopt", "demo", "--json"], box.env)

  assert.equal(answer.status, 1)
  assert.ok(answer.stderr.includes('the tool "demo" has no rizzdeck'))
  assert.equal(registryOf(box.env).tools["demo"]?.governedBy, "self", "the tool stays as it was")
})

test("the adoption of a tool that has no entry in the registry is refused", async () => {
  const box = machine()
  writeRegistry(box.env, { rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" } })

  const answer = await run(["adopt", "ghost", "--json"], box.env)

  assert.equal(answer.status, 1)
  assert.ok(answer.stderr.includes('the tool "ghost" has no entry in the registry of the tools'))
})

test("the adoption of a tool that rizzstructions governs already is refused", async () => {
  const box = machine()
  writeRegistry(box.env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    rattorney: {
      rizzdeck: rattorneyDeck(),
      governedBy: "rizzstructions",
      pushFunction: pushEntry(box, "rattorney"),
    },
  })

  const answer = await run(["adopt", "rattorney", "--json"], box.env)

  assert.equal(answer.status, 1)
  assert.ok(answer.stderr.includes('the tool "rattorney" is already governed by rizzstructions'))
})

test("the adoption of a tool whose deck does not hold together leaves the machine as it was", async () => {
  const box = machine()
  const deck = join(box.dir, "broken-deck")
  mkdirSync(deck, { recursive: true })
  writeFileSync(join(deck, "rizzdeck.json"), "{ not json", "utf8")
  writeRegistry(box.env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    demo: { rizzdeck: deck, governedBy: "self", pushFunction: pushEntry(box, "demo") },
  })

  const answer = await run(["adopt", "demo", "--json"], box.env)

  assert.equal(answer.status, 1)
  assert.ok(answer.stderr.includes('the rizzplay of the tool "demo" could not be written'))
  const entry = registryOf(box.env).tools["demo"]
  assert.equal(entry.governedBy, "self", "the entry of the tool is put back")
})

test("the unadoption of a tool writes its standalone skills and takes its rizzplay out", async () => {
  const box = machine()
  writeRegistry(box.env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    rattorney: {
      rizzdeck: rattorneyDeck(),
      governedBy: "rizzstructions",
      pushFunction: pushEntry(box, "rattorney"),
    },
  })
  const compiled = await run(["rizzplays", "list", "--json"], box.env)
  assert.equal(compiled.status, 0, compiled.stderr)

  const answer = await run(["unadopt", "rattorney", "--ide", "claude-code", "--json"], box.env)

  assert.equal(answer.status, 0, answer.stderr)
  const result = JSON.parse(answer.stdout) as { ok: boolean; written: string[]; removed: string[] }
  assert.equal(result.ok, true)
  assert.ok(result.written.length > 0, "the tool has skills of its own")
  for (const path of result.written) {
    assert.equal(existsSync(path), true, `the skill ${path} is written`)
    assert.ok(path.includes(join(".claude", "skills")), `the skill ${path} lies in the skill folder of an IDE`)
  }
  assert.ok(result.removed.length > 0, "the rizzplay is out of the store")
  const entry = registryOf(box.env).tools["rattorney"]
  assert.equal(entry.governedBy, "self")
  assert.deepEqual(entry.nativeSkills, result.written)
  assert.deepEqual(rizzplayFiles(box), [], "the store holds no rizzplay of the tool")
})

test("the unadoption of a tool writes the skills of the IDEs that are on the machine", async () => {
  const box = machine()
  writeRegistry(box.env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    rattorney: {
      rizzdeck: rattorneyDeck(),
      governedBy: "rizzstructions",
      pushFunction: pushEntry(box, "rattorney"),
    },
  })

  const answer = await run(["unadopt", "rattorney", "--ide", "auto", "--json"], box.env)

  assert.equal(answer.status, 0, answer.stderr)
  const result = JSON.parse(answer.stdout) as { ides: string[]; written: string[] }
  assert.deepEqual(result.ides, ["claude-code"], "Claude Code is the IDE that is on the machine")
  assert.ok(result.written.length > 0)
  for (const path of result.written) {
    assert.equal(existsSync(path), true, `the skill ${path} is written`)
  }
})

test("the unadoption of a tool that rizzstructions does not govern is refused", async () => {
  const box = machine()
  writeRegistry(box.env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    rattorney: { rizzdeck: rattorneyDeck(), governedBy: "self", pushFunction: pushEntry(box, "rattorney") },
  })

  const answer = await run(["unadopt", "rattorney", "--json"], box.env)

  assert.equal(answer.status, 1)
  assert.ok(answer.stderr.includes('the tool "rattorney" is not governed by rizzstructions'))
})

test("the round trip of the governance leaves the machine as it was", async () => {
  const box = machine()
  const native = nativeSkill(box.home, "tool-skill")
  writeRegistry(box.env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    rattorney: {
      rizzdeck: rattorneyDeck(),
      governedBy: "self",
      nativeSkills: [native],
      pushFunction: pushEntry(box, "rattorney"),
    },
  })

  assert.equal((await run(["adopt", "rattorney", "--json"], box.env)).status, 0)
  assert.equal((await run(["unadopt", "rattorney", "--ide", "claude-code", "--json"], box.env)).status, 0)
  const answer = await run(["adopt", "rattorney", "--json"], box.env)

  assert.equal(answer.status, 0, answer.stderr)
  const entry = registryOf(box.env).tools["rattorney"]
  assert.equal(entry.governedBy, "rizzstructions")
  assert.deepEqual(entry.nativeSkills, [])
  assert.equal(existsSync(native), false, "the native skill of the tool is gone again")
})
