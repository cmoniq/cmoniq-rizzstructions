import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { runDoctor } from "../src/lifecycle/doctor.js"
import { rizzplayStoreDir } from "../src/rizzplays/store.js"
import { toolPromptsByOwner } from "../src/rizzplays/tool-prompts.js"
import {
  machine,
  pushCalls,
  pushEntry,
  rattorneyDeck,
  reasonOf,
  recordedRizzplay,
  refresh,
  statusOf,
  writeDeck,
  writeFailingPushModule,
  writeRegistry,
} from "./rizzplays-test-machine.js"

/**
 * The refresh of the rizzplays of the governed tools.
 *
 * Every rizzplay has one writer: the tool that owns the deck. The refresh asks the tool to
 * write its rizzplay when the file is missing from the store or when the hash of the inputs no
 * longer holds, and it compiles the rizzdeck of no tool itself. A tool without a push function,
 * or with a push function that fails, keeps the rizzplay it has, and the doctor names the tool
 * and the reason.
 */

/** The functions of rizzler that compile a rizzdeck; rizzstructions uses none of them. */
const COMPILE_FUNCTIONS = ["compileRizzplay", "compileSkill", "compileStandaloneSkills", "loadRizzdeck"]

/** The names that a module of rizzstructions takes from rizzler. */
function rizzlerImports(source: string): string[] {
  const names: string[] = []
  for (const match of source.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"@cmoniq\/cmoniq-rizzler"/g)) {
    for (const name of (match[1] ?? "").split(",")) {
      const plain = name.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]
      if (plain !== "") names.push(plain)
    }
  }
  return names
}

/** The source files of a folder. */
function sourceFiles(folder: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) files.push(...sourceFiles(path))
    else if (entry.name.endsWith(".ts")) files.push(path)
  }
  return files
}

