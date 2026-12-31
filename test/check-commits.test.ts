import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import test from "node:test"
import { shellQuote } from "../src/onboard/shell-quote.js"
import { makeOnboardingMachine, type OnboardingMachine, type RuleFileEntry } from "./fixtures/onboarding-machine.js"
import { GitProject, type ImportedCommit } from "./git-project.js"

/** The open steps of the rules that would have shown up at many of the last commits (`SRQ-RIZ-106`). */

interface Checked {
  readonly openSteps: readonly { readonly step: string; readonly summary: string; readonly cause: string; readonly next: string }[]
}

const RUBY = "Never use the system Ruby."
const SPELLING = "Use UK spelling."
const UNWRAP = "Never write `.unwrap()`."
const RULES = `# Shop\n\n## Running Commands\n\n- ${RUBY}\n\n## Code\n\n- ${SPELLING}\n- ${UNWRAP}\n`
const reason = "Every change there can add a text."
const COMMANDS: readonly RuleFileEntry[] = [
  { command: "git commit", reason: "No rule speaks about a commit." },
  { command: "git push", reason: "No rule speaks about a push." },
]

const rule = (quote: string, place: object): RuleFileEntry => ({ file: "AGENTS.md", quote, ...place })
/** The numbers from 1 to `last`. */
const upTo = (last: number) => Array.from({ length: last }, (_, index) => index + 1)
/** Commits that each change one file in the folder. */
const changesIn = (folder: string, count: number): ImportedCommit[] => upTo(count).map((n) => ({ files: { [`${folder}/a.ts`]: `${n}\n` } }))

/** A repository with this history; the rule file stands in the folder of the project. */
async function withHistory(
  history: readonly ImportedCommit[],
  body: (machine: OnboardingMachine, dir: string, project: GitProject) => Promise<void>,
  folder = "",
): Promise<void> {
  const machine = makeOnboardingMachine()
  const project = GitProject.create({})
  try {
    if (history.length > 0) project.importHistory(history)
    const dir = join(project.dir, folder)
    project.write(join(folder, "AGENTS.md"), RULES)
    assert.equal((await machine.run(["init", "--yes"])).status, 0)
    await body(machine, dir, project)
  } finally {
    project.remove()
    machine.cleanup()
  }
}

async function writeHandbook(machine: OnboardingMachine, dir: string, ruleFiles: readonly RuleFileEntry[], id = "shop"): Promise<void> {
  const document = { description: "The shop.", match: { paths: [dir] }, ruleFiles }
  const written = await machine.run(["targets", "set", id, "--stdin"], { stdin: JSON.stringify(document) })
  assert.equal(written.status, 0, written.stdout + written.stderr)
}

/** The answer of the check; the exit code has to say whether a step is open. */
async function check(machine: OnboardingMachine, dir: string, env: NodeJS.ProcessEnv = {}) {
  const answer = await machine.run(["onboard", dir, "--check", "--json"], { env })
  const { openSteps } = JSON.parse(answer.stdout) as Checked
  assert.equal(answer.status, openSteps.length === 0 ? 0 : 1, answer.stdout + answer.stderr)
  return { openSteps, asked: openSteps.filter(({ step }) => step === "commits"), stderr: answer.stderr }
}

/** The number of matching commits, the number of commits that were read, and the place of the rule. */
const numbersOf = (steps: Checked["openSteps"]) =>
  steps.map(({ summary }) => / at (\d+) of the last (\d+) commits.* at (?:the text )?"([^"]+)"\.$/s.exec(summary)?.slice(1).join(" ") ?? summary)

/**
 * The last 100 commits are 99 numbered ones and the one of a side branch; 20 older ones lie before them.
 * The merge on top is no commit of its own: it repeats changes and would lift three places to 20.
 */
