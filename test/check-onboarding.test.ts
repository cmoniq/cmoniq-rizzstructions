import assert from "node:assert/strict"
import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { hostname } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { IDE_PLUGIN_DESCRIPTIONS, type AgenticIde } from "@cmoniq/cmoniq-ide-adapter"
import { createRizzstructionsTool } from "../src/index.js"
import type { TargetInstructionSpec, TargetRegistry } from "../src/targets/types.js"
import { validateInstructions } from "../src/targets/validate-instructions.js"
import { followGuide, makeOnboardingMachine, type OnboardingMachine, type RuleFileEntry } from "./fixtures/onboarding-machine.js"

/**
 * `rizzstructions onboard <dir> --check`: the open steps of an onboarding (`SRQ-RIZ-094`), with every
 * placeholder that is left (`SRQ-RIZ-096`), and the step that activates the hooks (`SRQ-RIZ-095`).
 */

interface CheckDocument {
  readonly ok: boolean
  readonly handbooks: readonly string[]
  readonly openSteps: readonly { step: string; summary: string; cause: string; next: string }[]
  readonly arriving: readonly string[]
  readonly notTried: readonly string[]
  readonly activationStep?: string
}

const FORMS = { full: "Follow the rule.", brief: "Follow the rule.", nudge: "The rule." }

/** A conditional instruction with the parts that a case is about. */
function instruction(id: string, parts: Partial<TargetInstructionSpec>): TargetInstructionSpec {
  return { id, label: id, on: "tool.after", forms: FORMS, ...parts }
}

async function withMachine(body: (machine: OnboardingMachine) => Promise<void>): Promise<void> {
  const machine = makeOnboardingMachine()
  try {
    await body(machine)
  } finally {
    machine.cleanup()
  }
}

async function check(machine: OnboardingMachine, dir: string, env: NodeJS.ProcessEnv = {}): Promise<CheckDocument & { status: number | null }> {
  const answer = await machine.run(["onboard", dir, "--check", "--json"], { env })
  return { status: answer.status, ...(JSON.parse(answer.stdout) as CheckDocument) }
}

/** Rules that name a command with a folder, a file with a leading dot, and a program of the project. */
const RULES_OF_GUIDED: readonly RuleFileEntry[] = [
  { file: "CONTRIBUTING.md", quote: "You must run `cargo clippy --all` before you commit.", command: "git commit" },
  { file: "CONTRIBUTING.md", quote: "Never edit `./docs/api.md` by hand.", path: "./docs/api.md" },
  { file: "CONTRIBUTING.md", quote: "Never run `./scripts/release.sh --minor` on a branch.", command: "./scripts/release.sh --minor" },
]

/** The placeholders that the open steps name; an open step of another kind is a failure. */
function listPlaceholders({ openSteps }: CheckDocument): string[] {
  return openSteps.map(({ summary }) => /^The placeholder "(.+)" is not replaced yet\.$/.exec(summary)?.[1] ?? assert.fail(summary))
}

/** A machine with the project `tool`, whose handbook holds exactly these conditional instructions. */
async function setUpTool(machine: OnboardingMachine, instructions: readonly TargetInstructionSpec[], rules = "# Rules\n"): Promise<string> {
  machine.put({
    "tool/go.mod": "module example.com/tool\n",
    "tool/cmd/main.go": "package main\n",
    ".config/rizzstructions/targets/tool/AGENTS.md": rules,
    ".config/rizzstructions/targets.json": JSON.stringify({
      targets: {
        tool: {
          description: "The tool.",
          scopes: {
            develop: {
              rules: "targets/tool/AGENTS.md",
              rulesBrief: "Brief rules.",
              rulesNudge: "Nudge.",
              match: { paths: [join(machine.home, "tool")] },
              conditionalInstructions: instructions,
            },
          },
        },
      },
    } satisfies TargetRegistry),
  })
  return join(machine.home, "tool")
}