test("the refresh calls the push function of the tool and the tool writes the rizzplay (WF-RIZ-06)", async () => {
  const { env, dir } = machine()
  try {
    const deck = join(dir, "decks", "demo")
    writeDeck(deck, "demo")
    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      demo: { rizzdeck: deck, governedBy: "rizzstructions", pushFunction: pushEntry(dir, "demo") },
    })

    const first = await refresh(env)

    assert.deepEqual(statusOf(first, "demo"), ["pushed"])
    assert.equal(pushCalls(dir, "demo"), 1, "the push function of the tool was not called")
    const file = join(rizzplayStoreDir(env), "demo.json")
    assert.ok(existsSync(file), "the rizzplay of the tool is not in the store")
    const stored = JSON.parse(readFileSync(file, "utf8"))
    assert.equal(stored.tool, "demo")
    assert.equal(stored.surface, "any")
    assert.equal(typeof stored.inputHash, "string")
    assert.equal(stored.rizzplay.skills.length, 1)
    assert.equal(stored.rizzplay.reminders.length, 1)
    assert.equal(stored.rizzplay.conditionalInstructions.length, 1)

    const second = await refresh(env)

    assert.deepEqual(statusOf(second, "demo"), ["fresh"])
    assert.equal(pushCalls(dir, "demo"), 1, "the push function of the tool was called again")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a changed config file calls the push function of the tool once", async () => {
  const { env, dir } = machine()
  try {
    const deck = join(dir, "decks", "demo")
    const configFile = join(dir, "demo-config.json")
    writeDeck(deck, "demo")
    writeFileSync(configFile, JSON.stringify({ features: { demo: true } }), "utf8")
    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      demo: {
        rizzdeck: deck,
        configFiles: [configFile],
        governedBy: "rizzstructions",
        pushFunction: pushEntry(dir, "demo"),
      },
    })

    assert.deepEqual(statusOf(await refresh(env), "demo"), ["pushed"])
    assert.deepEqual(statusOf(await refresh(env), "demo"), ["fresh"])
    assert.equal(pushCalls(dir, "demo"), 1)

    writeFileSync(configFile, JSON.stringify({ features: { demo: false } }), "utf8")

    assert.deepEqual(statusOf(await refresh(env), "demo"), ["pushed"])
    assert.equal(pushCalls(dir, "demo"), 2, "the push function of the tool was not called for the changed config")
    assert.deepEqual(statusOf(await refresh(env), "demo"), ["fresh"])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("every prompt of a stored rizzplay names the file that holds its full form", async () => {
  const { env, dir } = machine()
  try {
    const deck = join(dir, "decks", "demo")
    writeDeck(deck, "demo")
    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      demo: { rizzdeck: deck, governedBy: "rizzstructions", pushFunction: pushEntry(dir, "demo") },
    })
    await refresh(env)

    const prompts = toolPromptsByOwner(env, "claude-code").get("demo") ?? []
    assert.ok(prompts.length > 0)
    for (const { source } of prompts) assert.equal(source, join(rizzplayStoreDir(env), "demo.json"))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a tool without a push function keeps its rizzplay and the doctor names it", async () => {
  const { env, dir } = machine()
  try {
    const deck = join(dir, "decks", "demo")
    writeDeck(deck, "demo")
    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      demo: { rizzdeck: deck, governedBy: "rizzstructions", pushFunction: pushEntry(dir, "demo") },
    })
    await refresh(env)
    const file = join(rizzplayStoreDir(env), "demo.json")
    const before = readFileSync(file, "utf8")

    // The entry of the tool names no push function: nobody but the tool may write the rizzplay.
    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      demo: { rizzdeck: deck, governedBy: "rizzstructions" },
    })
    const results = await refresh(env)

    assert.deepEqual(statusOf(results, "demo"), ["failed"])
    assert.match(reasonOf(results, "demo"), /no push function/)
    assert.equal(readFileSync(file, "utf8"), before, "the rizzplay of the tool did not stay")

    const doctor = await runDoctor({ env })
    const check = doctor.checks.find((entry) => entry.name === "rizzplays:demo")
    assert.ok(check !== undefined, "the doctor names no rizzplay of the tool")
    assert.equal(check.ok, false, "the doctor says that the rizzplay of the tool is in step")
    assert.match(check.detail, /demo/)
    assert.match(check.detail, /no push function/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a push function that fails keeps the rizzplay and the doctor names the reason", async () => {
  const { env, dir } = machine()
  try {
    const deck = join(dir, "decks", "demo")
    const configFile = join(dir, "demo-config.json")
    writeDeck(deck, "demo")
    writeFileSync(configFile, JSON.stringify({ features: { demo: true } }), "utf8")
    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      demo: {
        rizzdeck: deck,
        configFiles: [configFile],
        governedBy: "rizzstructions",
        pushFunction: pushEntry(dir, "demo"),
      },
    })
    await refresh(env)
    const file = join(rizzplayStoreDir(env), "demo.json")
    const before = readFileSync(file, "utf8")

    // The push function of the tool fails now, and a config file changed: the refresh calls the
    // push function, the tool cannot write its rizzplay, and the rizzplay of the tool stays.
    const failing = writeFailingPushModule(dir, "demo")
    writeFileSync(configFile, JSON.stringify({ features: { demo: false } }), "utf8")
    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      demo: {
        rizzdeck: deck,
        configFiles: [configFile],
        governedBy: "rizzstructions",
        pushFunction: { entry: failing, push: "pushRizzplay" },
      },
    })
    const results = await refresh(env)

    assert.deepEqual(statusOf(results, "demo"), ["failed"])
    assert.match(reasonOf(results, "demo"), /cannot write its rizzplay/)
    assert.equal(readFileSync(file, "utf8"), before, "the rizzplay of the tool did not stay")

    const doctor = await runDoctor({ env })
    const check = doctor.checks.find((entry) => entry.name === "rizzplays:demo")
    assert.ok(check !== undefined, "the doctor names no rizzplay of the tool")
    assert.equal(check.ok, false, "the doctor says that the rizzplay of the tool is in step")
    assert.match(check.detail, /demo/)
    assert.match(check.detail, /cannot write its rizzplay/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("no module of rizzstructions compiles a rizzdeck", () => {
  const src = fileURLToPath(new URL("../../src", import.meta.url))
  const files = sourceFiles(src)
  assert.ok(files.length > 0, "the sources of the package are not there")
  for (const file of files) {
    for (const name of rizzlerImports(readFileSync(file, "utf8"))) {
      assert.ok(
        !COMPILE_FUNCTIONS.includes(name),
        `${file} takes ${name} from rizzler: rizzstructions compiles no rizzdeck itself`,
      )
    }
  }
})

test("a tool that is no longer governed loses its files and a tool that governs itself is never touched", async () => {
  const { env, dir } = machine()
  try {
    const deck = join(dir, "decks", "demo")
    const own = join(dir, "decks", "own")
    writeDeck(deck, "demo")
    writeDeck(own, "own")
    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      demo: { rizzdeck: deck, governedBy: "rizzstructions", pushFunction: pushEntry(dir, "demo") },
      own: { rizzdeck: own, governedBy: "self", pushFunction: pushEntry(dir, "own") },
    })

    assert.deepEqual(statusOf(await refresh(env), "demo"), ["pushed"])
    assert.deepEqual(statusOf(await refresh(env), "own"), [])
    assert.ok(!existsSync(join(rizzplayStoreDir(env), "own.json")), "the own tool was written")
    assert.equal(pushCalls(dir, "own"), 0, "the own tool was asked to write its rizzplay")

    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      own: { rizzdeck: own, governedBy: "self", pushFunction: pushEntry(dir, "own") },
    })
    await refresh(env)

    assert.ok(!existsSync(join(rizzplayStoreDir(env), "demo.json")), "the file of the tool stayed")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the refresh drops the recorded native skills that are not on the machine, and only of a governed tool", async () => {
  const { env, dir } = machine()
  try {
    const deck = join(dir, "decks", "demo")
    const own = join(dir, "decks", "own")
    writeDeck(deck, "demo")
    writeDeck(own, "own")
    const present = join(dir, "skills", "use-demo", "SKILL.md")
    mkdirSync(join(dir, "skills", "use-demo"), { recursive: true })
    writeFileSync(present, "# a skill file that is still there\n", "utf8")
    const gone = join(dir, "skills", "use-demo-notes", "SKILL.md")
    const ownGone = join(dir, "skills", "use-own", "SKILL.md")
    // The entry of demo names no governor: rizzstructions governs it because rizzstructions is
    // registered - the case `rizzstructions adopt` never touched.
    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      demo: { rizzdeck: deck, pushFunction: pushEntry(dir, "demo"), nativeSkills: [present, gone] },
      own: { rizzdeck: own, governedBy: "self", pushFunction: pushEntry(dir, "own"), nativeSkills: [ownGone] },
    })

    await refresh(env)

    const tools = JSON.parse(readFileSync(env["CMONIQ_TOOLS_FILE"]!, "utf8")).tools
    assert.deepEqual(tools.demo.nativeSkills, [present], "the record of the governed tool kept a file that is gone")
    assert.ok(existsSync(present), "the refresh deleted a recorded file that is still there")
    assert.deepEqual(tools.own.nativeSkills, [ownGone], "the record of a tool that governs itself was changed")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a deck that reads the surface gets one rizzplay per surface", async () => {
  const { env, dir } = machine()
  try {
    const deck = join(dir, "decks", "demo")
    writeDeck(deck, "demo", true)
    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      demo: { rizzdeck: deck, governedBy: "rizzstructions", pushFunction: pushEntry(dir, "demo") },
    })

    const results = await refresh(env)

    assert.deepEqual(statusOf(results, "demo"), ["pushed", "pushed"])
    assert.ok(existsSync(join(rizzplayStoreDir(env), "demo.tools-cli.json")), "the file of the tools is missing")
    assert.ok(existsSync(join(rizzplayStoreDir(env), "demo.cli.json")), "the file of the cli is missing")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the deck of rattorney is written for both surfaces", async () => {
  const { env, dir } = machine()
  try {
    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      rattorney: {
        rizzdeck: rattorneyDeck(),
        governedBy: "rizzstructions",
        pushFunction: pushEntry(dir, "rattorney"),
      },
    })

    const results = await refresh(env)

    assert.deepEqual(statusOf(results, "rattorney"), ["pushed", "pushed"])
    const stored = JSON.parse(readFileSync(join(rizzplayStoreDir(env), "rattorney.cli.json"), "utf8"))
    assert.equal(stored.tool, "rattorney")
    assert.equal(stored.surface, "cli")
    assert.ok(stored.rizzplay.skills.length > 0, "the rizzplay of rattorney holds no skill")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the registry of the tools names the file of the rizzplay of a governed tool", async () => {
  const { env, dir } = machine()
  try {
    const deck = join(dir, "decks", "demo")
    writeDeck(deck, "demo")
    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      demo: { rizzdeck: deck, governedBy: "rizzstructions", pushFunction: pushEntry(dir, "demo") },
    })

    await refresh(env)

    const record = recordedRizzplay(env, "demo")
    assert.ok(record !== undefined, "the registry names no file of the rizzplay")
    assert.ok(existsSync(record), "the file the registry names is not in the store")
    assert.equal(record, join(rizzplayStoreDir(env), "demo.json"))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the record of the rizzplay follows the store when the deck of the tool changes its surfaces", async () => {
  const { env, dir } = machine()
  try {
    const deck = join(dir, "decks", "demo")
    writeDeck(deck, "demo")
    writeRegistry(env, {
      rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
      demo: { rizzdeck: deck, governedBy: "rizzstructions", pushFunction: pushEntry(dir, "demo") },
    })

    await refresh(env)
    const before = recordedRizzplay(env, "demo")

    // The deck starts to read the surface of the session: the store holds one file per surface
    // now, and the record of the tool names the file that the store serves.
    writeDeck(deck, "demo", true)
    await refresh(env)
    const after = recordedRizzplay(env, "demo")

    assert.notEqual(after, before, "the record names the file that is not there any more")
    assert.ok(after !== undefined && existsSync(after), "the file the record names is not in the store")
    assert.equal(after, join(rizzplayStoreDir(env), "demo.tools-cli.json"))
    assert.ok(
      !existsSync(join(rizzplayStoreDir(env), "demo.json")),
      "the file of the surface the tool no longer serves stayed in the store",
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
