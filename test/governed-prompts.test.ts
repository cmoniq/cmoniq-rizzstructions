import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { refreshRizzplays } from "../src/rizzplays/refresh.js"
import { machine, pushEntry, writeDeck, writePushModule, writeRegistry } from "./rizzplays-test-machine.js"

/**
 * The prompts of the rizzplays are read-only in the command line.
 *
 * The prompts of a rizzplay belong to the tool that governs them: the next compilation of the
 * deck writes them again, so an edit of them would be an edit that is lost without a word.
 * The command line refuses such an id and names the way out, and the read commands name the
 * tool that governs the prompts they show.
 */

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "cli.js")

/** The id of a prompt of the rizzplay of the tool "demo". */
const GOVERNED_REMINDER = "rizzplay:demo:reminder:demo-reminder"
/** The id of a prompt of the user. */
const OWN_REMINDER = "my-reminder"

/** A machine with a written rizzplay of the tool "demo" and a registry of the user. */
async function governedMachine(): Promise<{ env: NodeJS.ProcessEnv; dir: string; configDir: string }> {
  const { env, dir } = machine()
  const deck = join(dir, "decks", "demo")
  writeDeck(deck, "demo")
  const pushModule = writePushModule(dir, "demo")
  writeRegistry(env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    demo: { rizzdeck: deck, governedBy: "rizzstructions", pushFunction: pushEntry(dir, "demo") },
  })
  await refreshRizzplays(env)
  const configDir = env["RIZZSTRUCTIONS_CONFIG_DIR"]!
  writeFileSync(
    join(configDir, "targets.json"),
    JSON.stringify(
      {
        general: { alwaysSkills: [], reminders: [] },
        targets: { board: { colour: "error", description: "The board of the house." } },
        domains: {},
      },
      null,
      2,
    ),
    "utf8",
  )
  return { env, dir, configDir }
}

/** The command line of the machine, with the answer it gives. */
function run(
  env: NodeJS.ProcessEnv,
  args: readonly string[],
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

test("the command line refuses an id that belongs to a rizzplay", async () => {
  const { env, dir } = await governedMachine()
  try {
    const answer = run(env, [
      "reminder",
      "set",
      GOVERNED_REMINDER,
      "--json",
      JSON.stringify({ title: "MINE NOW", forms: { full: "a", brief: "b", nudge: "c" } }),
    ])

    assert.equal(answer.status, 1, answer.stderr)
    assert.match(
      answer.stderr,
      /REFUSED: rizzplay:demo:reminder:demo-reminder is governed by demo/,
      "the refusal names the tool that governs the prompt",
    )
    assert.match(answer.stderr, /rizzstructions unadopt demo/, "the refusal names the way out")

    // The registry of the user is untouched.
    const registry = JSON.parse(readFileSync(join(env["RIZZSTRUCTIONS_CONFIG_DIR"]!, "targets.json"), "utf8"))
    assert.deepEqual(registry.general.reminders, [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the command line answers a refused id with a document", async () => {
  const { env, dir } = await governedMachine()
  try {
    const answer = run(env, ["reminder", "remove", GOVERNED_REMINDER, "--json"])

    assert.equal(answer.status, 1, answer.stderr)
    const document = JSON.parse(answer.stdout) as { ok: boolean; reason: string; governedBy: string }
    assert.equal(document.ok, false)
    assert.equal(document.governedBy, "demo")
    assert.match(document.reason, /is governed by demo/)
    assert.match(document.reason, /config feature/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the command line changes a prompt of the user as it always did", async () => {
  const { env, dir } = await governedMachine()
  try {
    const answer = run(env, [
      "reminder",
      "set",
      OWN_REMINDER,
      "--json",
      JSON.stringify({ title: "MY REMINDER", forms: { full: "a", brief: "b", nudge: "c" } }),
    ])

    assert.equal(answer.status, 0, answer.stderr)
    const registry = JSON.parse(readFileSync(join(env["RIZZSTRUCTIONS_CONFIG_DIR"]!, "targets.json"), "utf8"))
    assert.equal(registry.general.reminders.length, 1)
    assert.equal(registry.general.reminders[0].id, OWN_REMINDER)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the read commands name the tool that governs the prompts", async () => {
  const { env, dir } = await governedMachine()
  try {
    const listed = run(env, ["targets", "list", "--json"])
    assert.equal(listed.status, 0, listed.stderr)
    const list = JSON.parse(listed.stdout) as {
      command: string
      governed: Array<{ id: string; governedBy: string }>
    }
    assert.equal(list.command, "targets list")
    const governed = list.governed.find((prompt) => prompt.id === GOVERNED_REMINDER)
    assert.ok(governed, "the list does not name the prompt of the rizzplay")
    assert.equal(governed.governedBy, "demo")

    // The text of the command says it too.
    const text = run(env, ["targets", "list"])
    assert.match(text.stdout, /governed by demo/)

    const described = run(env, ["targets", "describe", "board", "--json"])
    assert.equal(described.status, 0, described.stderr)
    const describe = JSON.parse(described.stdout) as { governed: Array<{ id: string; governedBy: string }> }
    assert.equal(describe.governed.find((prompt) => prompt.id === GOVERNED_REMINDER)?.governedBy, "demo")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the trace names the tool that governs the prompt it shows", async () => {
  const { env, dir } = await governedMachine()
  try {
    const log = join(dir, "trace.log")
    writeFileSync(
      log,
      `${JSON.stringify({
        at: "2026-12-13T10:00:00.000Z",
        action: "fired",
        owner: "tool",
        ruleId: GOVERNED_REMINDER,
        event: "pre-tool",
        sessionID: "ses_1",
      })}\n`,
      "utf8",
    )

    const answer = run(env, ["trace", "--log", log, "--json"])
    assert.equal(answer.status, 0, answer.stderr)
    const traced = JSON.parse(answer.stdout) as { entries: Array<{ ruleId: string; governedBy?: string }> }
    assert.equal(traced.entries[0].ruleId, GOVERNED_REMINDER)
    assert.equal(traced.entries[0].governedBy, "demo")

    const text = run(env, ["trace", "--log", log])
    assert.match(text.stdout, /governedBy=demo/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
