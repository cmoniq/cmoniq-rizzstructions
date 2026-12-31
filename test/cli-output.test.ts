import test from "node:test"
import assert from "node:assert/strict"
import { spawn, type StdioOptions } from "node:child_process"
import { once } from "node:events"
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Readable } from "node:stream"
import { text } from "node:stream/consumers"
import { setTimeout as pause } from "node:timers/promises"
import { fileURLToPath } from "node:url"

/**
 * The output of the command line — a reader gets all of it.
 *
 * A pipe holds only the first part of a long output, and the rest waits in the process of the
 * command. That can only be seen from outside, so these tests start the real command.
 */

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url))

/** Each number makes an output of more than 300 KB. A pipe and its reader hold less than 200 KB. */
const DESCRIPTION_LENGTH = 1_000_000
const SECTIONS = 1_000
const WRONG_ENTRIES = 3_000

/** The break of a slow reader after each piece: a command that does not wait ends within it. */
const BREAK_MS = 20

/** A device of Linux that refuses every write, as a full disk does. */
const FULL_DISK = "/dev/full"

/** A folder of its own for each test. The commands write their logs into it as well. */
async function withFolder(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "rizzstructions-output-"))
  try {
    await run(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function start(dir: string, args: readonly string[], options: { stdio?: StdioOptions; env?: NodeJS.ProcessEnv } = {}) {
  const env = { ...process.env, CMON_LOG_DIR: join(dir, "logs"), ...options.env }
  const child = spawn(process.execPath, [CLI, ...args], { env, stdio: options.stdio ?? "pipe" })
  return { child, status: once(child, "close").then(([status]) => status as number) }
}

/** A project with many sections and a handbook with a long description. */
function writeLongProject(dir: string) {
  const project = join(dir, "project")
  const playbook = join(dir, "playbook")
  mkdirSync(project)
  writeFileSync(join(project, "AGENTS.md"), upTo(SECTIONS).map((n) => `## Section ${n}\n\nRule ${n}.\n`).join("\n"))
  mkdirSync(join(playbook, "targets/long"), { recursive: true })
  writeFileSync(join(playbook, "targets/long/AGENTS.md"), "The rules.\n")
  const handbook = { description: "D".repeat(DESCRIPTION_LENGTH), match: { paths: [project] }, rules: "targets/long/AGENTS.md", rulesBrief: "B.", rulesNudge: "N." }
  writeFileSync(join(playbook, "targets.json"), JSON.stringify({ version: 1, targets: { long: handbook } }))
  return { project, playbook }
}

function upTo(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index + 1)
}

async function readSlowly(stream: Readable): Promise<string> {
  const pieces: Buffer[] = []
  for await (const piece of stream) {
    pieces.push(piece as Buffer)
    await pause(BREAK_MS)
  }
  return Buffer.concat(pieces).toString("utf8")
}

async function runWithSlowReader(dir: string, args: readonly string[], input = "") {
  const { child, status } = start(dir, args)
  child.stdin!.end(input)
  const [stdout, stderr] = await Promise.all([readSlowly(child.stdout!), readSlowly(child.stderr!)])
  return { status: await status, stdout, stderr }
}

/** The exit codes that the logs of the folder name. */
function readLoggedExitCodes(dir: string): string[] {
  const logs = join(dir, "logs")
  const lines = readdirSync(logs).filter((name) => name.endsWith(".log")).map((name) => readFileSync(join(logs, name), "utf8")).join("")
  return [...new Set(lines.match(/exit_code=\w+/g))]
}

test("a slow reader gets a long output completely, with the exit code of the run", async () => {
  await withFolder(async (dir) => {
    const { project, playbook } = writeLongProject(dir)
    const described = await runWithSlowReader(dir, ["targets", "describe", "long", "--json", "--config", playbook])
    assert.ok(JSON.parse(described.stdout).description.includes("D".repeat(DESCRIPTION_LENGTH)))
    assert.equal(described.status, 0)

    const checked = await runWithSlowReader(dir, ["onboard", project, "--check", "--json", "--config", playbook])
    assert.equal(JSON.parse(checked.stdout).openSteps.length, SECTIONS)
    assert.equal(checked.status, 1)

    const document = { description: "P.", match: { paths: [project] }, ruleFiles: upTo(WRONG_ENTRIES).map((n) => ({ file: "AGENTS.md", quote: `Rule ${n}.` })) }
    const refused = await runWithSlowReader(dir, ["targets", "set", "wrong", "--stdin", "--config", playbook], JSON.stringify(document))
    assert.equal(refused.stderr.match(/^ {2}entry \d+:/gm)?.length, WRONG_ENTRIES)
    assert.equal(refused.status, 2)
  })
})

test("a reader that leaves early changes neither the exit code nor the error output", async () => {
  await withFolder(async (dir) => {
    const { project, playbook } = writeLongProject(dir)
    const { child, status } = start(dir, ["onboard", project, "--check", "--json", "--config", playbook])
    const errors = text(child.stderr!)
    await once(child.stdout!, "readable")
    child.stdout!.destroy()

    assert.equal(await status, 1)
    assert.equal(await errors, `the run starts: onboard ${project}\n`)
  })
})

test("an output that cannot be written makes the run fail with the cause", { skip: !existsSync(FULL_DISK) }, async () => {
  await withFolder(async (dir) => {
    const disk = openSync(FULL_DISK, "w")
    const { child, status } = start(dir, ["version"], { stdio: ["ignore", disk, "pipe"] })
    closeSync(disk)

    assert.equal(await text(child.stderr!), "the run starts: version\nERROR: the output could not be written: ENOSPC: no space left on device, write\n")
    assert.equal(await status, 1)
    assert.deepEqual(readLoggedExitCodes(dir), ["exit_code=1"])
  })
})

test("a run that throws ends with exit code 1 and names the cause", async () => {
  await withFolder(async (dir) => {
    const toolsFile = join(dir, "tools.json")
    writeFileSync(toolsFile, "{ broken")
    const { child, status } = start(dir, ["rizzplays", "list"], { env: { CMONIQ_TOOLS_FILE: toolsFile } })

    assert.match(await text(child.stderr!), /^ERROR: .*tools\.json is not readable JSON/m)
    assert.equal(await status, 1)
    assert.deepEqual(readLoggedExitCodes(dir), ["exit_code=1"])
  })
})
