import test from "node:test"
import assert from "node:assert/strict"
import { rmSync } from "node:fs"
import { join } from "node:path"
import { runCliInProcess } from "./in-process-cli.js"
import { machine, pushEntry, writeDeck, writeRegistry } from "./rizzplays-test-machine.js"

/**
 * The commands that read the rizzplays.
 *
 * Both commands answer with a JSON document on the standard output and keep their notes on the
 * error output.
 */

test("the commands of the rizzplays answer with a JSON document on stdout (WF-RIZ-08)", async () => {
  const { env, dir } = machine()
  try {
    const deck = join(dir, "decks", "demo")
    writeDeck(deck, "demo")
    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      demo: { rizzdeck: deck, governedBy: "rizzstructions", pushFunction: pushEntry(dir, "demo") },
    })

    const listed = await runCliInProcess(["rizzplays", "list", "--json"], { env })
    assert.equal(listed.status, 0, listed.stderr)
    const answer = JSON.parse(listed.stdout)
    assert.equal(answer.command, "rizzplays list")
    assert.equal(answer.ok, true)
    assert.equal(answer.rizzplays.length, 1)
    assert.equal(answer.rizzplays[0].tool, "demo")
    assert.equal(answer.rizzplays[0].surface, "any")
    assert.equal(answer.rizzplays[0].skills, 1)
    assert.equal(answer.rizzplays[0].reminders, 1)
    assert.equal(answer.rizzplays[0].conditionalInstructions, 1)

    const shown = await runCliInProcess(["rizzplays", "show", "demo", "--json"], { env })
    assert.equal(shown.status, 0, shown.stderr)
    const printed = JSON.parse(shown.stdout)
    assert.equal(printed.command, "rizzplays show")
    assert.equal(printed.tool, "demo")
    assert.equal(printed.surface, "any")
    assert.equal(printed.rizzplay.skills.length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the show command names the surface of a tool that has one rizzplay per surface", async () => {
  const { env, dir } = machine()
  try {
    const deck = join(dir, "decks", "demo")
    writeDeck(deck, "demo", true)
    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      demo: { rizzdeck: deck, governedBy: "rizzstructions", pushFunction: pushEntry(dir, "demo") },
    })

    const listed = await runCliInProcess(["rizzplays", "list", "--json"], { env })
    assert.equal(listed.status, 0, listed.stderr)
    const answer = JSON.parse(listed.stdout)
    assert.equal(answer.rizzplays.length, 2)

    const shown = await runCliInProcess(["rizzplays", "show", "demo", "--surface", "cli", "--json"], { env })
    assert.equal(shown.status, 0, shown.stderr)
    const printed = JSON.parse(shown.stdout)
    assert.equal(printed.surface, "cli")
    assert.match(printed.file, /demo\.cli\.json$/)

    const refused = await runCliInProcess(["rizzplays", "show", "demo", "--surface", "desktop", "--json"], { env })
    assert.equal(refused.status, 2)
    assert.match(refused.stderr, /The surface was: "desktop"/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
