import assert from "node:assert/strict"
import { join } from "node:path"
import test from "node:test"
import { shellQuote } from "../src/onboard/shell-quote.js"
import { makeOnboardingMachine, type OnboardingMachine, type RuleFileEntry } from "./fixtures/onboarding-machine.js"

/** The open steps of the possible places of a rule (`SRQ-RIZ-104`). */

interface Checked {
  readonly openSteps: readonly { readonly step: string; readonly summary: string; readonly cause: string; readonly next: string }[]
}

const SCHEMA_RULE = "Never edit `db/schema.sql` by hand."
const MIGRATION_RULE = "Write a file in `db/migrations/` for every change of a table."
const SHOP: Readonly<Record<string, string>> = {
  "src/shop/.git/": "",
  "src/shop/db/schema.sql": "",
  "src/shop/db/migrations/1.sql": "",
  "src/shop/docs/index.md": "",
  "src/shop/AGENTS.md": `# Shop\n\n## Database\n\n- ${MIGRATION_RULE}\n- ${SCHEMA_RULE}\n\n## Texts\n\nThe start is \`docs/index.md\`.\n`,
  "src/shop/CONTRIBUTING.md": "# Contributing\n\nThe tables stand in `db/schema.sql`.\n",
  "src/shop/templates/AGENTS.md": "# Template\n\nLook at `db/schema.sql`.\n",
}

const reason = "It says where something lies."
const MIGRATION: RuleFileEntry = { file: "AGENTS.md", quote: MIGRATION_RULE, path: "db/migrations/" }
const SCHEMA: RuleFileEntry = { file: "AGENTS.md", quote: SCHEMA_RULE, path: "db/schema.sql" }
const TEXTS: RuleFileEntry = { file: "AGENTS.md", section: "Texts", reason }
const CONTRIBUTING: RuleFileEntry = { file: "CONTRIBUTING.md", section: "Contributing", reason }
const TEMPLATES: RuleFileEntry = { file: "templates/", reason: "They are examples for other projects." }
const COMMANDS: readonly RuleFileEntry[] = [
  { command: "git commit", reason: "No rule speaks about a commit." },
  { command: " git  push ", reason: "No rule speaks about a push." },
]
/** Every section has an answer, and one rule of the first section is left out. */
const ONE_LEFT_OUT = [MIGRATION, TEXTS, CONTRIBUTING, TEMPLATES, ...COMMANDS]

const at = (place: string) => `No rule shows up at "${place}".`
const atCommand = (command: string) => `No rule shows up at the command "${command}".`

async function withShop(body: (machine: OnboardingMachine, dir: string) => Promise<void>): Promise<void> {
  const machine = makeOnboardingMachine()
  try {
    machine.put(SHOP)
    assert.equal((await machine.run(["init", "--yes"])).status, 0)
    await body(machine, join(machine.home, "src", "shop"))
  } finally {
    machine.cleanup()
  }
}

async function writeHandbook(machine: OnboardingMachine, dir: string, ruleFiles: readonly RuleFileEntry[], more: object = {}): Promise<void> {
  const document = { description: "The shop.", match: { paths: [dir] }, ruleFiles, ...more }
  const written = await machine.run(["targets", "set", "shop", "--stdin"], { stdin: JSON.stringify(document) })
  assert.equal(written.status, 0, written.stdout + written.stderr)
}

/** The open steps of the directory; the exit code has to say whether there are any. */
async function check(machine: OnboardingMachine, dir: string): Promise<Checked["openSteps"]> {
  const answer = await machine.run(["onboard", dir, "--check", "--json"])
  const { openSteps } = JSON.parse(answer.stdout) as Checked
  assert.equal(answer.status, openSteps.length === 0 ? 0 : 1, answer.stdout + answer.stderr)
  return openSteps
}

const summariesOf = (steps: Checked["openSteps"]) => steps.map(({ step, summary }) => [step, summary])

