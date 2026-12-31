import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { refreshRizzplays } from "../src/rizzplays/refresh.js"
import { runCliInProcess, type CliRunResult } from "./in-process-cli.js"
import { machine, pushEntry, writeDeck, writePushModule, writeRegistry } from "./rizzplays-test-machine.js"

/**
 * The prompts of the rizzplays are read-only in the command line.
 *
 * The prompts of a rizzplay belong to the tool that governs them: the next compilation of the
 * deck writes them again, so an edit of them would be an edit that is lost without a word.
 * The command line refuses such an id and names the way out, and the read commands name the
 * tool that governs the prompts they show.
 */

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
        targets: { board: { colour: "error", description: "The remote server of the house." } },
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
function run(env: NodeJS.ProcessEnv, args: readonly string[]): Promise<CliRunResult> {
  return runCliInProcess(args, { env })
}

test("the command line refuses an id that belongs to a rizzplay", async () => {
  const { env, dir } = await governedMachine()
  try {
    const answer = await run(env, [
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
    const answer = await run(env, ["reminder", "remove", GOVERNED_REMINDER, "--json"])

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
    const answer = await run(env, [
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
    const listed = await run(env, ["targets", "list", "--json"])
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
    const text = await run(env, ["targets", "list"])
    assert.match(text.stdout, /governed by demo/)

    const described = await run(env, ["targets", "describe", "board", "--json"])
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
    const history = join(dir, "history")
    mkdirSync(history, { recursive: true })
    writeFileSync(
      join(history, "claude-code__ses_1.jsonl"),
      `${JSON.stringify({
        seq: 1,
        at: 1000,
        program: "claude-code",
        session: "ses_1",
        step: 1,
        moment: "tool.before",
        scopes: {},
        activePrompts: [],
        transitions: [],
        deliveries: [{ id: GOVERNED_REMINDER, form: "full", reason: "entered", tokens: 3 }],
      })}\n`,
      "utf8",
    )

    const answer = await run(env, ["trace", "--history", history, "--json"])
    assert.equal(answer.status, 0, answer.stderr)
    const traced = JSON.parse(answer.stdout) as { entries: Array<{ ruleId: string; governedBy?: string }> }
    assert.equal(traced.entries[0].ruleId, GOVERNED_REMINDER)
    assert.equal(traced.entries[0].governedBy, "demo")

    const text = await run(env, ["trace", "--history", history])
    assert.match(text.stdout, /governedBy=demo/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
