import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { ConditionalInstruction } from "../src/core/types.js"
import { compileServiceRules } from "../src/service/rules.js"
import { machine, pushEntry, writeDeck, writeRegistry } from "./rizzplays-test-machine.js"

/**
 * The prompts of the rizzplays of the governed tools in the sessions.
 *
 * A session reaches the tools of a tool differently from one another: the surface of the
 * session decides which rizzplay of the tool it gets. The prompts of the tool reach the
 * session under the owner of the tool, and the mark of the governor says which tool holds
 * them.
 */

/** The prompts of an owner in the rules of the service. */
function promptsOf(
  byOwner: ReadonlyMap<string, readonly ConditionalInstruction[]>,
  owner: string,
): readonly ConditionalInstruction[] {
  return byOwner.get(owner) ?? []
}

/** A machine whose home holds no wiring of an IDE. */
function machineOfItsOwn(): { readonly env: NodeJS.ProcessEnv; readonly dir: string; readonly home: string } {
  const { env, dir } = machine()
  const home = join(dir, "home")
  mkdirSync(home, { recursive: true })
  return { env: { ...env, HOME: home }, dir, home }
}

/** The registry of a machine with one governed tool whose deck reads the surface. */
function registryWithSurfaceTool(env: NodeJS.ProcessEnv, dir: string): void {
  writeDeck(join(dir, "decks", "demo"), "demo", true)
  writeRegistry(env, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
    demo: {
      rizzdeck: join(dir, "decks", "demo"),
      governedBy: "rizzstructions",
      pushFunction: pushEntry(dir, "demo"),
    },
  })
}

test("the session of opencode gets the prompts of the tools of a governed tool", async () => {
  const { env, dir } = machineOfItsOwn()
  try {
    registryWithSurfaceTool(env, dir)

    const rules = await compileServiceRules(undefined, dir, [], env, "opencode")
    const prompts = promptsOf(rules.byOwner, "demo")

    assert.equal(prompts.length, 2, "the prompts of the tool are missing")
    assert.deepEqual(
      prompts.map((prompt) => prompt.id).sort(),
      ["rizzplay:demo:instruction:demo-instruction", "rizzplay:demo:reminder:demo-reminder"],
      "the prompts of the tools surface are missing",
    )
    assert.ok(prompts.every((prompt) => prompt.owner === "demo"), "a prompt has another owner")
    assert.ok(prompts.every((prompt) => prompt.governedBy === "demo"), "a prompt names no governor")
    assert.ok(prompts.every((prompt) => prompt.scope === "tool:demo"), "a prompt has another scope")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the session of claude code without the MCP server gets the prompts of the command line", async () => {
  const { env, dir } = machineOfItsOwn()
  try {
    registryWithSurfaceTool(env, dir)

    const rules = await compileServiceRules(undefined, dir, [], env, "claude-code")
    const prompts = promptsOf(rules.byOwner, "demo")

    assert.equal(prompts.length, 3, "the prompts of the command line are missing")
    assert.ok(
      prompts.some((prompt) => prompt.id === "rizzplay:demo:skill:use-demo"),
      "the skill of the command line is missing",
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the session of claude code with the MCP server gets the prompts of the tools", async () => {
  const { env, dir, home } = machineOfItsOwn()
  try {
    registryWithSurfaceTool(env, dir)
    writeFileSync(
      join(home, ".claude.json"),
      JSON.stringify({ mcpServers: { demo: { command: "demo" } } }),
      "utf8",
    )

    const rules = await compileServiceRules(undefined, dir, [], env, "claude-code")
    const prompts = promptsOf(rules.byOwner, "demo")

    assert.equal(prompts.length, 2, "the prompts of the tools are missing")
    assert.ok(
      !prompts.some((prompt) => prompt.id === "rizzplay:demo:skill:use-demo"),
      "the skill of the command line was delivered",
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a tool that governs itself adds nothing", async () => {
  const { env, dir } = machineOfItsOwn()
  try {
    writeDeck(join(dir, "decks", "own"), "own")
    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      own: { rizzdeck: join(dir, "decks", "own"), governedBy: "self" },
    })

    const rules = await compileServiceRules(undefined, dir, [], env, "opencode")

    assert.equal(promptsOf(rules.byOwner, "own").length, 0, "the prompts of the tool were added")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a rizzplay that cannot be compiled adds nothing and does not throw", async () => {
  const { env, dir } = machineOfItsOwn()
  try {
    const deck = join(dir, "decks", "demo")
    writeDeck(deck, "demo")
    writeFileSync(join(deck, "rizzdeck.json"), "{ this is no json", "utf8")
    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      demo: { rizzdeck: deck, governedBy: "rizzstructions" },
    })

    const rules = await compileServiceRules(undefined, dir, [], env, "opencode")

    assert.equal(promptsOf(rules.byOwner, "demo").length, 0, "the prompts of the tool were added")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