test("a rule that is left out of an answered section shows up as its place, once every section has an answer (WF-RIZ-07)", async () => {
  await withShop(async (machine, dir) => {
    await writeHandbook(machine, dir, [MIGRATION, TEXTS, TEMPLATES])
    assert.deepEqual(summariesOf(await check(machine, dir)), [["section", 'The section "Contributing" of "CONTRIBUTING.md" has neither a quote nor a reason.']])
    await writeHandbook(machine, dir, ONE_LEFT_OUT)
    assert.deepEqual(summariesOf(await check(machine, dir)), [["place", at("db/schema.sql")]])
    // A quote in other words than the file is a fault of its own and hides no place.
    await writeHandbook(machine, dir, [...ONE_LEFT_OUT, { file: "AGENTS.md", quote: "Leave the schema alone.", path: "docs/other.md" }])
    assert.deepEqual(summariesOf(await check(machine, dir)), [["quote", 'The quote "Leave the schema alone." does not occur in "AGENTS.md".'], ["place", at("db/schema.sql")]])
    await writeHandbook(machine, dir, [...ONE_LEFT_OUT, SCHEMA])
    assert.deepEqual(await check(machine, dir), [])
  })
})

test("a place is answered by a quote that arrives there, by a reason of its own, or by a reason for each section that names it", async () => {
  await withShop(async (machine, dir) => {
    const quote = (place: object) => ({ file: "AGENTS.md", quote: SCHEMA_RULE, ...place })
    const databaseReason: RuleFileEntry = { file: "AGENTS.md", section: "Database", reason }
    for (const [name, ruleFiles, places] of [
      ["a quote at the file", [...ONE_LEFT_OUT, quote({ path: "db/schema.sql" })], []],
      ["a quote at the folder of the file", [...ONE_LEFT_OUT, quote({ path: "db/" })], []],
      ["a quote at another file", [...ONE_LEFT_OUT, quote({ path: "db/tables.sql" })], [at("db/schema.sql")]],
      ["a quote at a command", [...ONE_LEFT_OUT, quote({ command: "npm run migrate" })], [at("db/schema.sql")]],
      ["a quote at a text", [...ONE_LEFT_OUT, quote({ text: "ALTER TABLE" })], [at("db/schema.sql")]],
      ["a quote at one file of a folder", [SCHEMA, quote({ path: "db/migrations/1.sql" }), TEXTS, CONTRIBUTING, TEMPLATES, ...COMMANDS], [at("db/migrations/")]],
      ["a reason for the file", [...ONE_LEFT_OUT, { path: "./db/schema.sql", reason }], []],
      ["a reason for the folder of the file", [...ONE_LEFT_OUT, { path: "db/", reason }], [at("db/schema.sql")]],
      ["a reason for a folder without its last slash", [SCHEMA, { path: "db/migrations", reason }, TEXTS, CONTRIBUTING, TEMPLATES, ...COMMANDS], []],
      ["a reason for every section, also through a folder", [databaseReason, TEXTS, CONTRIBUTING, TEMPLATES, ...COMMANDS], []],
      ["a reason that names a section with its signs", [databaseReason, TEXTS, { ...CONTRIBUTING, section: "# Contributing" }, TEMPLATES, ...COMMANDS], []],
      ["a reason for every section and none for a command", [databaseReason, TEXTS, CONTRIBUTING, TEMPLATES, COMMANDS[0]!], [atCommand("git push")]],
      ["a quote at a command and none at the other", [...ONE_LEFT_OUT.slice(0, 4), SCHEMA, quote({ command: "git push" })], [atCommand("git commit")]],
      ["a quote at a longer command", [...ONE_LEFT_OUT.slice(0, 5), SCHEMA, quote({ command: "git push --force" })], [atCommand("git push")]],
    ] as const satisfies readonly (readonly [string, readonly RuleFileEntry[], readonly string[]])[]) {
      await writeHandbook(machine, dir, ruleFiles)
      assert.deepEqual((await check(machine, dir)).map(({ summary }) => summary), places, name)
    }
  })
})

test("only a rule of the project that can arrive answers a place", async () => {
  await withShop(async (machine, dir) => {
    const instruction = {
      id: "schema",
      label: "The schema",
      on: ["tool.before"],
      trigger: { when: { namesPath: ["db/schema.sql"] }, followUpAction: "Read it." },
      example: { path: "db/schema.sql" },
      forms: { full: SCHEMA_RULE, brief: SCHEMA_RULE, nudge: SCHEMA_RULE },
    }
    for (const [name, conditionalInstructions, open] of [
      ["a quote", [{ ...instruction, quotedFrom: "AGENTS.md" }], []],
      ["an instruction that quotes no file", [instruction], [at("db/schema.sql")]],
      ["a quote that is switched off", [{ ...instruction, quotedFrom: "AGENTS.md", enabled: false }], [at("db/schema.sql")]],
      // The shop lies in a folder "src", and `namesPath` never sees the folders above the project.
      ["a quote at the name of a folder above the project", [{ ...instruction, quotedFrom: "AGENTS.md", trigger: { ...instruction.trigger, when: { namesPath: ["src/"] } }, example: { path: "src/a.ts" } }], [at("db/schema.sql")]],
    ] as const) {
      await writeHandbook(machine, dir, ONE_LEFT_OUT, { conditionalInstructions })
      assert.deepEqual((await check(machine, dir)).map(({ summary }) => summary), open, name)
    }
  })
})

