import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  machine,
  pushEntry,
  rattorneyDeck,
  registryOf,
  rizzplayFiles,
  run,
  writeRegistry,
} from "./governance-machine.js"

/**
 * The unadoption of the skills of a tool.
 *
 * The unadoption gives the skills of a tool back to the tool: the tool writes them into the
 * skill folders of the IDEs of the machine, through rizzler, and the rizzplay of the tool leaves
 * the store.
 */

/** The skill files of the skill folder of an IDE. */
function skillFiles(folder: string): string[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder)
    .filter((name) => existsSync(join(folder, name, "SKILL.md")))
    .map((name) => join(folder, name, "SKILL.md"))
    .sort()
}

test("the unadoption gives the skills of the tool back: every IDE has the skill files and the store none (WF-RIZ-08)", async () => {
  const box = machine()
  // OpenCode is on the machine as well: the folder of its configuration is there.
  mkdirSync(join(box.env["OPENCODE_CONFIG_DIR"]!), { recursive: true })
  writeRegistry(box.env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    rattorney: { rizzdeck: rattorneyDeck(), governedBy: "self", pushFunction: pushEntry(box, "rattorney") },
  })

  const adopted = await run(["adopt", "rattorney", "--json"], box.env)
  assert.equal(adopted.status, 0, adopted.stderr)
  assert.ok(rizzplayFiles(box).length > 0, "the store holds the rizzplay of the tool")

  const unadopted = await run(["unadopt", "rattorney", "--json"], box.env)
  assert.equal(unadopted.status, 0, unadopted.stderr)

  // Every IDE of the machine holds the skill files of the tool.
  const claudeSkills = skillFiles(join(box.home, ".claude", "skills"))
  const opencodeSkills = skillFiles(join(box.env["OPENCODE_CONFIG_DIR"]!, "skills"))
  assert.ok(claudeSkills.length > 0, "Claude Code has the skill files of the tool")
  assert.ok(opencodeSkills.length > 0, "OpenCode has the skill files of the tool")

  // The store holds no rizzplay of the tool any more.
  assert.deepEqual(rizzplayFiles(box), [])

  // The record of the tool names the files that were written.
  const entry = registryOf(box.env).tools["rattorney"]
  assert.equal(entry?.governedBy, "self")
  const recorded = (entry?.nativeSkills ?? []).slice().sort()
  assert.deepEqual(recorded, [...claudeSkills, ...opencodeSkills].sort())
  for (const path of recorded) {
    assert.equal(existsSync(path), true, `the skill file is there: ${path}`)
  }
})

test("the unadoption leaves the skill of the developer with the same folder name alone", async () => {
  const box = machine()
  mkdirSync(join(box.env["OPENCODE_CONFIG_DIR"]!), { recursive: true })
  writeRegistry(box.env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    rattorney: { rizzdeck: rattorneyDeck(), governedBy: "self", pushFunction: pushEntry(box, "rattorney") },
  })
  await run(["adopt", "rattorney", "--json"], box.env)

  // The developer wrote a skill of their own into the skill folder of Claude Code.
  const developer = join(box.home, ".claude", "skills", "use-rattorney", "SKILL.md")
  mkdirSync(join(developer, ".."), { recursive: true })
  const text = "---\nname: use-rattorney\ndescription: The skill of the developer.\n---\n\nMine.\n"
  writeFileSync(developer, text, "utf8")

  const unadopted = await run(["unadopt", "rattorney", "--json"], box.env)
  assert.equal(unadopted.status, 0, unadopted.stderr)

  assert.equal(readFileSync(developer, "utf8"), text)
  assert.ok(!(registryOf(box.env).tools["rattorney"]?.nativeSkills ?? []).includes(developer))
})
