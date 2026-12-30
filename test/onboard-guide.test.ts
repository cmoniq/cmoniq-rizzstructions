import assert from "node:assert/strict"
import { join } from "node:path"
import test from "node:test"
import { makeOnboardingMachine, readJson, type OnboardingGuide, type OnboardingMachine } from "./fixtures/onboarding-machine.js"

/** The printed guide of `rizzstructions onboard` and its JSON report (`SRQ-RIZ-077`, `SRQ-RIZ-097`). */

interface GuideReport extends OnboardingGuide {
  readonly authoringRules: readonly string[]
}

const RULE_WITH_TWO_PLACES = "You must run `make lint` after every change of `docs/api.md`."
const RULES_OF_ONE_PLACE = ["You must run the linter before you push.", "Never push to the main branch."] as const
const RULE_WITHOUT_PLACE = "Never rewrite the history of a shared branch."
const RULES = [RULE_WITH_TWO_PLACES, ...RULES_OF_ONE_PLACE, RULE_WITHOUT_PLACE]

async function withGuidedTool(body: (machine: OnboardingMachine, dir: string) => Promise<void>): Promise<void> {
  const machine = makeOnboardingMachine()
  try {
    machine.put({
      "tool/go.mod": "module example.com/tool\n",
      "tool/cmd/main.go": "package main\n",
      "tool/docs/api.md": "# API\n",
      "tool/CONTRIBUTING.md": `# Contributing\n\n${RULES.map((rule) => `- ${rule}\n`).join("")}`,
    })
    assert.equal((await machine.run(["init", "--yes", "--ide", "none"])).status, 0)
    await body(machine, join(machine.home, "tool"))
  } finally {
    machine.cleanup()
  }
}

/** The part of the printed guide from the line that begins with `start` up to the next line that begins with `end`. */
function cutPart(guide: string, start: string, end: string): string[] {
  const lines = guide.split("\n")
  const from = lines.findIndex((line) => line.startsWith(start))
  const to = lines.findIndex((line, index) => index > from && line.startsWith(end))
  assert.ok(from >= 0 && to > from, `${start} … ${end}`)
  return lines.slice(from + 1, to)
}

test("the JSON report holds the writing rules of the printed guide, for a project with code and for one without", async () => {
  await withGuidedTool(async (machine, dir) => {
    machine.put({ "notes/monday.md": "# Monday\n" })
    const reports = []
    for (const directory of [dir, join(machine.home, "notes")]) {
      const { stdout } = await machine.run(["onboard", directory])
      const { authoringRules } = await readJson<GuideReport>(machine, ["onboard", directory])
      assert.ok(authoringRules.length > 0)
      assert.deepEqual(cutPart(stdout, "## 2. Authoring Rules", "## 3.").filter((line) => line !== ""), authoringRules.map((rule) => `- ${rule}`))
      reports.push(authoringRules)
    }
    assert.notDeepEqual(reports[0], reports[1], "the rules follow the kind of the project")
  })
})

test("the printed guide lists the rules of the project once, and its handbook names their file", async () => {
  await withGuidedTool(async (machine, dir) => {
    const { stdout } = await machine.run(["onboard", dir])
    const listed = cutPart(stdout, "## Rules of the project", "## ")
    for (const rule of RULES) assert.ok(listed.includes(`- ${rule}`), rule)
    assert.equal(stdout.split(RULE_WITHOUT_PLACE).length - 1, 1)

    const { templates } = await readJson<OnboardingGuide>(machine, ["onboard", dir])
    assert.equal(cutPart(stdout, "```markdown", "```").join("\n"), templates.rulesMarkdown.trimEnd())
    assert.match(templates.rulesMarkdown, /^- Rule files: `CONTRIBUTING\.md`\. Before the first change, read every one/m)
  })
})