test("the step names every section that names the place, and both answers with the place filled in", async () => {
  await withShop(async (machine, dir) => {
    machine.put({ "src/shop/.cursorrules": "Look at `docs/index.md` and `docs/`.\n", "src/shop/GEMINI.md": "# Gemini\n\n`db/schema.sql` and `db/`\n" })
    const gemini: RuleFileEntry = { file: "GEMINI.md", quote: "`db/schema.sql` and `db/`", path: "web/index.ts" }
    const cursor: RuleFileEntry = { file: ".cursorrules", quote: "Look at `docs/index.md` and `docs/`.", path: "web/index.ts" }
    await writeHandbook(machine, dir, [MIGRATION, TEXTS, CONTRIBUTING, TEMPLATES, gemini, cursor, COMMANDS[0]!])
    const steps = await check(machine, dir)
    const written = `give the whole document to rizzstructions targets set shop --stdin, which replaces the handbook; the present one is under "shop" in ${join(machine.playbook, "targets.json")}`
    const answers = (place: string) => `add to "ruleFiles" the rule that belongs there, with ${place}, or { ${place}, "reason": "<why no rule belongs there>" }; ${written}`
    assert.deepEqual(Object.fromEntries(steps.map(({ summary, cause }) => [summary, cause])), {
      [at("docs/index.md")]: `the rule file ".cursorrules" and the section "Texts" of "AGENTS.md" name this file; read these sections again and ${answers('"path": "docs/index.md"')}`,
      [at("docs/")]: `the rule file ".cursorrules" names this folder; read the rule file again and ${answers('"path": "docs/"')}`,
      [at("db/schema.sql")]:
        `the section "Database" of "AGENTS.md", the section "Contributing" of "CONTRIBUTING.md", the section "Gemini" of "GEMINI.md" and the section "Template" of "templates/AGENTS.md" name this file; read these sections again and ${answers('"path": "db/schema.sql"')}`,
      [at("db/")]: `the section "Gemini" of "GEMINI.md" names this folder; read the section again and ${answers('"path": "db/"')}`,
      [atCommand("git push")]: `no section names this command; ${answers('"command": "git push"')}`,
    })
    for (const { step, next } of steps) assert.deepEqual([step, next], ["place", `rizzstructions onboard ${shellQuote(dir)} --check`])
    const { status, stdout } = await machine.run(["onboard", dir, "--check"])
    assert.equal(status, 1)
    for (const { summary, cause } of steps) assert.ok(stdout.includes(summary) && stdout.includes(cause), stdout)
    // A quote at a folder holds for the folder and for the files in it.
    await writeHandbook(machine, dir, [MIGRATION, TEXTS, CONTRIBUTING, TEMPLATES, { ...gemini, path: "db/" }, cursor, ...COMMANDS])
    assert.deepEqual(summariesOf(await check(machine, dir)), [["place", at("docs/index.md")], ["place", at("docs/")]])
  })
})

test("a folder without a handbook of its own names its places from the folder of the handbook", async () => {
  await withShop(async (machine, dir) => {
    machine.put({ "src/shop/web/AGENTS.md": "# Web\n\nThe pages lie in `pages/`. Never edit `dist/`.\n", "src/shop/web/pages/a.ts": "", "src/shop/web/dist/a.js": "" })
    const web = join(dir, "web")
    const dist: RuleFileEntry = { file: "web/AGENTS.md", quote: "Never edit `dist/`.", path: "web/dist/" }
    await writeHandbook(machine, dir, [...ONE_LEFT_OUT, SCHEMA, dist])
    for (const place of [dir, web]) {
      const steps = await check(machine, place)
      assert.deepEqual(summariesOf(steps), [["place", at("web/pages/")]], place)
      assert.match(steps[0]!.cause, /^the section "Web" of "web\/AGENTS\.md" names this folder; /)
    }
    await writeHandbook(machine, dir, [...ONE_LEFT_OUT, SCHEMA, dist, { path: "web/pages/", reason }])
    for (const place of [dir, web]) assert.deepEqual(await check(machine, place), [], place)
  })
})