const LONG_HISTORY: readonly ImportedCommit[] = [
  ...upTo(20).map((n) => ({ files: { "src/old/a.ts": `${n}\n`, "src/window/a.ts": `${n}\n`, [`drafts/${n}.md`]: "A draft.\n" } })),
  ...upTo(99).map((n) => ({
    files: {
      [`notes/${n}.md`]: "A note.\n",
      // Every commit replaces the line with the text by another one, so their number in the file stays the same.
      ...(n <= 20 ? { "src/twenty/a.ts": `new ${n}\n`, "src/lines.ts": `const a = read(${n}).unwrap()\n` } : {}),
      ...(n <= 19 ? { "src/window/a.ts": `new ${n}\n`, "src/nineteen/a.ts": `${n}\n`, "src/todo.ts": `// TODO(${n})\n` } : {}),
      // A file that moves is added at its new place. A submodule that moves to another commit changes no file.
      ...(n <= 20 ? { [`src/moved/${n - 1}.md`]: null, [`src/moved/${n}.md`]: "The same text.\n", "vendor/lib": { submodule: `${n}`.padStart(40, "0") } } : {}),
      // Neither a deleted file nor a deleted line brings a rule.
      ...(n <= 20 ? { [`drafts/${n}.md`]: null } : {}),
      ...(n === 20 ? { "src/nineteen/a.ts": null, "src/todo.ts": "// done\n" } : {}),
    },
  })),
  { files: { "side/a.md": "A side.\n" }, branch: "side", from: "main" },
  { files: { "src/window/a.ts": "merged\n", "src/nineteen/a.ts": "merged\n", "src/todo.ts": "// TODO(merged)\n" }, merges: "side" },
  { files: { "src/nineteen/a.ts": "not merged\n" }, branch: "other", from: "main" },
]

test("a rule with 20 matching commits gets the question, and one with 19 gets none (WF-RIZ-07)", async () => {
  await withHistory(LONG_HISTORY, async (machine, dir) => {
    await writeHandbook(machine, dir, [
      rule(SPELLING, { path: "src/twenty/" }),
      rule(SPELLING, { path: "src/twenty/a.ts" }),
      rule(SPELLING, { path: "src/nineteen/" }),
      rule(SPELLING, { path: "src/window/" }),
      rule(SPELLING, { path: "src/old/" }),
      rule(SPELLING, { path: "src/moved/" }),
      rule(SPELLING, { path: "vendor/" }),
      rule(SPELLING, { path: "drafts/" }),
      rule(UNWRAP, { text: ".unwrap()" }),
      rule(UNWRAP, { text: "TODO(" }),
      rule(UNWRAP, { text: "Subproject" }),
      rule(SPELLING, { path: "notes/" }),
      rule(RUBY, { command: "ruby" }),
    ])
    const { asked, stderr } = await check(machine, dir)
    assert.deepEqual(numbersOf(asked), ["20 100 src/twenty/", "20 100 src/twenty/a.ts", "20 100 src/moved/", "20 100 .unwrap()", "99 100 notes/"])
    assert.doesNotMatch(stderr, /WARNING/)
  })
})

test("the open step names the commits, the files and the section of the rule, and both ways to answer", async () => {
  await withHistory(changesIn("src", 25), async (machine, dir, project) => {
    await writeHandbook(machine, dir, [rule(SPELLING, { path: "src/" }), rule(RUBY, { command: "ruby" }), ...COMMANDS])
    const { openSteps } = await check(machine, dir)
    const [first, second, third] = project.read("log", "-3", "--format=%H").split("\n").map((id) => id.slice(0, 12))
    assert.deepEqual(openSteps, [
      {
        step: "commits",
        summary:
          `The rule "${SPELLING}" would have shown up at 25 of the last 25 commits, for example at "src/a.ts" (${first}), "src/a.ts" (${second}) and "src/a.ts" (${third}). ` +
          'The rule comes from the section "Code" of "AGENTS.md", and the conditional instruction "rule-src" shows it at "src/".',
        cause:
          "a rule belongs to one step of the work, such as running a command, changing one kind of file or writing one text, and the commits do not show that step. " +
          "Read the section again and name the step of the rule. " +
          'If only some of the changes at the present place are that step, put the rule into "ruleFiles" with the "command", the "path" or the "text" of the step, in place of the conditional instruction. ' +
          'If every change at the present place is that step, add "reason": "<why every change there needs the rule>" to the rule. ' +
          "Keep the rule in both cases: the number of commits does not say whether the project needs the rule. " +
          `To save the answer, give the whole document to rizzstructions targets set shop --stdin, which replaces the handbook; the present one is under "shop" in ${join(machine.playbook, "targets.json")}`,
        next: `rizzstructions onboard ${shellQuote(dir)} --check`,
      },
    ])
  })
})