test("the guide offers a written text and the commands of git as the places of a rule only in a git repository", async () => {
  await withGuidedTool(async (machine, dir) => {
    const readStep = async (places: string) => cutPart((await machine.run(["onboard", dir])).stdout, `### Step 3c — Choose the rules that belong to ${places}`, "### Step 3d")
    const without = await readStep("a command or a path")
    assert.ok(!without.some((line) => line.includes("`text`")), without.join("\n"))
    assert.ok(without.some((line) => line.includes('"<why none of its rules belongs to a command or a path>"')))
    const askedWithout = "- Once every section has its answer, `onboard --check` asks about each file and folder that the rule files name when no rule shows up there."
    const answer = 'Read the sections that it names again. Then add the rule, or `{ "path": "<the file or folder>", "reason": "<why no rule belongs there>" }`'
    assert.ok(without.includes(`${askedWithout} ${answer}.`), without.join("\n"))
    assert.ok(!without.some((line) => line.includes("commits")), without.join("\n"))

    machine.put({ "tool/.git/": "" })
    const inRepository = await readStep("a command, a path or a text")
    assert.ok(inRepository.includes("- A rule about what an agent writes gets the field `text`: characters that stand in every forbidden line and in no allowed one. A text that is forbidden only in one folder gets the folder as `path` instead."))
    assert.ok(inRepository.some((line) => line.includes('"<why none of its rules belongs to a command, a path or a text>"')))
    const askedInRepository = "- Once every section has its answer, `onboard --check` asks about each file and folder that the rule files name, and about commands such as `git push`, when no rule shows up there."
    assert.ok(inRepository.includes(`${askedInRepository} ${answer}; for a command, write \`"command"\` in place of \`"path"\`.`), inRepository.join("\n"))
    const askedForStep = "- A rule belongs to one step of the work, such as running a command or writing a text. `onboard --check` asks for that step when the rule would have shown up at many of the last commits."
    assert.ok(inRepository.includes(`${askedForStep} Give the rule the \`command\`, the \`path\` or the \`text\` of the step, or keep its place and add \`"reason": "<why every change there needs the rule>"\`.`), inRepository.join("\n"))
  })
})

test("the guide lets the agent choose the rules, with the entries that targets set takes", async () => {
  await withGuidedTool(async (machine, dir) => {
    machine.put({ "tool/api/AGENTS.md": "# API\n\nNever log a customer.\n", "notes/monday.md": "# Monday\n" })
    const { stdout } = await machine.run(["onboard", dir])
    const step = cutPart(stdout, "### Step 3c", "### Step 3d")
    for (const file of ["CONTRIBUTING.md", "api/AGENTS.md"]) assert.ok(step.includes(`- \`${file}\`: nothing in the project handbook yet`), file)
    assert.ok(step.includes("These are the rules of the project itself, so take them over without asking the developer."))
    assert.ok(step.some((line) => line.includes("Give every section of a rule file an answer: one or more quotes, or a reason.")))
    assert.ok(step.some((line) => line.includes("A place can hold several rules.")))
    assert.match(stdout, /offer the developer a permission prompt/)

    const { templates } = await readJson<OnboardingGuide>(machine, ["onboard", dir])
    assert.ok(cutPart(stdout, "### Step 3d", "## 4.").includes('  "ruleFiles": ['))
    // The entries of the template are examples: the command refuses them until the agent has filled them in.
    assert.deepEqual(templates.targetDocument.ruleFiles?.map(({ file }) => file), ["CONTRIBUTING.md", "CONTRIBUTING.md"])
    const untouched = await machine.run(["targets", "set", "tool", "--stdin"], { stdin: JSON.stringify(templates.targetDocument) })
    assert.equal(untouched.status, 2)
    assert.match(untouched.stderr, /2 of 2 entries in "ruleFiles" cannot be used/)

    // A directory without rule files gets no word about them.
    const plain = await machine.run(["onboard", join(machine.home, "notes")])
    assert.doesNotMatch(plain.stdout, /ruleFiles|Step 3d|permission prompt/)
  })
})

test("SRQ-RIZ-077: authoring rules clarify soft AGENTS.md size targets and exact downstream message byte ceilings", async () => {
  await withGuidedTool(async (machine, dir) => {
    machine.put({ "notes/monday.md": "# Monday\n" })
    for (const directory of [dir, join(machine.home, "notes")]) {
      const { authoringRules } = await readJson<GuideReport>(machine, ["onboard", directory])
      const sizeRule = authoringRules.find((rule) => rule.includes("AGENTS.md") && /5 KB/i.test(rule))
      assert.ok(sizeRule, `expected AGENTS.md size guidance rule in: ${JSON.stringify(authoringRules)}`)
      assert.match(sizeRule, /soft target/i, "must clearly state that 3–5 KB / <= 5 KB is a soft target")
      assert.match(sizeRule, /not a hard/i, "must clarify it is not a hard validation ceiling")
      assert.doesNotMatch(sizeRule, /\bat most \*\*5 KB\*\*/i, "must not contradict soft-target wording with 'at most 5 KB'")
      assert.match(sizeRule, /7,500 bytes/, "must state the exact downstream prompt delivery ceiling")
      assert.match(sizeRule, /9,500 bytes/, "must state the exact downstream tool-call delivery ceiling")
    }
  })
})
