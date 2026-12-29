import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { writeFocus } from "@cmoniq/cmoniq-ide-adapter"
import { createRizzstructionsTool, startRizzstructionsService } from "../src/index.js"
import type { TargetInstructionSpec, TargetRegistry, TargetSpec } from "../src/targets/types.js"
import { makeOnboardingMachine, type OnboardingMachine, type RuleFileEntry } from "./fixtures/onboarding-machine.js"

/** The rules that a project already has, taken over by `rizzstructions targets set` (`SRQ-RIZ-089`). */

/** A tool call of an agent; the path is relative to the project. */
interface ToolCall {
  readonly tool: string
  readonly command?: string
  readonly path?: string
}

/** The text that an agent gets for the first tool call after a prompt, in a new session unless the test names one. */
type AskBefore = (call: ToolCall, session?: string) => Promise<string>

/** Who answers the plugin of the IDE: the service of rizzstructions, or the plugin alone while no service runs. */
const ROUTES = ["service", "plugin alone"] as const

async function withMachine(body: (machine: OnboardingMachine, dir: string) => Promise<void>): Promise<void> {
  const machine = makeOnboardingMachine()
  try {
    machine.put({ "shop/.git/": "", ".config/rizzstructions/targets.json": '{ "targets": {} }', ".config/rizzstructions/targets/shop/AGENTS.md": "# Shop\n" })
    await body(machine, join(machine.home, "shop"))
  } finally {
    machine.cleanup()
  }
}

