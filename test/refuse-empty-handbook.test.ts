import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { makeOnboardingMachine, type OnboardingMachine } from "./fixtures/onboarding-machine.js"

/** `rizzstructions targets set` replaces the whole handbook, so a document without one must not get through. */

const RULES = { rules: "targets/shop/AGENTS.md", rulesBrief: "Brief rules.", rulesNudge: "Nudge." }
const INSTRUCTION = {
  id: "migrate",
  label: "Migrate",
  on: ["tool.before"],
  trigger: { when: { commandMatches: "migrate" }, followUpAction: "Back up the database." },
  forms: { full: "Back up the database first.", brief: "Back up first.", nudge: "Back up." },
}
const QUOTE = { file: "AGENTS.md", quote: "Never edit the generated client.", path: "src/client/" }
const PLAYBOOK = {
  domains: { craft: { description: "A craft.", rules: "domains/craft/AGENTS.md", rulesBrief: "Brief.", rulesNudge: "Nudge." } },
  skills: { sell: { brief: "Sell.", nudge: "Sell." } },
  targets: { shop: { description: "The shop.", ...RULES, skills: ["sell"], conditionalInstructions: [INSTRUCTION] } },
}

async function withPlaybook(playbook: object, body: (machine: OnboardingMachine, stored: () => string) => Promise<void>): Promise<void> {
  const machine = makeOnboardingMachine()
  try {
    machine.put({ ".config/rizzstructions/targets.json": JSON.stringify(playbook, null, 2) })
    await body(machine, () => readFileSync(join(machine.playbook, "targets.json"), "utf8"))
  } finally {
    machine.cleanup()
  }
}

function setShop(machine: OnboardingMachine, document: unknown) {
  return machine.run(["targets", "set", "shop", "--stdin"], { stdin: JSON.stringify(document) })
}

test("a document that holds no handbook is refused, and the stored handbook stays byte for byte", async () => {
  await withPlaybook(PLAYBOOK, async (machine, stored) => {
    const before = stored()
    for (const [document, fields] of [
      [{}, "none"],
      [{ id: "shop" }, "id"],
      // A handbook inside something else: a wrapper, an entry of the playbook, the whole playbook.
      [{ handbook: PLAYBOOK.targets.shop }, "handbook"],
      [PLAYBOOK.targets, "shop"],
      [{ targets: PLAYBOOK.targets }, "targets"],
      // Fields that only say how a handbook looks, where it belongs and when it comes.
      [{ colour: "accent", env: ["wsl"], match: { repos: ["shop"] } }, "colour, env, match"],
      // Fields of a handbook without content.
      [{ description: " ", skills: [], domains: [], scopes: { develop: {}, use: { match: {} } } }, "description, skills, domains, scopes"],
      // The short forms without the rules that they shorten.
      [{ rulesBrief: "Brief rules.", rulesNudge: "Nudge." }, "rulesBrief, rulesNudge"],
      // Reasons are notes about rule files; no agent gets them.
      [{ ruleFiles: [{ file: "AGENTS.md", reason: "Holds no rule for a command or a file." }] }, "ruleFiles"],
    ] as const) {
      const { status, stdout, stderr } = await setShop(machine, document)
      const shown = JSON.stringify(document).slice(0, 80)
      assert.equal(status, 2, `${shown}: ${stderr}`)
      assert.equal(stdout, "", shown)
      assert.equal(stored(), before, shown)
      assert.ok(stderr.includes('REFUSED: the project handbook "shop" was not written: the document holds no handbook.'), stderr)
      assert.ok(stderr.includes(`The fields of the document: ${fields}\n`), stderr)
      assert.ok(stderr.includes("The way out: rizzstructions targets set shop --stdin with the whole handbook"), stderr)
    }
  })
})

test("a document with any part of a handbook is written", async () => {
  await withPlaybook(PLAYBOOK, async (machine, stored) => {
    for (const document of [
      { description: "The shop." },
      RULES,
      { skills: ["sell"] },
      { conditionalInstructions: [INSTRUCTION] },
      { mcpServers: ["shop-search"] },
      { domains: ["craft"] },
      { scopes: { develop: RULES } },
      { scopes: { use: RULES } },
      { ruleFiles: [QUOTE] },
    ]) {
      const { status, stderr } = await setShop(machine, document)
      assert.equal(status, 0, `${JSON.stringify(document)}: ${stderr}`)
      const { ruleFiles, ...fields } = document as Record<string, unknown>
      const written = JSON.parse(stored()).targets.shop
      assert.deepEqual(ruleFiles ? written.conditionalInstructions.length : written, ruleFiles ? 1 : fields)
    }
  })
})

test("the refusal offers the removal of a stored handbook, and the command that it names removes it", async () => {
  await withPlaybook(PLAYBOOK, async (machine, stored) => {
    const removal = /To delete the stored handbook: rizzstructions (.+)/
    const command = removal.exec((await setShop(machine, {})).stderr)?.[1]
    assert.ok(command, "the refusal names the command")
    assert.equal((await machine.run(command.split(" "))).status, 0)
    assert.deepEqual(JSON.parse(stored()).targets, {})
    assert.doesNotMatch((await setShop(machine, {})).stderr, removal, "nothing is stored any more")
  })
})

test("the refusal of one field asks for the whole document, because that field alone would replace the handbook", async () => {
  await withPlaybook(PLAYBOOK, async (machine, stored) => {
    const before = stored()
    for (const field of ["colour", "name", "description", "skills", "mcpServers"]) {
      const { status, stderr } = await setShop(machine, { ...PLAYBOOK.targets.shop, [field]: 5 })
      assert.equal(status, 2, stderr)
      assert.equal(stored(), before)
      assert.match(stderr, new RegExp(`its ${field}`))
      assert.match(stderr, /The way out: .*rizzstructions targets set shop --stdin with the whole document again\./)
    }
  })
})
