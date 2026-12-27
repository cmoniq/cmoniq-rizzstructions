import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { runCliInProcess } from "./in-process-cli.js"

/**
 * `rizzstructions init` on a machine that already holds a playbook.
 *
 * The files of a playbook are the work of the developer: the command writes the ones that are
 * missing and leaves the others alone, unless the developer asks for the starter texts.
 */

/** The files that the starter playbook of the tests holds. */
const TARGETS = "targets.json"
const TESTING_RULES = "domains/testing-and-reliability/AGENTS.md"
const WEB_RULES = "domains/web-design/AGENTS.md"

interface InitAnswer {
  readonly targetsPreserved: boolean
  readonly writtenFiles: readonly string[]
}

/** A playbook on a machine of its own, and the command that installs the starter texts into it. */
interface PlaybookMachine {
  readonly init: (packs: readonly string[], ...args: readonly string[]) => Promise<InitAnswer>
  readonly read: (file: string) => string
  readonly write: (file: string, text: string) => void
  /** The files of the playbook that an answer names as written. */
  readonly writtenIn: (answer: InitAnswer) => string[]
}

async function withPlaybook(run: (machine: PlaybookMachine) => Promise<void>): Promise<void> {
  const home = mkdtempSync(join(tmpdir(), "rizz-init-"))
  const config = join(home, ".config")
  const playbook = join(home, "playbook")
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: home,
    XDG_CONFIG_HOME: config,
    XDG_STATE_HOME: join(home, ".local", "state"),
    CMONIQ_TOOLS_FILE: join(config, "cmoniq", "cmoniq-tools.json"),
  }
  try {
    mkdirSync(config, { recursive: true })
    await run({
      init: async (packs, ...args) => {
        const fixed = ["init", "--yes", "--dir", playbook, "--ide", "none", "--json", "--packs", packs.join(",")]
        const answer = await runCliInProcess([...fixed, ...args], { env })
        assert.equal(answer.status, 0, answer.stderr)
        return JSON.parse(answer.stdout) as InitAnswer
      },
      read: (file) => readFileSync(join(playbook, file), "utf8"),
      write: (file, text) => writeFileSync(join(playbook, file), text),
      writtenIn: (answer) =>
        [TARGETS, TESTING_RULES, WEB_RULES].filter((file) => answer.writtenFiles.includes(join(playbook, file))),
    })
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

const BOTH_PACKS = ["testing-and-reliability", "web-design"]
const OWN_REGISTRY = '{ "general": { "reminders": [] } }\n'
const OWN_RULES = "# Testing\n\n- My own rule.\n"

test("init leaves every file alone that the playbook already holds", async () => {
  await withPlaybook(async ({ init, read, write, writtenIn }) => {
    await init(BOTH_PACKS)
    write(TARGETS, OWN_REGISTRY)
    write(TESTING_RULES, OWN_RULES)

    const answer = await init(BOTH_PACKS)

    assert.equal(read(TARGETS), OWN_REGISTRY)
    assert.equal(read(TESTING_RULES), OWN_RULES)
    assert.equal(answer.targetsPreserved, true)
    assert.deepEqual(writtenIn(answer), [], "the answer names no file that was left alone")
  })
})

test("init writes the files that the playbook misses", async () => {
  await withPlaybook(async ({ init, read, write, writtenIn }) => {
    await init(["testing-and-reliability"])
    write(TESTING_RULES, OWN_RULES)

    const answer = await init(BOTH_PACKS)

    assert.equal(read(TESTING_RULES), OWN_RULES)
    assert.match(read(WEB_RULES), /^# Web Design/)
    assert.deepEqual(writtenIn(answer), [WEB_RULES])
  })
})

test("init --force puts the starter texts in the place of every file", async () => {
  await withPlaybook(async ({ init, read, write, writtenIn }) => {
    await init(BOTH_PACKS)
    write(TARGETS, OWN_REGISTRY)
    write(TESTING_RULES, OWN_RULES)

    const answer = await init(BOTH_PACKS, "--force")

    assert.match(read(TARGETS), /breath-and-align/)
    assert.match(read(TESTING_RULES), /^# Testing & Reliability Craft/)
    assert.equal(answer.targetsPreserved, false)
    assert.deepEqual(writtenIn(answer), [TARGETS, TESTING_RULES, WEB_RULES])
  })
})
