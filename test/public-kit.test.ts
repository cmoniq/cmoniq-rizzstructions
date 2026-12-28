import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { compileRizzplay, compileStandaloneSkills, loadRizzdeck, validateRizzdeck, type RizzdeckContext } from "@cmoniq/cmoniq-rizzler"
import { matchesPromptCondition } from "../src/core/prompt.js"

/**
 * Cold-start verification of the rizzstructions Public Kit (Slice W1-C).
 *
 * Confirms that llms.txt, docs/quickstart.md, standalone Agent Skills, the rizzdeck,
 * package.json files, and examples/minimal-consumer work end-to-end in an isolated sandbox.
 */

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url))
const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..")

interface Sandbox {
  readonly home: string
  readonly env: NodeJS.ProcessEnv
  readonly cleanup: () => void
}

function sandbox(): Sandbox {
  const home = mkdtempSync(join(tmpdir(), "rizz-public-kit-"))
  const config = join(home, ".config")
  mkdirSync(config, { recursive: true })
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? "",
    HOME: home,
    XDG_CONFIG_HOME: config,
    XDG_STATE_HOME: join(home, ".local", "state"),
    CMONIQ_TOOLS_FILE: join(config, "cmoniq", "cmoniq-tools.json"),
  }
  return { home, env, cleanup: () => rmSync(home, { recursive: true, force: true }) }
}

function run(box: Sandbox, args: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env: box.env })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

test("Public Kit layout, links, rizzdeck, and package.json files are consistent", () => {
  const expectedFiles = [
    "llms.txt",
    "docs/quickstart.md",
    "docs/reference.md",
    "skills/install-rizzstructions/SKILL.md",
    "skills/use-rizzstructions/SKILL.md",
    "skills/enrich-an-adopted-skill/SKILL.md",
    "rizzdeck/rizzdeck.json",
    "examples/minimal-consumer/README.md",
    "examples/minimal-consumer/playbook/targets.json",
    "examples/minimal-consumer/playbook/targets/acme-api/AGENTS.md",
  ]
  for (const rel of expectedFiles) {
    assert.ok(existsSync(join(PKG_ROOT, rel)), `missing Public Kit file: ${rel}`)
  }

  // The hand-written part of llms.txt stays compact, and every local Markdown link resolves on disk.
  // readmeerkat owns the generated blocks: they grow with the gains in the brand manifests.
  const llmsText = readFileSync(join(PKG_ROOT, "llms.txt"), "utf8")
  const contentLines = llmsText
    .replace(/<!-- generated: [\s\S]*?<!-- \/generated -->/g, "")
    .split("\n")
    .filter((line) => line.trim().length > 0 && !/^<!--.*-->$/.test(line.trim()))
  assert.ok(contentLines.length <= 13, `the hand-written part of llms.txt should stay concise (got ${contentLines.length} lines)`)
  for (const match of llmsText.matchAll(/\]\(([^)]+)\)/g)) {
    const target = match[1]
    if (/^https?:\/\//.test(target)) continue
    assert.ok(existsSync(join(PKG_ROOT, target)), `broken link in llms.txt: ${target}`)
  }

  // The rizzdeck is the one source of the usage skill: it holds no error and compiles to the
  // committed SKILL.md, so that the two cannot drift apart.
  const deck = loadRizzdeck(join(PKG_ROOT, "rizzdeck"))
  assert.doesNotThrow(() => validateRizzdeck(deck), "the rizzdeck holds no error")
  const context: RizzdeckContext = { config: {}, tools: {}, target: { surface: "cli" } }
  const compiled = compileStandaloneSkills(deck, context)
  const usage = compiled.find((file) => file.skillId === "use-rizzstructions")
  assert.ok(usage !== undefined, "the deck holds the skill use-rizzstructions")
  assert.equal(
    usage.content,
    readFileSync(join(PKG_ROOT, "skills/use-rizzstructions/SKILL.md"), "utf8"),
    "the committed SKILL.md is the compiled output of the deck",
  )

  // The rizzplay carries the prompt that rizzstructions delivers: the brief, the nudge and the
  // trigger that wakes it up.
  const prompt = compileRizzplay(deck, context).skills.find((skill) => skill.id === "use-rizzstructions")
  assert.ok(prompt !== undefined, "the rizzplay holds the prompt use-rizzstructions")
  assert.equal(prompt.priority, "normal")
  assert.ok(prompt.forms.brief.length > 0, "the prompt carries a brief")
  assert.ok(prompt.forms.nudge.length > 0, "the prompt carries a nudge")
  assert.equal(prompt.triggers.length, 2)
  assert.equal(
    prompt.triggers[0].promptMatches,
    "rizzstructions|targets\\.json|project handbook|craft domain|starter pack|instruction injection",
  )
  assert.equal(prompt.triggers[0].pathContains, undefined)
  assert.deepEqual(prompt.triggers[1].pathContains, ["targets.json", "rizzstructions"])
  assert.equal(prompt.triggers[1].promptMatches, undefined)
  assert.equal(
    prompt.triggers.some((t) => matchesPromptCondition(t, { prompt: "configure rizzstructions", env: [] })),
    true,
    "use-rizzstructions must match prompt-only events",
  )
  assert.equal(
    prompt.triggers.some((t) => matchesPromptCondition(t, { prompt: "", path: "02_configs/rizzstructions/targets.json", env: [] })),
    true,
    "use-rizzstructions must match path-only events",
  )

  // package.json publishes skills, rizzdeck, docs, assets, llms.txt, and the minimal example.
  const pkg = JSON.parse(readFileSync(join(PKG_ROOT, "package.json"), "utf8")) as { files: string[] }
  for (const entry of ["skills", "rizzdeck", "llms.txt", "docs", "assets", "examples/minimal-consumer"]) {
    assert.ok(pkg.files.includes(entry), `package.json files missing ${entry}`)
  }
  assert.ok(!pkg.files.includes("rizz"), "package.json files still carry the overlay")
})