test("a reason or the place of another step answers the question", async () => {
  await withHistory(changesIn("src", 20), async (machine, dir) => {
    const others = [rule(RUBY, { command: "ruby" }), ...COMMANDS]
    for (const [name, answer, asked] of [
      ["no answer", rule(SPELLING, { path: "src/" }), ["20 20 src/"]],
      ["a reason", rule(SPELLING, { path: "src/", reason }), []],
      ["a command", rule(SPELLING, { command: "npm run write-texts" }), []],
      ["a file that did not change", rule(SPELLING, { path: "src/texts/" }), []],
      ["a text that nobody wrote", rule(SPELLING, { text: "color" }), []],
    ] as const satisfies readonly (readonly [string, RuleFileEntry, readonly string[]])[]) {
      await writeHandbook(machine, dir, [answer, ...others])
      const { openSteps } = await check(machine, dir)
      assert.deepEqual(numbersOf(openSteps), asked, name)
    }
  })
})

test("a rule for a text names the files in which the text was written", async () => {
  const history = upTo(20).map((n) => ({ files: { "src/a.ts": `const a = ${n}\n`, "src/long name.ts": `++ read(${n}).unwrap()\n`, "src/z.ts": "+++ src/none.ts\n" } }))
  await withHistory(history, async (machine, dir) => {
    await writeHandbook(machine, dir, [rule(UNWRAP, { text: ".unwrap()" }), rule(UNWRAP, { text: "UNWRAP" })])
    const { asked } = await check(machine, dir)
    assert.deepEqual(numbersOf(asked), ["20 20 .unwrap()"])
    assert.equal(asked[0]!.summary.match(/"src\/long name\.ts" \([0-9a-f]{12}\)/g)?.length, 3, asked[0]!.summary)
  })
})

test("each text is searched for as it is written, whatever its signs mean elsewhere", async () => {
  const texts = [".*", "a|b", "$(", "[x]", "Größe", "\\d+", "^", "-G", "{2}"]
  const history = upTo(20).map((n) => ({ files: { "src/a.ts": texts.map((text) => `${n}${text}\n`).join(""), "src/b.ts": `${n} abbd\n` } }))
  await withHistory(history, async (machine, dir) => {
    await writeHandbook(machine, dir, [...texts, "a||b", "groesse"].map((text) => rule(UNWRAP, { text })))
    assert.deepEqual((await check(machine, dir)).asked.map(({ summary }) => / at the text "(.+)"\.$/.exec(summary)?.[1]), texts)
  })
})

test("a project in a folder of a repository counts the commits of its folder", async () => {
  const history = [...changesIn("shop/src", 20), ...changesIn("other/src", 100), ...changesIn("shop/docs", 5), ...changesIn("shop/ganz neu/Größe \"q\"", 20)]
  await withHistory(history, async (machine, dir) => {
    await writeHandbook(machine, dir, [rule(SPELLING, { path: "src/" }), rule(SPELLING, { path: "other/" }), rule(SPELLING, { path: "ganz neu/" })])
    const { asked } = await check(machine, dir)
    assert.deepEqual(numbersOf(asked), ["20 45 src/", "20 45 ganz neu/"])
    assert.match(asked[1]!.summary, /, for example at "ganz neu\/Größe "q"\/a\.ts" \([0-9a-f]{12}\)/)
  }, "shop")
})

