import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { pairingsOf } from "../src/rizzplays/tool-pairings.js"
import { VERIFIED_PAIRINGS } from "../src/rizzplays/verified-pairings.js"
import { startRizzstructionsUiServer } from "../src/ui/server.js"
import { machine, writeRegistry } from "./rizzplays-test-machine.js"

/** The verified pairings of the Cmoniq tools: the shipped list, its generator and the tab "Rizzdecks". */

const PACKAGE = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const GENERATOR = join(PACKAGE, "scripts", "generate_verified_pairings.mjs")
const BRANDS = resolve(PACKAGE, "../lib/cmoniq-brands")

const run = (...args: string[]) => spawnSync(process.execPath, [GENERATOR, ...args], { encoding: "utf8" })

test("a pairing that both tools name has both directions and both gains, any other has one (WF-RIZ-02)", () => {
  const list = [
    { from: "alpha", to: "beta", gain: "alpha gains" },
    { from: "beta", to: "alpha", gain: "beta gains" },
    { from: "gamma", to: "alpha", gain: "gamma gains" },
  ]
  assert.deepEqual(pairingsOf("alpha", list), [
    { tool: "beta", direction: "both", gains: [{ from: "alpha", gain: "alpha gains" }, { from: "beta", gain: "beta gains" }] },
    { tool: "gamma", direction: "from", gains: [{ from: "gamma", gain: "gamma gains" }] },
  ])
  assert.deepEqual(pairingsOf("gamma", list), [{ tool: "alpha", direction: "to", gains: [{ from: "gamma", gain: "gamma gains" }] }])
  assert.deepEqual(pairingsOf("delta", list), [])
})

test("the studio reports the shipped pairings of every tool", async () => {
  const { env, dir } = machine()
  const [first] = VERIFIED_PAIRINGS
  assert.ok(first, "the shipped list is empty")
  writeRegistry(env, { [first.from]: {}, [first.to]: {}, unpaired: {} })
  const studio = await startRizzstructionsUiServer({ configDir: env["RIZZSTRUCTIONS_CONFIG_DIR"]!, port: 0, env, historyDir: join(dir, "history") })
  try {
    const { tools } = (await (await fetch(`${studio.url}/api/rizzdecks`)).json()) as { tools: { tool: string; pairings: unknown }[] }
    const shown = Object.fromEntries(tools.map(({ tool, pairings }) => [tool, pairings]))
    for (const tool of [first.from, first.to]) assert.deepEqual(shown[tool], pairingsOf(tool, VERIFIED_PAIRINGS))
    assert.deepEqual(shown["unpaired"], [])
  } finally {
    await studio.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the generator writes the list from the brand files, and its check refuses an outdated or missing list", () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-pairings-"))
  try {
    const brands = join(dir, "brands")
    const out = join(dir, "list.ts")
    mkdirSync(brands)
    const brand = (tool: string, companions?: unknown[]) => writeFileSync(join(brands, `${tool}.json`), JSON.stringify({ companions }))
    brand("beta", [{ tool: "alpha", gain: 'a "quoted" gain', detail: "left out" }])
    brand("alpha")
    // A shared gain adds the pairs that no brand file names, and never replaces the gain of a brand file.
    writeFileSync(join(brands, "delta.json"), JSON.stringify({ sharedGains: [{ providers: ["alpha"], tools: ["beta", "gamma"], gain: "shared" }] }))
    const args = ["--brands", brands, "--out", out]
    assert.equal(run(...args, "--check").status, 1)
    assert.equal(run(...args).status, 0)
    assert.match(readFileSync(out, "utf8"), /from: "beta", to: "alpha", gain: "a \\"quoted\\" gain"/)
    assert.match(readFileSync(out, "utf8"), /from: "gamma", to: "alpha", gain: "shared"/)
    assert.doesNotMatch(readFileSync(out, "utf8"), /from: "beta", to: "alpha", gain: "shared"/)
    assert.equal(run(...args, "--check").status, 0)
    brand("alpha", [{ tool: "beta", gain: "new" }])
    const refused = run(...args, "--check")
    assert.equal(refused.status, 1)
    assert.match(refused.stderr, /outdated[\s\S]*generate_verified_pairings\.mjs/)
    // A brand file without a gain is a fault of the source, not an empty pairing.
    brand("alpha", [{ tool: "beta" }])
    assert.notEqual(run(...args).status, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the shipped list matches the brand files", { skip: existsSync(BRANDS) ? false : "the brand files are only in the workspace" }, () => {
  const { status, stderr } = run("--check")
  assert.equal(status, 0, stderr)
})