test("cold-start init --yes, doctor --json, and minimal consumer targets test --json work end-to-end", () => {
  const box = sandbox()
  try {
    const init = run(box, ["init", "--yes", "--ide", "none", "--json"])
    assert.equal(init.status, 0, `init failed: ${init.stderr}`)
    const initDoc = JSON.parse(init.stdout) as { ok: boolean; playbookDir: string; targetsPath: string }
    assert.equal(initDoc.ok, true)
    assert.ok(existsSync(initDoc.targetsPath))

    const doctor = run(box, ["doctor", "--config", initDoc.playbookDir, "--json"])
    const doctorDoc = JSON.parse(doctor.stdout) as {
      command: string
      checks: { name: string; ok: boolean }[]
    }
    assert.equal(doctorDoc.command, "doctor")
    assert.ok(doctorDoc.checks.length > 0)
    const playbookCheck = doctorDoc.checks.find((c) => c.name === "playbook")
    const registryCheck = doctorDoc.checks.find((c) => c.name === "tools-registry")
    assert.equal(playbookCheck?.ok, true, `playbook check failed: ${doctor.stdout}`)
    assert.equal(registryCheck?.ok, true, `tools-registry check failed: ${doctor.stdout}`)

    const examplePlaybook = join(PKG_ROOT, "examples/minimal-consumer/playbook")
    const validated = run(box, ["validate", "--config", examplePlaybook, "--json"])
    assert.equal(validated.status, 0, `validate failed: ${validated.stderr}`)
    const validateDoc = JSON.parse(validated.stdout) as { ok: boolean }
    assert.equal(validateDoc.ok, true)

    const routed = run(box, [
      "targets",
      "test",
      "--config",
      examplePlaybook,
      "--path",
      "services/acme-api/README.md",
      "--text",
      "update billing endpoint",
      "--json",
    ])
    assert.equal(routed.status, 0, `targets test failed: ${routed.stderr}`)
    const routedDoc = JSON.parse(routed.stdout) as {
      command: string
      develop: string[]
      scores: { id: string; score: number }[]
    }
    assert.equal(routedDoc.command, "targets test")
    assert.equal(routedDoc.scores[0]?.id, "acme-api", `expected acme-api top score: ${routed.stdout}`)
    assert.ok(
      routedDoc.develop.some((entry) => entry.startsWith("acme-api")),
      `expected acme-api in develop scopes: ${routed.stdout}`,
    )
  } finally {
    box.cleanup()
  }
})
