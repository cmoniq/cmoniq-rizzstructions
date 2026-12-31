import assert from "node:assert/strict"
import { rmSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { PLACEHOLDERS } from "../src/onboard/build-templates.js"
import { followGuide, makeOnboardingMachine, readJson, type OnboardingMachine, type RuleFileEntry } from "./fixtures/onboarding-machine.js"

/** The list of the rule files (`SRQ-RIZ-097`) and the open steps of their rules (`SRQ-RIZ-098`, `SRQ-RIZ-101`, `SRQ-RIZ-102`). */

interface Listed {
  readonly ruleFiles: readonly {
    readonly file: string
    readonly rules: readonly { readonly id: string; readonly quote: string; readonly command?: string; readonly path?: string; readonly text?: string }[]
    readonly reasons: readonly { readonly section?: string; readonly folder?: string; readonly reason: string }[]
  }[]
  readonly ruleFilesOfOtherHandbooks?: Readonly<Record<string, readonly string[]>>
  readonly openSteps: readonly { readonly step: string; readonly summary: string; readonly cause: string; readonly next: string }[]
}

const LOCK_RULE = "Never edit `Cargo.lock` by hand;\n  run `cargo update` instead."
const RELEASE_RULE = "Ask the owner before you run `cargo publish`."
const ERROR_RULE = "Never call `unwrap()`; return the error to the caller."

/** A crate with rules in two folders, and a guide without a rule that has a place. */
const CRATE: Readonly<Record<string, string>> = {
  "crate/.git/": "",
  "crate/Cargo.toml": "",
  "crate/AGENTS.md": `# Rules\n\n## Dependencies\n\n- ${LOCK_RULE}\n\n## Release\n\n- ${RELEASE_RULE}\n\n## Errors\n\n- ${ERROR_RULE}\n`,
  "crate/CONTRIBUTING.md": "# Contributing\n\nBe kind.\n\n## Questions\n\nOpen an issue.\n",
  "crate/docs/a/AGENTS.md": "# A\n\nWrite short sentences.\n",
  "crate/docs/b/AGENTS.md": "# B\n\nWrite short sentences.\n",
}
const ENTRIES: readonly RuleFileEntry[] = [
  // The line break of the file is no difference between the quote and the file.
  { file: "AGENTS.md", quote: "Never edit `Cargo.lock` by hand; run `cargo update` instead.", path: "Cargo.lock" },
  { file: "AGENTS.md", quote: RELEASE_RULE, command: "cargo publish" },
  { file: "CONTRIBUTING.md", section: "Contributing", reason: "It asks for kindness, which has no place." },
  { file: "CONTRIBUTING.md", section: "Questions", reason: "It says where to ask." },
  { file: "docs/", reason: "They speak about style only." },
  { file: "AGENTS.md", quote: ERROR_RULE, text: ".unwrap()" },
  // Work leaves every git repository with these two commands, and no rule speaks about them.
  { command: "git commit", reason: "No rule speaks about a commit." },
  { command: "git push", reason: "No rule speaks about a push." },
]

/** The step for a section without an answer. */
const open = (section: string, file: string) => `The section "${section}" of "${file}" has neither a quote nor a reason.`
const ALL_OPEN = [
  open("Dependencies", "AGENTS.md"),
  open("Release", "AGENTS.md"),
  open("Errors", "AGENTS.md"),
  open("Contributing", "CONTRIBUTING.md"),
  open("Questions", "CONTRIBUTING.md"),
  open("A", "docs/a/AGENTS.md"),
  open("B", "docs/b/AGENTS.md"),
]

/** Fills every placeholder of the templates, so that only the steps of the rules stay open. */
const fill = (text: string) => Object.values(PLACEHOLDERS).reduce((filled, placeholder) => filled.replaceAll(placeholder, "make check"), text)

async function withCrate(body: (machine: OnboardingMachine, dir: string) => Promise<void>): Promise<void> {
  const machine = makeOnboardingMachine()
  try {
    machine.put(CRATE)
    assert.equal((await machine.run(["init", "--yes"])).status, 0)
    await body(machine, join(machine.home, "crate"))
  } finally {
    machine.cleanup()
  }
}

/** The check of the directory, with the exit code that belongs to its open steps. */
async function check(machine: OnboardingMachine, dir: string): Promise<Listed> {
  const answer = await machine.run(["onboard", dir, "--check", "--json"])
  const listed = JSON.parse(answer.stdout) as Listed
  assert.equal(answer.status, listed.openSteps.length === 0 ? 0 : 1, answer.stdout + answer.stderr)
  return listed
}

const stepsOf = ({ openSteps }: Listed, ...kinds: string[]) => openSteps.filter(({ step }) => kinds.includes(step))

test("the guide and the check list every rule file with its quotes, places and reasons (WF-RIZ-07)", async () => {
  await withCrate(async (machine, dir) => {
    const files = ["AGENTS.md", "CONTRIBUTING.md", "docs/a/AGENTS.md", "docs/b/AGENTS.md"]
    const untouched = files.map((file) => ({ file, rules: [], reasons: [] }))
    assert.deepEqual((await readJson<Listed>(machine, ["onboard", dir])).ruleFiles, untouched)
    assert.deepEqual((await check(machine, dir)).ruleFiles, untouched, "without a matching handbook")

    await followGuide(machine, dir, { complete: fill, ruleFiles: ENTRIES })
    const expected = [
      {
        file: "AGENTS.md",
        rules: [
          { id: "rule-cargo-lock", quote: ENTRIES[0]!.quote, path: "Cargo.lock" },
          { id: "rule-cargo-publish", quote: RELEASE_RULE, command: "cargo publish" },
          { id: "rule-unwrap", quote: ERROR_RULE, text: ".unwrap()" },
        ],
        reasons: [],
      },
      { file: "CONTRIBUTING.md", rules: [], reasons: ENTRIES.slice(2, 4).map(({ section, reason }) => ({ section, reason })) },
      { file: "docs/a/AGENTS.md", rules: [], reasons: [{ folder: "docs/", reason: ENTRIES[4]!.reason }] },
      { file: "docs/b/AGENTS.md", rules: [], reasons: [{ folder: "docs/", reason: ENTRIES[4]!.reason }] },
    ]
    assert.deepEqual((await readJson<Listed>(machine, ["onboard", dir])).ruleFiles, expected)
    assert.deepEqual((await check(machine, dir)).ruleFiles, expected)

    for (const args of [["onboard", dir], ["onboard", dir, "--check"]]) {
      const { stdout } = await machine.run(args)
      for (const line of [
        "- `AGENTS.md`",
        '  - at `Cargo.lock`: "Never edit `Cargo.lock` by hand; run `cargo update` instead."',
        `  - at the command \`cargo publish\`: "${RELEASE_RULE}"`,
        `  - at the text \`.unwrap()\`: "${ERROR_RULE}"`,
        '  - no rule taken from "Questions": It says where to ask.',
        "- `docs/a/AGENTS.md`",
        "  - no rule taken from the files in `docs/`: They speak about style only.",
      ]) {
        assert.ok(stdout.split("\n").includes(line), `${args.join(" ")}: ${line}\n${stdout}`)
      }
    }
  })
})

test("every section without an answer is an open step, and an answer closes only its own section", async () => {
  await withCrate(async (machine, dir) => {
    const reason = "Nothing here has a place."
    for (const [name, ruleFiles, closed] of [
      ["the handbook without a word about the rules of the project", undefined, []],
      ["a quote", ENTRIES.slice(0, 1), ["Dependencies"]],
      ["a reason with its section", ENTRIES.slice(3, 4), ["Questions"]],
      ["a reason for a whole file", [{ file: "AGENTS.md", reason }, { file: "CONTRIBUTING.md", reason }], []],
      ["a reason for a folder", [{ file: "docs/a", reason }], ["A"]],
      ["a reason for a section of a folder", [{ file: "docs/", section: "A", reason }], []],
      ["a reason for a section that the file does not have", [{ file: "AGENTS.md", section: "Questions", reason }], []],
    ] as const) {
      await followGuide(machine, dir, { complete: fill, ruleFiles })
      const { openSteps } = await check(machine, dir)
      assert.deepEqual(
        openSteps.map(({ step, summary }) => [step, summary]),
        ALL_OPEN.filter((summary) => !closed.some((section) => summary.startsWith(`The section "${section}"`))).map((summary) => ["section", summary]),
        name,
      )
      for (const { cause, next } of openSteps) {
        assert.match(cause, /add to "ruleFiles" \{ "file": …, "quote": "<the rule, word for word>", "path": "<file or folder>" \}/)
        assert.match(cause, /or \{ "file": …, "section": "<the heading>", "reason": /)
        assert.match(cause, /rizzstructions targets set crate --stdin, which replaces the handbook/)
        assert.match(next, /^rizzstructions onboard .* --check/)
      }
    }
    // The printed check names the shared cause once, after the last step that has it.
    const { stdout } = await machine.run(["onboard", dir, "--check"])
    assert.equal(stdout.split('add to "ruleFiles"').length - 1, 1, stdout)
  })
})

test("a rule with a text is an open step for as long as the directory is in no git repository", async () => {
  await withCrate(async (machine, dir) => {
    await followGuide(machine, dir, { complete: fill, ruleFiles: ENTRIES })
    assert.deepEqual((await check(machine, dir)).openSteps, [])
    rmSync(join(dir, ".git"), { recursive: true })
    const { openSteps } = await check(machine, dir)
    assert.deepEqual(openSteps.map(({ step, summary }) => [step, summary]), [["instruction", 'The conditional instruction "rule-unwrap" can never arrive.']])
    assert.match(openSteps[0]!.cause, /it waits until "\.unwrap\(\)" is written into a file, .* is in no git repository/)
  })
})

test("the answer for an open section can be a text only where git can tell what was written", async () => {
  await withCrate(async (machine, dir) => {
    await followGuide(machine, dir, { complete: fill, ruleFiles: [] })
    const readCause = async () => (await check(machine, dir)).openSteps.find(({ step }) => step === "section")!.cause
    assert.match(await readCause(), /"command" for a rule at a command or with "text" for a rule about a text .*belongs to a path, a command or a text>"/)
    rmSync(join(dir, ".git"), { recursive: true })
    const withoutGit = await readCause()
    assert.match(withoutGit, /"command" for a rule at a command, or .*belongs to a path or a command>"/)
    assert.doesNotMatch(withoutGit, /"text"/)
  })
})

test("a rule file without a heading is one section, and its reason names none", async () => {
  await withCrate(async (machine, dir) => {
    machine.put({ "crate/.cursorrules": "Answer in English.\n" })
    await followGuide(machine, dir, { complete: fill, ruleFiles: ENTRIES })
    assert.deepEqual((await check(machine, dir)).openSteps.map(({ summary }) => summary), ['The rule file ".cursorrules" has neither a quote nor a reason.'])
    const reason = "The language has no place."
    await followGuide(machine, dir, { complete: fill, ruleFiles: [...ENTRIES, { file: ".cursorrules", reason }] })
    const { ruleFiles, openSteps } = await check(machine, dir)
    assert.deepEqual(openSteps, [])
    assert.deepEqual(ruleFiles[0], { file: ".cursorrules", rules: [], reasons: [{ reason }] })
    const { stdout } = await machine.run(["onboard", dir, "--check"])
    assert.ok(stdout.split("\n").includes(`  - no rule taken: ${reason}`), stdout)
  })
})

test("a finished handbook has no open step", async () => {
  await withCrate(async (machine, dir) => {
    await followGuide(machine, dir, { complete: fill, ruleFiles: ENTRIES })
    assert.deepEqual((await check(machine, dir)).openSteps, [])
  })
})

test("a quote that its file does not hold is an open step: invented, changed, or without its file", async () => {
  await withCrate(async (machine, dir) => {
    const invented = { file: "AGENTS.md", quote: "Never touch the lock file.", path: "Cargo.lock" }
    await followGuide(machine, dir, { complete: fill, ruleFiles: [invented, ...ENTRIES.slice(1)] })
    const [section, step, ...others] = (await check(machine, dir)).openSteps
    assert.deepEqual(others, [])
    // Words that the file does not hold are no answer for the section either.
    assert.equal(section!.summary, open("Dependencies", "AGENTS.md"))
    assert.equal(step!.step, "quote")
    assert.equal(step!.summary, 'The quote "Never touch the lock file." does not occur in "AGENTS.md".')
    assert.match(step!.cause, /the conditional instruction "rule-cargo-lock" quotes the rule in other words than the file; copy the rule word for word from .*crate\/AGENTS\.md/)

    await followGuide(machine, dir, { complete: fill, ruleFiles: ENTRIES })
    assert.deepEqual((await check(machine, dir)).openSteps, [])
    machine.put({ "crate/AGENTS.md": CRATE["crate/AGENTS.md"]!.replace("Ask the owner", "Ask two owners") })
    assert.deepEqual((await check(machine, dir)).openSteps.map(({ step, summary }) => [step, summary]), [
      ["section", open("Release", "AGENTS.md")],
      ["quote", `The quote "${RELEASE_RULE}" does not occur in "AGENTS.md".`],
    ])

    rmSync(join(dir, "AGENTS.md"))
    const gone = (await check(machine, dir)).openSteps
    // The text of the handbook names the file as well.
    assert.deepEqual(gone.map(({ step }) => step), ["path", "quote", "quote", "quote"])
    for (const { cause } of gone.slice(1)) assert.match(cause, /crate has no file "AGENTS\.md".*name the file that holds the rule now, or leave the rule out/)
  })
})

test("a folder with a handbook of its own answers for its own rule files", async () => {
  await withCrate(async (machine, dir) => {
    const web = join(dir, "web")
    machine.put({ "crate/web/package.json": "{}", "crate/web/AGENTS.md": "# Web\n\nNever edit `dist/`.\n" })
    await followGuide(machine, web, { complete: fill, ruleFiles: [{ file: "AGENTS.md", quote: "Never edit `dist/`.", path: "dist/" }] })
    await followGuide(machine, dir, { complete: fill, ruleFiles: ENTRIES })
    const files = async (place: string) => (await check(machine, place)).ruleFiles.map(({ file }) => file)
    assert.deepEqual(await files(dir), ["AGENTS.md", "CONTRIBUTING.md", "docs/a/AGENTS.md", "docs/b/AGENTS.md"])
    // What is left out is named, so that no file is missing without a word.
    assert.deepEqual((await check(machine, dir)).ruleFilesOfOtherHandbooks, { web: ["web/AGENTS.md"] })
    const { stdout } = await machine.run(["onboard", dir, "--check"])
    assert.ok(stdout.includes('- Not listed, because the folder has the project handbook "web": 1 (`web/AGENTS.md`)'), stdout)
    // Both files are called AGENTS.md, and each handbook means the one in its own folder.
    const { ruleFiles, openSteps } = await check(machine, web)
    assert.deepEqual(ruleFiles, [{ file: "AGENTS.md", rules: [{ id: "rule-dist", quote: "Never edit `dist/`.", path: "dist/" }], reasons: [] }])
    assert.deepEqual(openSteps, [])

    machine.put({ "crate/web/AGENTS.md": "# Web\n\nEdit what you like.\n", "crate/web/CONTRIBUTING.md": "# Contributing\n\nBe kind.\n" })
    const left = (await check(machine, web)).openSteps
    assert.deepEqual(left.map(({ summary }) => summary), [
      open("Web", "AGENTS.md"),
      open("Contributing", "CONTRIBUTING.md"),
      'The quote "Never edit `dist/`." does not occur in "AGENTS.md".',
    ])
    for (const { cause } of left) assert.match(cause, /rizzstructions targets set web --stdin/)
  })
})

test("a folder without a handbook of its own is read from the folder of the handbook", async () => {
  await withCrate(async (machine, dir) => {
    machine.put({ "crate/web/AGENTS.md": "# Web\n\nNever edit `dist/`.\n" })
    await followGuide(machine, dir, { complete: fill, ruleFiles: ENTRIES })
    const web = join(dir, "web")
    assert.deepEqual((await check(machine, web)).openSteps.map(({ summary }) => summary), [
      open("Web", "web/AGENTS.md"),
    ])
    await followGuide(machine, dir, { complete: fill, ruleFiles: [...ENTRIES, { file: "web/AGENTS.md", quote: "Never edit `dist/`.", path: "web/dist/" }] })
    for (const place of [dir, web]) assert.deepEqual((await check(machine, place)).openSteps, [], place)
  })
})

test("a linked worktree is checked with its own files, inside of the first checkout and beside it", async () => {
  await withCrate(async (machine, dir) => {
    await followGuide(machine, dir, { complete: fill, ruleFiles: ENTRIES })
    for (const place of ["crate/.worktrees/fix", "crate-fix"]) {
      const name = place.split("/").at(-1)!
      machine.put({
        ...Object.fromEntries(Object.entries(CRATE).flatMap(([path, text]) => (path.endsWith(".git/") ? [] : [[path.replace("crate", place), text]]))),
        [`${place}/.git`]: `gitdir: ${dir}/.git/worktrees/${name}\n`,
        [`crate/.git/worktrees/${name}/commondir`]: "../..\n",
        [`${place}/AGENTS.md`]: CRATE["crate/AGENTS.md"]!.replace("Ask the owner", "Ask two owners"),
      })
      const steps = (await check(machine, join(machine.home, place))).openSteps
      assert.deepEqual(steps.map(({ summary }) => summary), [open("Release", "AGENTS.md"), `The quote "${RELEASE_RULE}" does not occur in "AGENTS.md".`], place)
    }
  })
})

test("the texts of a playbook inside of the project are no rule files of the project", async () => {
  await withCrate(async (machine, dir) => {
    const playbook = join(dir, "tools/playbook")
    machine.put({ "crate/tools/playbook/targets.json": '{ "targets": {} }', "crate/tools/playbook/domains/x/AGENTS.md": "# X\n" })
    for (const extra of [[], ["--check"]]) {
      const { stdout } = await machine.run(["onboard", dir, "--config", playbook, "--json", ...extra])
      assert.deepEqual(
        (JSON.parse(stdout) as Listed).ruleFiles.map(({ file }) => file),
        ["AGENTS.md", "CONTRIBUTING.md", "docs/a/AGENTS.md", "docs/b/AGENTS.md"],
      )
    }
  })
})

test("a folder of projects lists the rule files of all of them", async () => {
  const machine = makeOnboardingMachine()
  try {
    machine.put({ "work/one/.git/": "", "work/one/AGENTS.md": "# One\n\nA rule.\n", "work/two/go.mod": "", "work/two/docs/AGENTS.md": "# Two\n\nA rule.\n" })
    const dir = join(machine.home, "work")
    const report = await readJson<Listed & { readonly possibleProjects: readonly unknown[] }>(machine, ["onboard", dir])
    assert.equal(report.possibleProjects.length, 2)
    assert.deepEqual(report.ruleFiles.map(({ file }) => file), ["one/AGENTS.md", "two/docs/AGENTS.md"])
    const { stdout } = await machine.run(["onboard", dir])
    assert.ok(stdout.includes("- `two/docs/AGENTS.md`: nothing in the project handbook yet"), stdout)
  } finally {
    machine.cleanup()
  }
})