test("a rule counts at every folder at which its reminder arrives, also with the handbook of the folder above", async () => {
  const history = [...changesIn("shop/api/tests", 10), ...changesIn("shop/web/tests", 10), ...changesIn("other/tests", 30)]
  await withHistory(history, async (machine, dir, project) => {
    await writeHandbook(machine, project.dir, [{ file: "shop/AGENTS.md", quote: SPELLING, path: "shop/api/" }, { file: "shop/AGENTS.md", quote: SPELLING, path: "tests/" }], "all")
    await writeHandbook(machine, dir, [rule(SPELLING, { path: "tests/" })])
    const { asked } = await check(machine, dir)
    assert.deepEqual(numbersOf(asked), ["20 20 tests/", "20 20 tests/"])
    assert.match(asked[0]!.summary, / for example at "shop\/web\/tests\/a\.ts" .* the section "Code" of "shop\/AGENTS\.md"/)
    assert.match(asked[1]!.summary, / for example at "web\/tests\/a\.ts" .* the section "Code" of "AGENTS\.md"/)
    assert.deepEqual(asked.map(({ cause }) => /targets set (\S+) --stdin/.exec(cause)?.[1]), ["all", "shop"])
  }, "shop")
})

test("the commits of a branch count, also when its merge took nothing over", async () => {
  const [first, ...others] = changesIn("shop/src", 19)
  const history: ImportedCommit[] = [
    { files: { "shop/src/a.ts": "on the main branch\n" } },
    { ...first!, branch: "side", from: "main" },
    ...others.map((commit) => ({ ...commit, branch: "side" })),
    { files: { "other/a.ts": "kept as it was\n" }, merges: "side" },
  ]
  await withHistory(history, async (machine, dir) => {
    await writeHandbook(machine, dir, [rule(SPELLING, { path: "src/" })])
    assert.deepEqual(numbersOf((await check(machine, dir)).asked), ["20 20 src/"])
  }, "shop")
})

test("a rule that is switched off, or that belongs to another system, gets no question", async () => {
  await withHistory(changesIn("src", 20), async (machine, dir) => {
    await writeHandbook(machine, dir, [rule(SPELLING, { path: "src/" }), rule(UNWRAP, { path: "src/" }), rule(RUBY, { path: "src/" })])
    const file = join(machine.playbook, "targets.json")
    const registry = JSON.parse(readFileSync(file, "utf8")) as { targets: { shop: { conditionalInstructions: object[] } } }
    const [first, second, third] = registry.targets.shop.conditionalInstructions
    registry.targets.shop.conditionalInstructions = [{ ...first, enabled: false }, { ...second, env: ["another-system"] }, third!]
    writeFileSync(file, JSON.stringify(registry), "utf8")
    assert.deepEqual((await check(machine, dir)).asked.map(({ summary }) => /^The rule "([^"]+)"/.exec(summary)?.[1]), [RUBY])
  })
})

test("the step names every section that holds the rule, and a rule file without a heading has none", async () => {
  await withHistory(changesIn("src", 20), async (machine, dir, project) => {
    project.write("AGENTS.md", `# Shop\n\nThe shop.\n\n## Code\n\n${SPELLING}\n\n## Texts\n\n${SPELLING}\n`)
    project.write("GEMINI.md", `${UNWRAP}\n`)
    await writeHandbook(machine, dir, [
      rule(SPELLING, { path: "src/" }),
      { file: "GEMINI.md", quote: UNWRAP, path: "src/" },
      rule("Other words than the file.", { path: "src/" }),
      { file: "GONE.md", quote: "A rule of a file that is gone.", path: "src/" },
    ])
    assert.deepEqual((await check(machine, dir)).asked.map(({ summary }) => summary.slice(summary.indexOf("). ") + 3)), [
      'The rule comes from the sections "Code" and "Texts" of "AGENTS.md", and the conditional instruction "rule-src" shows it at "src/".',
      'The rule comes from "GEMINI.md", and the conditional instruction "rule-src-2" shows it at "src/".',
      'The rule comes from "AGENTS.md", and the conditional instruction "rule-src-3" shows it at "src/".',
      'The rule comes from "GONE.md", and the conditional instruction "rule-src-4" shows it at "src/".',
    ])
  })
})