/** Asks before a tool call as the plugin of Claude Code does. */
async function withPlugin(machine: OnboardingMachine, dir: string, route: (typeof ROUTES)[number], body: (ask: AskBefore) => Promise<void>): Promise<void> {
  const service = route === "service" ? await startRizzstructionsService({ configDir: machine.playbook, port: 0, announce: false, env: machine.env }) : undefined
  const env = { ...machine.env, RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0", ...(service ? { RIZZSTRUCTIONS_SERVICE_URL: service.url } : {}) }
  let prompts = 0
  try {
    await body(async ({ path, ...call }, session) => {
      prompts += 1
      const sessionId = session ?? `session-${prompts}`
      const tool = createRizzstructionsTool({ env, logDir: null })
      const moment = { ide: "claude-code", sessionId, cwd: dir } as const
      // Before a session records a focus, rizzstructions refuses every call that may write a file.
      writeFocus(sessionId, { requests: [], abilities: [], setAt: 1, toolCalls: 0 }, env)
      await tool.handle({ kind: "prompt", ...moment, prompt: "Please go on.", promptId: `prompt-${prompts}`, origin: "user", marks: [], ideDetails: {}, sources: {} })
      const actions = await tool.handle({ kind: "tool.before", ...moment, input: {}, ...call, ...(path !== undefined ? { path: join(dir, path) } : {}) })
      assert.deepEqual(actions.filter(({ kind }) => kind === "refuse"), [])
      return actions.flatMap((action) => (action.kind === "say" ? [action.text] : [])).join("\n")
    })
  } finally {
    await service?.close()
  }
}

/** Runs `targets set shop` with these entries, and with other fields of the handbook. */
function setRules(machine: OnboardingMachine, ruleFiles: unknown, fields: Partial<TargetSpec> = {}) {
  const document = {
    description: "The shop.",
    rules: "targets/shop/AGENTS.md",
    rulesBrief: "Brief rules.",
    rulesNudge: "Nudge.",
    match: { paths: [join(machine.home, "shop")] },
    ...fields,
    ruleFiles,
  }
  return machine.run(["targets", "set", "shop", "--stdin"], { stdin: JSON.stringify(document) })
}

function readHandbook(machine: OnboardingMachine): TargetSpec {
  return (JSON.parse(readFileSync(join(machine.playbook, "targets.json"), "utf8")) as TargetRegistry).targets!.shop!
}

const readsAndEdits = (path: string): ToolCall[] => [
  { tool: "Read", path },
  { tool: "Edit", path },
  { tool: "Write", path },
]
const runs = (...commands: string[]): ToolCall[] => commands.map((command) => ({ tool: "Bash", command }))

interface RuleCase {
  readonly entry: RuleFileEntry
  readonly at: readonly ToolCall[]
  readonly notAt: readonly ToolCall[]
}

/** Rules of projects that have nothing in common, with the calls at which each matters and calls that only resemble them. */
const CASES: Record<string, RuleCase> = {
  "a folder of generated Java classes": {
    entry: { file: "AGENTS.md", quote: "Never edit a generated class; change the schema and run the generator.", path: "api/build/generated/" },
    at: [
      ...readsAndEdits("api/build/generated/Order.java"),
      ...runs(
        "cat api/build/generated/Order.java",
        "sed -i 's/int/long/' ./api/build/generated/Order.java",
        "cd api/build/generated && ls -la",
        'for f in api/build/generated/*.java; do wc -l "$f"; done',
      ),
    ],
    notAt: [...readsAndEdits("api/src/main/java/Order.java"), ...readsAndEdits("old-api/build/generated-docs/a.md"), ...runs("./gradlew test", "cat api/build.gradle")],
  },
  "a Gradle task": {
    entry: { file: "CONTRIBUTING.md", quote: "Only the release manager publishes.", command: "./gradlew publish" },
    at: runs("./gradlew publish", "./gradlew --no-daemon publish", "cd /tmp && ./gradlew publish --info"),
    notAt: runs("./gradlew publishToMavenLocal", "./gradlew test", "grep -rn publish build.gradle"),
  },
  "a production environment of Terraform": {
    entry: { file: "docs/AGENTS.md", quote: "Production changes only inside of a change window.", path: "envs/prod" },
    at: [...readsAndEdits("envs/prod/main.tf"), ...runs("terraform -chdir=envs/prod plan", "cd envs/prod && terraform init", "tar czf - envs/prod | wc -c")],
    notAt: [...readsAndEdits("envs/staging/main.tf"), ...readsAndEdits("envs/production.md"), ...runs("terraform -chdir=envs/staging plan")],
  },
  "a command with an option between its words": {
    entry: { file: "AGENTS.md", quote: "Show the plan to a colleague before you apply it.", command: "terraform apply" },
    at: runs("terraform apply", "terraform -chdir=envs/staging apply -auto-approve", "terraform init && terraform apply"),
    notAt: runs("terraform plan", "terraform state list", "echo terraform-apply"),
  },
  "the packages of a Go module": {
    entry: { file: "AGENTS.md", quote: "The whole suite needs the database of docker-compose.yml.", command: "go test ./..." },
    at: runs("go test ./...", "go test -race ./...", "go test -count 1 ./... -v"),
    notAt: runs("go test ./cmd", "go vet ./...", "go build ./..."),
  },
  "a folder with a name in another script": {
    entry: { file: "AGENTS.md", quote: "Never translate these files by hand.", path: "文档/" },
    at: [...readsAndEdits("文档/安装.md"), ...runs("cat 文档/安装.md", "ls ./文档/")],
    notAt: [...readsAndEdits("旧文档/安装.md"), ...readsAndEdits("src/index.ts"), ...runs("ls docs/")],
  },
  "a command with a gap": {
    entry: { file: "AGENTS.md", quote: "A tag starts the release.", command: "git tag v<version>" },
    at: runs("git tag v1.2.0", "git tag -a v2.0.0 -m 'two'", "git -C . tag v3"),
    notAt: runs("git tag --list", "git status", "git log v1.2.0"),
  },
  "a folder of notes": {
    entry: { file: "AGENTS.md", quote: "The journal only grows; correct an entry with a new one.", path: "journal/" },
    at: [
      ...readsAndEdits("journal/2026-12.md"),
      ...runs("echo '- slept well' >> journal/2026-12.md", "cat > journal/2026-12.md <<'END'\nnew\nEND", "python3 - <<'END'\nopen('journal/2026-12.md', 'a')\nEND"),
    ],
    notAt: [...readsAndEdits("ideas/journal.md"), ...readsAndEdits("old-journal/2020.md"), ...runs("ls ideas", "man journalctl")],
  },
  "a path of another system": {
    entry: { file: "AGENTS.md", quote: "A migration that ran is never changed.", path: ".\\src\\Migrations\\" },
    at: [...readsAndEdits("src/Migrations/001_init.sql"), ...runs("type src\\Migrations\\001_init.sql", 'Get-Content "src/Migrations/001_init.sql"')],
    notAt: [...readsAndEdits("src/MigrationsTests/a.cs"), ...runs("dotnet build")],
  },
  "a file with brackets in its name": {
    entry: { file: ".cursor/rules/routes.mdc", quote: "The slug page stays a server component.", path: "app/[slug]/page.tsx" },
    at: [...readsAndEdits("app/[slug]/page.tsx"), ...runs("cat 'app/[slug]/page.tsx'")],
    notAt: [...readsAndEdits("app/slug/page.tsx"), ...readsAndEdits("app/[slug]/layout.tsx")],
  },
  "a folder with the name of the project": {
    entry: { file: "AGENTS.md", quote: "The shop component has no state.", path: "shop/" },
    at: [...readsAndEdits("src/shop/view.ts"), ...runs("cat src/shop/view.ts")],
    notAt: [...readsAndEdits("README.md"), ...readsAndEdits("src/cart/view.ts"), ...runs("cat README.md")],
  },
}

for (const [name, { entry, at, notAt }] of Object.entries(CASES)) {
  test(`a rule arrives before a call at its place, and not at others: ${name}`, async () => {
    await withMachine(async (machine, dir) => {
      const set = await setRules(machine, [entry])
      assert.equal(set.status, 0, set.stderr)
      for (const route of ROUTES) {
        await withPlugin(machine, dir, route, async (ask) => {
          for (const [calls, arrives] of [[at, true], [notAt, false]] as const) {
            for (const call of calls) {
              assert.equal((await ask(call)).includes(entry.quote!), arrives, `${route}: ${call.tool} ${call.path ?? call.command}`)
            }
          }
        })
      }
    })
  })
}

test("a rule comes again in full words after the next prompt of the session", async () => {
  await withMachine(async (machine, dir) => {
    const quote = "Never delete the volume `orders`."
    assert.equal((await setRules(machine, [{ file: "AGENTS.md", quote, command: "docker volume rm" }])).status, 0)
    await withPlugin(machine, dir, "service", async (ask) => {
      for (const volume of ["cache", "orders"]) {
        assert.ok((await ask({ tool: "Bash", command: `docker volume rm ${volume}` }, "one-session")).includes(quote), volume)
      }
    })
  })
})

test("an entry becomes a whole conditional instruction, and a reason stays an entry", async () => {
  await withMachine(async (machine) => {
    const quote = "Never edit `api.json` by hand."
    const reason = "It only says how to ask a question."
    const own: TargetInstructionSpec = {
      id: "rule-api-json",
      label: "Own",
      on: "tool.after",
      trigger: { when: { pathContains: ["api.json"] }, followUpAction: "Read." },
      forms: { full: "Read.", brief: "Read.", nudge: "Read." },
    }
    const set = await setRules(
      machine,
      [
        { file: "./AGENTS.md", quote: ` ${quote}\n`, path: "api.json" },
        { file: "docs\\CONTRIBUTING.md", section: " Questions ", reason },
        { file: "templates/", reason },
      ],
      { conditionalInstructions: [own] },
    )
    assert.equal(set.status, 0, set.stderr)
    const { conditionalInstructions, ruleFiles } = readHandbook(machine)
    assert.deepEqual(ruleFiles, [{ file: "docs/CONTRIBUTING.md", section: "Questions", reason }, { file: "templates/", reason }])
    assert.deepEqual(conditionalInstructions, [
      own,
      {
        id: "rule-api-json-2",
        label: "Rule of AGENTS.md for api.json",
        quotedFrom: "AGENTS.md",
        on: ["tool.before"],
        priority: "normal",
        trigger: { when: { namesPath: ["api.json"] }, followUpAction: "Follow this rule of `AGENTS.md`." },
        example: { path: "api.json" },
        until: "step-end",
        forms: { full: quote, brief: quote, nudge: quote },
      },
    ])
  })
})

test("the stored handbook with one more entry keeps every rule and every reason", async () => {
  await withMachine(async (machine) => {
    const first = [
      { file: "AGENTS.md", quote: "Never edit the lock file.", path: "Cargo.lock" },
      { file: "CONTRIBUTING.md", section: "Reviews", reason: "It speaks about reviews." },
    ]
    assert.equal((await setRules(machine, first)).status, 0)
    const stored = readHandbook(machine)
    const more = [...stored.ruleFiles!, { file: "AGENTS.md", quote: "Ask before a release.", command: "cargo publish" }]
    const again = await machine.run(["targets", "set", "shop", "--stdin"], { stdin: JSON.stringify({ ...stored, ruleFiles: more }) })
    assert.equal(again.status, 0, again.stderr)
    const { conditionalInstructions, ruleFiles } = readHandbook(machine)
    assert.deepEqual(conditionalInstructions!.map(({ id }) => id), ["rule-cargo-lock", "rule-cargo-publish"])
    assert.deepEqual(ruleFiles, first.slice(1))
  })
})

test("a rule joins the list of the scope that has conditional instructions of its own", async () => {
  await withMachine(async (machine, dir) => {
    const quote = "Never edit the lock file."
    const develop = { rules: "targets/shop/AGENTS.md", rulesBrief: "Brief.", rulesNudge: "Nudge.", match: { paths: [dir] }, conditionalInstructions: [] }
    const set = await machine.run(["targets", "set", "shop", "--stdin"], {
      stdin: JSON.stringify({ description: "The shop.", scopes: { develop }, ruleFiles: [{ file: "AGENTS.md", quote, path: "Cargo.lock" }] }),
    })
    assert.equal(set.status, 0, set.stderr)
    await withPlugin(machine, dir, "service", async (ask) => {
      assert.ok((await ask({ tool: "Edit", path: "Cargo.lock" })).includes(quote))
    })
  })
})

test("one refusal names every entry that cannot be used, and nothing is written", async () => {
  await withMachine(async (machine) => {
    const rule = { file: "AGENTS.md", quote: "A rule." }
    const faults = [
      ["a text", "it is not an object"],
      [{ ...rule, path: "a.go", paths: ["b.go"] }, "it has the unknown field(s) paths; the fields are file, quote, command, path, section, reason"],
      [{ ...rule, quote: " ", path: 5 }, "its quote and its path must be a text that is not empty"],
      [{ quote: "A rule.", path: "a.go" }, "it names no file"],
      [{ file: "../other/AGENTS.md", reason: "Another project." }, '"../other/AGENTS.md" is no file or folder inside of the project; write the path relative to the project directory'],
      [{ file: "AGENTS.md" }, "it holds neither a quote nor a reason"],
      [{ ...rule, path: "a.go", reason: "None." }, "it holds a reason together with quote and path; write one entry for each of them"],
      [{ ...rule, path: "a.go", section: "Tests" }, "it names a section for a quote; leave the section out, because the check finds the quote in the file"],
      [{ file: "AGENTS.md", section: " ", reason: "None." }, "its section must be a text that is not empty"],
      [{ ...rule, path: "a.go", command: "go test" }, "it names a command and a path; write one entry for each place"],
      [rule, "its quote has no place; name the command or the path at which the rule matters"],
      [{ ...rule, path: "./" }, '"./" is no part of the project; a rule that holds everywhere stays in its file'],
      [{ ...rule, path: "src/**/*.go" }, '"src/**/*.go" holds a wildcard or a gap; write the folder or the part that the paths have in common'],
      [{ ...rule, path: "<the file or folder in which an agent can break it>" }, '"<the file or folder in which an agent can break it>" holds a wildcard or a gap; write the folder or the part that the paths have in common'],
      [{ ...rule, command: "<the command with which an agent can break it>" }, '"<the command with which an agent can break it>" names no command; write the command as it is typed, up to the first value that changes'],
      [{ ...rule, command: "make lint && make test" }, '"make lint && make test" holds 2 commands; write one entry for each command that needs the rule'],
    ] as const
    const good = { ...rule, path: "a.go" }
    const { status, stderr } = await setRules(machine, [good, ...faults.map(([entry]) => entry)])
    assert.equal(status, 2)
    assert.ok(stderr.includes(`REFUSED: the project handbook "shop" was not written: ${faults.length} of ${faults.length + 1} entries in "ruleFiles" cannot be used.`), stderr)
    for (const [index, [, fault]] of faults.entries()) assert.ok(stderr.includes(`\n  entry ${index + 2}: ${fault}\n`), `${fault}\n${stderr}`)
    assert.ok(stderr.includes("The way out: correct the entries and run rizzstructions targets set shop --stdin with the whole document again."), stderr)
    assert.ok(stderr.includes('A rule at a file or a folder: { "file": "AGENTS.md", "quote": "<the rule, word for word>", "path": "<file or folder>" }'), stderr)
    assert.ok(stderr.includes('A section without such a rule: { "file": "CONTRIBUTING.md", "section": "<the heading>", "reason": '), stderr)
    assert.ok(stderr.includes('A folder, or a file without a heading: the same without "section"'), stderr)
    assert.deepEqual(JSON.parse(readFileSync(join(machine.playbook, "targets.json"), "utf8")), { targets: {} })
  })
})

test("an entry that was written into the playbook by hand and that nobody can use is refused with the way out", async () => {
  await withMachine(async (machine) => {
    for (const entry of [
      { file: "AGENTS.md", quote: "A rule.", path: "a.go" },
      { file: "AGENTS.md", section: " ", reason: "None." },
      { file: "AGENTS.md", section: 2, reason: "None." },
    ]) {
      machine.put({
        ".config/rizzstructions/targets.json": JSON.stringify({
          targets: { shop: { description: "The shop.", rules: "targets/shop/AGENTS.md", rulesBrief: "B.", rulesNudge: "N.", ruleFiles: [entry] } },
        }),
      })
      const { status, stdout, stderr } = await machine.run(["validate"])
      assert.notEqual(status, 0, JSON.stringify(entry))
      assert.match(stdout + stderr, /\{ "file": "<file or folder>", "section": "<the heading, for a file that has one>", "reason": /)
      assert.match(stdout + stderr, /rizzstructions targets set shop --stdin/)
    }
  })
})