test("the untouched templates are open steps, and the replaced ones are none, for every kind of directory (WF-RIZ-07)", async () => {
  await withMachine(async (machine) => {
    machine.put({
      "nothing-yet/": "",
      "my notes/2026/monday.md": "# Monday\n",
      "it's-mine/docker-compose.yml": "services: {}\n",
      "stacks/proxy/docker-compose.yml": "services: {}\n",
      "go-tool/go.mod": "module example.com/tool\n",
      "go-tool/cmd/tool/main.go": "package main\n",
      "java-shop/pom.xml": "<project/>\n",
      "java-shop/src/main/java/com/example/shop/App.java": "class App {}\n",
      "mono/.git/": "",
      "mono/package.json": '{"name":"mono","workspaces":["packages/*"]}\n',
      "mono/packages/a/package.json": '{"name":"@mono/a","scripts":{"test":"node --test"}}\n',
      "mono/packages/a/src/index.js": "export {}\n",
      "guided/Cargo.toml": '[package]\nname = "guided"\n',
      "guided/src/lib.rs": "pub fn a() {}\n",
      "guided/docs/api.md": "# API\n",
      "guided/scripts/release.sh": "#!/bin/sh\n",
      "guided/CONTRIBUTING.md": `# Contributing\n\n${RULES_OF_GUIDED.map(({ quote }) => `- ${quote}\n`).join("")}`,
    })
    chmodSync(join(machine.home, "guided/scripts/release.sh"), 0o755)
    assert.equal((await machine.run(["init", "--yes", "--ide", "none"])).status, 0)

    // The package comes before the repository around it, whose handbook would match the package as well.
    for (const name of ["nothing-yet", "my notes", "it's-mine", "stacks", "go-tool", "java-shop", "mono/packages/a", "mono", "guided"]) {
      const dir = join(machine.home, name)
      const before = await check(machine, dir)
      assert.equal(before.status, 1, name)
      assert.deepEqual(before.openSteps.map((step) => step.step), ["handbook"], name)

      const ruleFiles = name === "guided" ? RULES_OF_GUIDED : []
      const untouched = await followGuide(machine, dir, { ruleFiles })
      const left = await check(machine, dir)
      assert.equal(left.status, 1, name)
      const placeholders = listPlaceholders(left)
      // The lines that give the author a task are counted here without the list of the tool.
      const tasks = untouched.templates.rulesMarkdown.split("\n").filter((line) => /^- (?:Document|State) /.test(line))
      assert.ok(tasks.length >= 2, name)
      for (const task of tasks) assert.equal(placeholders.filter((text) => task.includes(text)).length, 1, task)

      // The author replaces exactly what the check names.
      const guide = await followGuide(machine, dir, {
        ruleFiles,
        complete: (text) => placeholders.reduce((filled, placeholder) => filled.replaceAll(placeholder, "make check"), text),
      })
      assert.doesNotMatch(readFileSync(join(machine.playbook, "targets.json"), "utf8"), /the project's/, name)
      assert.ok(guide.commands.check.endsWith(` --check --config '${machine.playbook}'`), guide.commands.check)
      const after = await check(machine, dir)
      assert.deepEqual(after.openSteps, [], name)
      assert.equal(after.status, 0, name)
      assert.ok(after.handbooks.includes(guide.projectId), name)
      const { conditionalInstructions } = guide.templates.targetDocument
      assert.deepEqual(conditionalInstructions.map(({ id }) => id).filter((id) => !after.arriving.includes(id)), [], name)
      assert.equal(after.arriving.filter((id) => id.startsWith("rule-")).length, ruleFiles.length, name)
    }
  })
})

test("the check names what is missing before a handbook can be read", async () => {
  await withMachine(async (machine) => {
    machine.put({ "tool/go.mod": "module example.com/tool\n" })
    const dir = join(machine.home, "tool")
    const only = async () => {
      const { status, openSteps } = await check(machine, dir)
      assert.equal(status, 1)
      assert.equal(openSteps.length, 1)
      return openSteps[0]!
    }

    const none = await only()
    assert.match(none.cause, /targets\.json does not exist$/)
    assert.equal(none.next, "rizzstructions init --yes")

    assert.equal((await machine.run(["init", "--yes", "--ide", "none"])).status, 0)
    const unmatched = await only()
    assert.equal(unmatched.cause, `no handbook in ${join(machine.playbook, "targets.json")} names ${dir} or its repository in "match"`)
    assert.equal(unmatched.next, `rizzstructions onboard '${dir}'`)

    const file = join(machine.playbook, "targets.json")
    for (const [text, cause] of [
      ["{ not json", /targets\.json holds no JSON object$/],
      [JSON.stringify({ targets: { "Not An Id": { description: "x" } } }), /Not An Id/],
    ] as const) {
      writeFileSync(file, text, "utf8")
      const invalid = await only()
      assert.match(invalid.cause, cause)
      assert.equal(invalid.next, "rizzstructions validate")
      assert.notEqual((await machine.run(["validate"])).status, 0, "the next command shows the fault")
    }
  })
})

test("the check lists every open step at once, with its cause and the next command", async () => {
  await withMachine(async (machine) => {
    const dir = await setUpTool(
      machine,
      [
        instruction("no-example", { trigger: { when: { commandMatches: "go test" }, followUpAction: "Read." } }),
        instruction("other-command", {
          trigger: { when: { commandMatches: "go test" }, followUpAction: "Read." },
          example: { command: "go build ./..." },
        }),
        instruction("with-folder", {
          trigger: { when: { commandMatches: "\\./gradlew test" }, followUpAction: "Read." },
          example: { command: "./gradlew test" },
        }),
        instruction("other-tool", {
          trigger: { when: { tools: ["bash"], pathContains: ["cmd/"] }, followUpAction: "Read." },
          example: { path: "cmd/main.go" },
        }),
        instruction("too-early", {
          on: "prompt",
          trigger: { when: { commandMatches: "go test" }, followUpAction: "Read." },
          example: { command: "go test ./..." },
        }),
        instruction("arrives", { trigger: { when: { pathContains: ["cmd/"] }, followUpAction: "Read." }, example: { path: "cmd/main.go" } }),
      ],
      "# Rules\n\nThe entry point is `cmd/main.go`, the settings are in `cmd/settings.go`.\n",
    )
    const { status, openSteps, arriving } = await check(machine, dir)
    assert.equal(status, 1)
    assert.deepEqual(arriving, ["arrives"])
    assert.deepEqual(
      openSteps.map(({ step, summary }) => `${step}: ${summary}`),
      [
        'path: The path "cmd/settings.go" does not exist.',
        'instruction: The conditional instruction "no-example" has no example.',
        'instruction: The conditional instruction "other-command" does not arrive.',
        'instruction: The conditional instruction "with-folder" does not arrive.',
        'instruction: The conditional instruction "other-tool" does not arrive.',
        'instruction: The conditional instruction "too-early" does not arrive.',
      ],
    )
    const causes = openSteps.map((step) => step.cause)
    assert.ok(causes[0]!.startsWith("target:tool (targets/tool/AGENTS.md) names it"), causes[0])
    const correction = `; correct the trigger or the example in ${join(machine.playbook, "targets.json")}`
    assert.ok(causes[1]!.endsWith(`add "example": { "command": "…" }, { "path": "…" } or { "text": "…" } to it in ${join(machine.playbook, "targets.json")}`), causes[1])
    assert.equal(causes[2], `its trigger waits for commandMatches "go test"; tried with the command "go build ./..."${correction}`)
    assert.ok(causes[3]!.endsWith(`tried with the command "./gradlew test", which is read as "gradlew test"${correction}`), causes[3])
    assert.equal(causes[4], `its trigger waits for tools ["bash"]; tried with the path "cmd/main.go"${correction}`)
    assert.equal(causes[5], `it speaks on prompt, and a command happens only at tool.before and tool.after; tried with the command "go test ./..."${correction}`)
    // `targets set` would replace the whole handbook, so no step sends an agent there.
    assert.deepEqual([...new Set(openSteps.map((step) => step.next))], [`rizzstructions onboard '${dir}' --check`])

    const text = await machine.run(["onboard", dir, "--check"])
    assert.equal(text.status, 1)
    assert.ok(text.stdout.startsWith(`The onboarding of ${dir} has 6 open step(s):`))
    for (const { summary, cause, next } of openSteps) {
      for (const part of [summary, `Cause: ${cause}.`, `Next:  ${next}`]) assert.ok(text.stdout.includes(part), part)
    }
  })
})

test("a missing rules file is an open step until the file is written", async () => {
  await withMachine(async (machine) => {
    const dir = await setUpTool(machine, [])
    const rules = join(machine.playbook, "targets/tool/AGENTS.md")
    rmSync(rules)
    const { status, openSteps } = await check(machine, dir)
    assert.equal(status, 1)
    assert.equal(openSteps[0]?.cause, `the handbook names "targets/tool/AGENTS.md", and ${machine.playbook} has no such file; write the rules of the project into it`)
    writeFileSync(rules, "# Rules\n", "utf8")
    assert.equal((await check(machine, dir)).status, 0)
  })
})

test("the guide warns before its commands replace a handbook that exists", async () => {
  await withMachine(async (machine) => {
    const dir = await setUpTool(machine, [])
    machine.put({ "client/tool/go.mod": "module example.com/client/tool\n", "new/go.mod": "module example.com/new\n" })
    const warning = /^\*\*Stop: the playbook already holds a handbook `tool`\. The commands below replace it as a whole/m
    // The same project once more, and another project of the same name.
    for (const again of [dir, join(machine.home, "client/tool")]) {
      const { stdout } = await machine.run(["onboard", again])
      assert.match(stdout, warning)
      assert.ok(stdout.search(warning) < stdout.indexOf("### Step 3a"), "the warning stands before the first command")
      assert.ok(stdout.includes(`rizzstructions onboard '${again}' --check`))
      assert.ok(stdout.includes(`rizzstructions onboard '${again}' --id <project-id>`))
    }
    assert.ok(!(await machine.run(["onboard", join(machine.home, "new")])).stdout.includes("**Stop:"))
  })
})

test("the check tries what a command or a path can bring, and names the rest without calling it open", async () => {
  await withMachine(async (machine) => {
    const path = { example: { path: "cmd/main.go" } }
    const dir = await setUpTool(machine, [
      instruction("by-alternative", {
        trigger: { when: { commandMatches: "go test" }, any: [{ tools: ["Edit"], pathContains: ["cmd/"] }], followUpAction: "Read." },
        ...path,
      }),
      instruction("at-the-prompt", { on: ["prompt"], trigger: { when: { pathContains: ["cmd/"] }, followUpAction: "Read." }, ...path }),
      instruction("before-a-command", {
        on: "tool.before",
        trigger: { when: { tools: ["bash"], commandMatches: "^git push" }, followUpAction: "Read." },
        example: { command: "cd cmd && git push origin main" },
      }),
      instruction("this-computer", { env: [hostname()], trigger: { when: { pathContains: ["cmd/"] }, followUpAction: "Read." }, ...path }),
      instruction("words-of-the-developer", { on: "prompt", trigger: { when: { promptMatches: "release" }, followUpAction: "Read." } }),
      instruction("after-a-compaction", { on: "compaction", trigger: { when: { pathContains: ["cmd/"] }, followUpAction: "Read." } }),
      instruction("in-every-session", { on: "prompt" }),
      instruction("another-computer", { env: ["no-such-computer"], trigger: { when: { pathContains: ["cmd/"] }, followUpAction: "Read." } }),
      instruction("switched-off", { enabled: false, trigger: { when: { pathContains: ["cmd/"] }, followUpAction: "Read." } }),
    ])
    const result = await check(machine, dir)
    assert.deepEqual(result.openSteps, [])
    assert.equal(result.status, 0)
    assert.deepEqual(result.arriving, ["by-alternative", "at-the-prompt", "before-a-command", "this-computer"])
    assert.deepEqual(result.notTried, ["words-of-the-developer", "after-a-compaction", "in-every-session", "another-computer"])
  })
})

test("the check tries a written text where git can tell what was written, and elsewhere names what can never arrive", async () => {
  const waits = { trigger: { when: { addsText: "panic(" }, followUpAction: "Read." } }
  const instructions = [
    instruction("written", { ...waits, example: { text: "\tpanic(err)" } }),
    instruction("other-letters", { ...waits, example: { text: "Panic(" } }),
    instruction("before-the-call", { ...waits, on: "tool.before", example: { text: "panic(" } }),
    instruction("text-or-command", {
      trigger: { when: { addsText: "panic(" }, any: [{ commandMatches: "go vet" }], followUpAction: "Read." },
      example: { command: "go vet ./..." },
    }),
  ]
  await withMachine(async (machine) => {
    const dir = await setUpTool(machine, instructions)
    const playbook = join(machine.playbook, "targets.json")
    const elsewhere = await check(machine, dir)
    assert.deepEqual(elsewhere.arriving, ["text-or-command"])
    assert.deepEqual(
      elsewhere.openSteps.map(({ step, summary }) => `${step}: ${summary}`),
      ["written", "other-letters", "before-the-call"].map((id) => `instruction: The conditional instruction "${id}" can never arrive.`),
    )
    const { cause } = elsewhere.openSteps[0]!
    assert.ok(cause.startsWith(`it waits until "panic(" is written into a file, and only git can tell which lines were written, but ${dir} is in no git repository;`), cause)
    assert.ok(cause.includes(`replace it in ${playbook}: name the command or the path at which its rule matters, or write a reason`), cause)

    machine.put({ "tool/.git/": "" })
    const inRepository = await check(machine, dir)
    assert.deepEqual(inRepository.arriving, ["written", "text-or-command"])
    const correction = `; correct the trigger or the example in ${playbook}`
    assert.deepEqual(inRepository.openSteps.map((step) => step.cause), [
      `its trigger waits for addsText "panic("; tried with the written text "Panic("${correction}`,
      `it speaks on tool.before, and a written text is known only at tool.after; tried with the written text "panic("${correction}`,
    ])
  })
})

test("a path counts as existing from the project directory and from the root of its repository", async () => {
  await withMachine(async (machine) => {
    machine.put({ ".git/": "", "shared/rules.md": "" })
    const dir = await setUpTool(machine, [], "# Rules\n\nSee `cmd/main.go` and `shared/rules.md`, never `shared/gone.md`. The remote server is in `~/projects/board/README.md`.\n")
    const { openSteps } = await check(machine, dir)
    assert.deepEqual(openSteps.map((step) => step.summary), ['The path "shared/gone.md" does not exist.'])
  })
})

test("the check changes nothing and refuses an id", async () => {
  await withMachine(async (machine) => {
    const dir = await setUpTool(machine, [])
    const file = join(machine.playbook, "targets.json")
    const before = readFileSync(file, "utf8")
    assert.equal((await machine.run(["onboard", dir, "--check"])).status, 0)
    assert.equal(readFileSync(file, "utf8"), before)

    const refused = await machine.run(["onboard", dir, "--check", "--id", "tool"])
    assert.equal(refused.status, 2)
    assert.match(refused.stderr, /REFUSED: --check reads the handbooks that match the directory; leave out --id tool\./)
  })
})

const SESSIONS: Readonly<Record<AgenticIde, NodeJS.ProcessEnv>> = {
  "claude-code": { CLAUDE_CODE_SESSION_ID: "session-of-the-test" },
  opencode: { OPENCODE_SESSION_ID: "session-of-the-test" },
  codex: { CODEX_THREAD_ID: "session-of-the-test" },
  antigravity: { ANTIGRAVITY_CONVERSATION_ID: "session-of-the-test" },
}

test("the check names the step that activates the hooks until one has run, and the exit code stays the same", async () => {
  await withMachine(async (machine) => {
    const complete = await setUpTool(machine, [])
    machine.put({ "later/go.mod": "module example.com/later\n" })
    const open = join(machine.home, "later")
    assert.equal((await check(machine, complete)).activationStep, undefined, "a command outside of an agent session")

    for (const [ide, session] of Object.entries(SESSIONS) as [AgenticIde, NodeJS.ProcessEnv][]) {
      const step = IDE_PLUGIN_DESCRIPTIONS[ide].activationStep
      for (const [dir, status] of [[complete, 0], [open, 1]] as const) {
        const without = await check(machine, dir, session)
        assert.equal(without.status, status)
        assert.equal(without.activationStep, `run "rizzstructions init --yes --ide ${ide}" first, then ${step}`)
      }
      const text = await machine.run(["onboard", complete, "--check"], { env: session })
      assert.equal(text.status, 0)
      assert.ok(text.stdout.includes(`To activate the hooks, run "rizzstructions init --yes --ide ${ide}" first`), text.stdout)
    }

    // The plugin is installed, and the running session does not know it yet.
    assert.equal((await machine.run(["init", "--yes", "--ide", "claude-code"])).status, 0)
    assert.equal((await check(machine, complete, SESSIONS["claude-code"])).activationStep, "type /reload-plugins")

    // The first hook of the session leaves its trace.
    await createRizzstructionsTool({ env: machine.env, logDir: null }).handle({
      kind: "session.start",
      ide: "claude-code",
      sessionId: "session-of-the-test",
      cwd: complete,
    })
    assert.equal((await check(machine, complete, SESSIONS["claude-code"])).activationStep, undefined)
    assert.notEqual((await check(machine, complete, { CLAUDE_CODE_SESSION_ID: "another-session" })).activationStep, undefined)
  })
})

test("an example names a command, a path or a written text, and targets set keeps it", async () => {
  const withExample = (example: unknown) => [instruction("one", { trigger: { when: { pathContains: ["a/"] }, followUpAction: "Read." }, example: example as never })]
  for (const example of [{ command: "go test" }, { path: "a/b.go" }, { text: "panic(" }, { command: "go test", path: "a/b.go" }, undefined]) {
    assert.equal(validateInstructions(withExample(example), "tool"), undefined, JSON.stringify(example))
  }
  for (const [example, message] of [
    ["go test", /must be an object/],
    [["go test"], /must be an object/],
    [null, /must be an object/],
    [{}, /names no command, no path and no text/],
    [{ command: " " }, /names no command, no path and no text/],
    [{ path: 5 }, /names no command, no path and no text/],
    [{ text: "" }, /names no command, no path and no text/],
    [{ comand: "go test" }, /has the unknown field\(s\) comand/],
  ] as const) {
    const error = validateInstructions(withExample(example), "tool") ?? ""
    assert.match(error, message)
    assert.match(error, /write \{ "command": "<command>" \}, \{ "path": "<path>" \} or \{ "text": "<written text>" \}\.$/)
  }

  await withMachine(async (machine) => {
    machine.put({ "tool/go.mod": "module example.com/tool\n" })
    assert.equal((await machine.run(["init", "--yes", "--ide", "none"])).status, 0)
    await followGuide(machine, join(machine.home, "tool"))
    const stored = JSON.parse(readFileSync(join(machine.playbook, "targets.json"), "utf8")) as TargetRegistry
    assert.ok(JSON.stringify(stored.targets?.tool).includes('"example":{"path":'))
  })
})
