import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { handleRizzstructionsMcpRequest } from "../src/mcp/focus-mcp-server.js"

/**
 * The command line of rizzstructions — the levels of the tool.
 *
 * The levels are the words of the path of the command line: the tool itself, a command, a
 * subcommand. Each of them prints its own usage when it is asked for it, and a word it
 * does not know is refused by its name.
 */

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url))

/** The levels of the command line, with the words that lead to them. */
const LEVELS: readonly (readonly string[])[] = [
  [],
  ["version"],
  ["ui"],
  ["serve"],
  ["trace"],
  ["init"],
  ["doctor"],
  ["uninstall"],
  ["packs"],
  ["targets"],
  ["targets", "list"],
  ["targets", "test"],
  ["targets", "describe"],
  ["targets", "set"],
  ["targets", "remove"],
  ["validate"],
  ["reminder"],
  ["reminder", "list"],
  ["reminder", "enable"],
  ["reminder", "disable"],
  ["reminder", "set"],
  ["reminder", "remove"],
  ["domain"],
  ["domain", "list"],
  ["domain", "enable"],
  ["domain", "disable"],
  ["domain", "set"],
  ["domain", "remove"],
  ["skill"],
  ["skill", "list"],
  ["skill", "set"],
  ["skill", "remove"],
  ["rizzplays"],
  ["rizzplays", "list"],
  ["rizzplays", "show"],
  ["hook"],
  ["help"],
]

function run(args: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

test("TST-HRN-093: every level of the command line prints its own usage and does nothing else", () => {
  for (const level of LEVELS) {
    for (const option of ["--help", "-h"]) {
      const answer = run([...level, option])

      assert.equal(answer.status, 0, `\`${[...level, option].join(" ")}\` fails`)
      assert.equal(answer.stderr, "", `\`${[...level, option].join(" ")}\` writes a note`)
      assert.ok(
        answer.stdout.includes(`rizzstructions ${level.join(" ")}`.trimEnd()),
        `\`${[...level, option].join(" ")}\` does not print the usage of its level`,
      )
    }
  }
})

test("TST-HRN-094: a word the level does not know is refused by its name", () => {
  const unknownCommand = run(["bogus"])

  assert.equal(unknownCommand.status, 2)
  assert.equal(unknownCommand.stdout, "")
  assert.ok(unknownCommand.stderr.includes('the command "bogus" was not run'))
  assert.ok(unknownCommand.stderr.includes("commands of this level:"))
  for (const command of ["version", "ui", "serve", "trace", "init", "doctor", "uninstall", "packs", "targets", "validate", "reminder", "domain", "skill", "rizzplays", "hook", "help"]) {
    assert.ok(unknownCommand.stderr.includes(command), `the refusal does not name ${command}`)
  }

  const unknownSubcommand = run(["targets", "bogus"])

  assert.equal(unknownSubcommand.status, 2)
  assert.ok(unknownSubcommand.stderr.includes('the command "bogus" was not run'))
  assert.ok(unknownSubcommand.stderr.includes("at the level: rizzstructions targets"))
  assert.ok(unknownSubcommand.stderr.includes("commands of this level: list, test, describe, set, remove"))

  const unknownFlag = run(["hook", "--bogus"])

  assert.equal(unknownFlag.status, 2)
  assert.equal(unknownFlag.stdout, "")
  assert.ok(unknownFlag.stderr.includes('the flag "--bogus" was not read'))
  assert.ok(unknownFlag.stderr.includes("at the level: rizzstructions hook"))
  assert.ok(unknownFlag.stderr.includes("flags of this level:"))
  assert.ok(unknownFlag.stderr.includes("--event"))
})

test("CLI version, help, and MCP initialize report the version from package.json", () => {
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }

  const versionResult = run(["version"])
  assert.equal(versionResult.status, 0)
  assert.equal(versionResult.stdout.trim(), pkg.version)

  const helpResult = run(["help"])
  assert.equal(helpResult.status, 0)
  assert.ok(helpResult.stdout.startsWith(`rizzstructions ${pkg.version} `))

  const init = handleRizzstructionsMcpRequest({ jsonrpc: "2.0", id: 1, method: "initialize" })
  const result = init?.result as { serverInfo?: { name: string; version: string } } | undefined
  assert.equal(result?.serverInfo?.name, "rizzstructions")
  assert.equal(result?.serverInfo?.version, pkg.version)
})

test("CLI runs when invoked through a renamed symlink", () => {
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }
  const dir = mkdtempSync(join(tmpdir(), "rizzstructions-symlink-"))
  const link = join(dir, "custom-riz-alias")
  try {
    symlinkSync(CLI, link)
    const result = spawnSync(process.execPath, [link, "version"], { encoding: "utf8" })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout.trim(), pkg.version)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