test("without a commit there is no question and no warning, and a repository that git cannot read is named", async () => {
  await withHistory([], async (machine, dir) => {
    await writeHandbook(machine, dir, [rule(SPELLING, { path: "src/" })])
    const { asked, stderr } = await check(machine, dir)
    assert.deepEqual(asked, [])
    assert.doesNotMatch(stderr, /WARNING/)
    machine.put({ "plain/AGENTS.md": RULES, "broken/.git/": "", "broken/AGENTS.md": RULES })
    for (const [folder, warns] of [["plain", false], ["broken", true]] as const) {
      const other = join(machine.home, folder)
      await writeHandbook(machine, other, [rule(SPELLING, { path: "src/" })], folder)
      const answer = await check(machine, other)
      assert.deepEqual(answer.asked, [], folder)
      assert.equal(answer.stderr.includes(`WARNING: git could not read the last 100 commits of ${other}, `), warns, answer.stderr)
      assert.equal(answer.stderr.includes("The answer of git: fatal: not a git repository"), warns, answer.stderr)
    }
    assert.match((await check(machine, dir, { PATH: "" })).stderr, /The answer of git: spawnSync git ENOENT/)
  })
})

test("neither the settings of the developer nor the variables of a git hook change the answer", async () => {
  // The oldest commit brings the rules to 20, and the name of the file needs marks in a quoted form.
  const history = upTo(20).map((n) => ({ files: { "shop/src/Größe.ts": `const a = read(${n}).unwrap()\n` } }))
  await withHistory(history, async (machine, dir, project) => {
    // git prints the answer about a signature in front of the commit. Here git itself stands in for gpg and answers with an error.
    const signed = project.read("cat-file", "commit", "HEAD").replace("\n\n", "\ngpgsig -----BEGIN PGP SIGNATURE-----\n -----END PGP SIGNATURE-----\n\n")
    project.write("signed-commit", signed)
    project.git("reset", "-q", "--hard", project.read("hash-object", "-t", "commit", "-w", "signed-commit"))
    project.write(".gitattributes", "*.ts diff=converted\n")
    await writeHandbook(machine, dir, [rule(SPELLING, { path: "src/" }), rule(UNWRAP, { text: ".unwrap()" })])
    const expected = await check(machine, dir)
    assert.deepEqual(numbersOf(expected.asked), ["20 20 src/", "20 20 .unwrap()"])
    assert.equal(expected.asked.filter(({ summary }) => summary.includes(' at "src/Größe.ts" (')).length, 2)
    const settings = join(machine.home, "settings-of-git")
    writeFileSync(settings, [
      "[log]\n follow = true\n showRoot = false\n showSignature = true\n[gpg]\n program = git",
      "[diff \"converted\"]\n textconv = sed s/unwrap/open/",
      "[diff]\n mnemonicPrefix = true\n renames = copies\n external = /bin/false\n relative = true\n context = 9",
      "[color]\n ui = always\n[core]\n quotePath = true\n[format]\n pretty = oneline\n",
    ].join("\n"), "utf8")
    for (const env of [{ GIT_CONFIG_GLOBAL: settings }, { GIT_DIR: join(machine.home, "another-repository") }]) {
      const answer = await check(machine, dir, env)
      assert.deepEqual(answer.asked, expected.asked)
      assert.doesNotMatch(answer.stderr, /WARNING/)
    }
  }, "shop")
})

test("the check loads nothing from a server when a clone lacks the texts of its files", async () => {
  await withHistory(changesIn("src", 20), async (machine, _dir, project) => {
    project.git("config", "uploadpack.allowFilter", "true")
    const clone = new GitProject(join(machine.home, "clone"))
    mkdirSync(clone.dir)
    execFileSync("git", ["clone", "-q", "--filter=blob:none", "--no-checkout", pathToFileURL(project.dir).href, clone.dir], { stdio: "pipe" })
    clone.write("AGENTS.md", RULES)
    await writeHandbook(machine, clone.dir, [rule(SPELLING, { path: "src/" }), rule(UNWRAP, { text: "1" })])
    const countMissing = () => clone.read("rev-list", "--objects", "--all", "--missing=print").match(/^\?/gm)?.length
    const missing = countMissing()
    assert.equal(missing, 20)
    const { asked, stderr } = await check(machine, clone.dir)
    assert.deepEqual(numbersOf(asked), ["20 20 src/"])
    assert.match(stderr, /WARNING: git could not read the lines that the last 100 commits of .* add/)
    assert.equal(countMissing(), missing)
  })
})
