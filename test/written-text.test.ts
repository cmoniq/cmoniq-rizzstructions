import assert from "node:assert/strict"
import { chmodSync, existsSync, readFileSync } from "node:fs"
import { delimiter, join } from "node:path"
import test from "node:test"
import { createClaudeCodeAdapter, runHook, writeFocus } from "@cmoniq/cmoniq-ide-adapter"
import { createRizzstructionsTool, startRizzstructionsService } from "../src/index.js"
import { makeOnboardingMachine, type OnboardingMachine, type RuleFileEntry } from "./fixtures/onboarding-machine.js"
import { GitProject } from "./git-project.js"

/**
 * A rule with a text reaches the agent after the call that wrote the text into a file (`SRQ-RIZ-100`).
 *
 * Every test goes the whole way: `rizzstructions targets set` writes the rule, the hook of Claude Code
 * reports the calls, and the files really change between the two events of a call.
 */

const SESSION = "written-text"

const GATHER: RuleFileEntry = { file: "AGENTS.md", quote: "Use collect(), because gather() loses errors.", text: "asyncio.gather(" }
const CAST: RuleFileEntry = { file: "docs/STYLE.md", quote: "Write a type guard and no cast.", text: " as any" }
const FORBIDDEN = "await asyncio.gather(a, b)\n"

/** A tool call of Claude Code. It runs in the shop unless it names another directory. */
interface Call {
  readonly tool: string
  readonly input: Readonly<Record<string, string>>
  readonly cwd?: string
}

const bash = (command: string, cwd?: string): Call => ({ tool: "Bash", input: { command }, ...(cwd ? { cwd } : {}) })

class Shop {
  private constructor(
    readonly machine: OnboardingMachine,
    readonly project: GitProject,
    private readonly serviceUrl: string,
  ) {}

  /** Runs a session in a repository whose handbook holds these rules. */
  static async run(rules: readonly RuleFileEntry[], body: (shop: Shop) => Promise<void>): Promise<void> {
    const machine = makeOnboardingMachine()
    const project = new GitProject(join(machine.home, "shop"))
    let service: Awaited<ReturnType<typeof startRizzstructionsService>> | undefined
    try {
      machine.put({
        ".config/rizzstructions/targets.json": '{ "targets": {} }',
        ".config/rizzstructions/targets/shop/AGENTS.md": "# Shop\n",
        "shop/.gitignore": "build/\ntree/\n",
        "shop/src/app.py": "import asyncio\n",
      })
      project.git("init", "-q", "-b", "main")
      project.commit("long ago")
      const document = { description: "The shop.", rules: "targets/shop/AGENTS.md", rulesBrief: "Brief.", rulesNudge: "Nudge.", match: { paths: [project.dir] }, ruleFiles: rules }
      const set = await machine.run(["targets", "set", "shop", "--stdin"], { stdin: JSON.stringify(document) })
      assert.equal(set.status, 0, set.stderr)
      service = await startRizzstructionsService({ configDir: machine.playbook, port: 0, announce: false, env: machine.env })
      const shop = new Shop(machine, project, service.url)
      await shop.prompt()
      await body(shop)
    } finally {
      await service?.close()
      machine.cleanup()
    }
  }

  async prompt(): Promise<void> {
    await this.hook("UserPromptSubmit", { prompt: "Please go on.", cwd: this.project.dir })
  }

  /** A call that changes the files in this way and then fails: Claude Code reports its end with another hook. */
  async fail({ tool, input, cwd = this.project.dir }: Call, effect: () => void = () => {}): Promise<string> {
    const call = { tool_name: tool, tool_input: input, cwd }
    const before = await this.hook("PreToolUse", call)
    effect()
    return before + (await this.hook("PostToolUseFailure", { ...call, error: "Exit code 1" }))
  }

  /** What the agent reads about a call that changes the files in this way. */
  async call({ tool, input, cwd = this.project.dir }: Call, effect: () => void = () => {}): Promise<string> {
    const call = { tool_name: tool, tool_input: input, cwd }
    const before = await this.hook("PreToolUse", call)
    effect()
    return before + (await this.hook("PostToolUse", { ...call, tool_response: "ok" }))
  }

  /** What the agent reads about two calls of which the first one ends while the second one still runs. */
  async overlap(first: Call, effectOfFirst: () => void, second: Call, effectOfSecond: () => void): Promise<string> {
    const [one, two] = [first, second].map(({ tool, input }) => ({ tool_name: tool, tool_input: input, cwd: this.project.dir }))
    let answers = await this.hook("PreToolUse", one!)
    answers += await this.hook("PreToolUse", two!)
    effectOfFirst()
    answers += await this.hook("PostToolUse", { ...one, tool_response: "ok" })
    effectOfSecond()
    return answers + (await this.hook("PostToolUse", { ...two, tool_response: "ok" }))
  }

  private async hook(event: string, payload: Readonly<Record<string, unknown>>): Promise<string> {
    const env = { ...this.machine.env, RIZZSTRUCTIONS_SERVICE_URL: this.serviceUrl, RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0" }
    // Before a session records a focus, rizzstructions refuses every call that may write a file.
    writeFocus(SESSION, { requests: [], abilities: [], setAt: 1, toolCalls: 0 }, env)
    const { stdout } = await runHook({
      adapter: createClaudeCodeAdapter(),
      tools: [createRizzstructionsTool({ env, logDir: null })],
      payload: { hook_event_name: event, session_id: SESSION, ...payload },
    })
    return stdout
  }
}

const writesInShop = ({ project }: Shop) => project.write("src/new.py", FORBIDDEN)

/** The calls that write the text, and what each one does to the files. */
const WRITING: Record<string, { readonly call: (shop: Shop) => Call; readonly effect: (shop: Shop) => void }> = {
  "the tool for a new file": { call: ({ project }) => ({ tool: "Write", input: { file_path: join(project.dir, "src/new.py"), content: FORBIDDEN } }), effect: writesInShop },
  "the tool for a change": {
    call: ({ project }) => ({ tool: "Edit", input: { file_path: join(project.dir, "src/app.py"), old_string: "import asyncio\n", new_string: `import asyncio\n${FORBIDDEN}` } }),
    effect: ({ project }) => project.write("src/app.py", `import asyncio\n${FORBIDDEN}`),
  },
  "a tool of an MCP server": { call: ({ project }) => ({ tool: "mcp__files__write_file", input: { path: join(project.dir, "src/new.py") } }), effect: writesInShop },
  "a command that does not show what it writes": { call: () => bash("python3 tools/generate.py"), effect: writesInShop },
  "a command that writes and commits": {
    call: () => bash("python3 tools/generate.py && git add -A && git commit -m generate"),
    effect: (shop) => {
      writesInShop(shop)
      shop.project.commit()
    },
  },
  "a command that enters another repository": {
    call: () => bash("cd ../blog && python3 generate.py"),
    effect: ({ machine }) => machine.put({ "blog/new.py": FORBIDDEN }),
  },
  "a command in a linked worktree": {
    call: ({ project }) => bash("python3 tools/generate.py", join(project.dir, "tree/src")),
    effect: ({ project }) => project.write("tree/src/new.py", FORBIDDEN),
  },
}

/** The calls that do not write the text into a file of a repository. */
const OTHER: typeof WRITING = {
  "the tool writes something else": {
    call: ({ project }) => ({ tool: "Write", input: { file_path: join(project.dir, "src/new.py"), content: "await collect(a, b)\n" } }),
    effect: ({ project }) => project.write("src/new.py", "await collect(a, b)\n"),
  },
  "a command searches the text": { call: () => bash('grep -rn "asyncio.gather(" src'), effect: () => {} },
  "a commit message holds the text": {
    call: () => bash('git commit --allow-empty -m "Remove asyncio.gather("'),
    effect: ({ project }) => project.git("commit", "-q", "--allow-empty", "-m", "Remove asyncio.gather("),
  },
  "a branch with the text is checked out": { call: () => bash("git switch old"), effect: ({ project }) => project.git("switch", "-q", "old") },
  "git ignores the file": { call: () => bash("make"), effect: ({ project }) => project.write("build/new.py", FORBIDDEN) },
  "the file is in no repository": { call: () => bash("cd ../notes && python3 generate.py"), effect: ({ machine }) => machine.put({ "notes/new.py": FORBIDDEN }) },
}

/** A second repository, a linked worktree, and a branch on which somebody wrote the text long ago. */
function addNeighbours({ machine, project }: Shop): void {
  machine.put({ "blog/": "", "notes/": "" })
  new GitProject(join(machine.home, "blog")).git("init", "-q")
  project.git("switch", "-q", "-c", "old")
  project.write("src/old.py", FORBIDDEN)
  project.commit("long ago")
  project.git("switch", "-q", "main")
  project.git("worktree", "add", "-q", "-b", "side", join(project.dir, "tree"))
}

for (const [name, { call, effect }] of Object.entries(WRITING)) {
  test(`a rule arrives after a call that writes its text: ${name}`, () =>
    Shop.run([GATHER, CAST], async (shop) => {
      addNeighbours(shop)
      const answer = await shop.call(call(shop), () => effect(shop))
      assert.ok(answer.includes(GATHER.quote!), answer)
      assert.ok(answer.includes('You have just written \\"asyncio.gather(\\" into a file.'), answer)
      assert.ok(!answer.includes(CAST.quote!), "the text of the other rule was not written")
    }))
}

for (const [name, { call, effect }] of Object.entries(OTHER)) {
  test(`a rule stays away when its text is not written: ${name}`, () =>
    Shop.run([GATHER], async (shop) => {
      addNeighbours(shop)
      assert.equal((await shop.call(call(shop), () => effect(shop))).includes(GATHER.quote!), false)
    }))
}

test("a rule arrives once per message of the developer, however often its text is written", () =>
  Shop.run([GATHER], async (shop) => {
    const arrivesWith = async (name: string) => (await shop.call(bash("make"), () => shop.project.write(name, FORBIDDEN))).includes(GATHER.quote!)
    assert.deepEqual([await arrivesWith("a.py"), await arrivesWith("b.py")], [true, false])
    await shop.prompt()
    assert.equal((await shop.call(bash("npm test"))).includes(GATHER.quote!), false, "what was written before the message is old")
    assert.equal(await arrivesWith("c.py"), true)
  }))

test("a rule arrives with the next call when the call that wrote its text has failed", () =>
  Shop.run([GATHER], async (shop) => {
    addNeighbours(shop)
    const failing = bash("cd ../blog && python3 generate.py && npm test")
    assert.ok(!(await shop.fail(failing, () => shop.machine.put({ "blog/new.py": FORBIDDEN }))).includes(GATHER.quote!))
    const reading = { tool: "Read", input: { file_path: join(shop.project.dir, "src/app.py") } }
    assert.ok((await shop.call(reading)).includes(GATHER.quote!))
    await shop.prompt()
    assert.ok(!(await shop.call(reading)).includes(GATHER.quote!), "the lines of the failed call are seen only once")
  }))

test("what the developer writes before the next message brings no rule, also after a failed call", () =>
  Shop.run([GATHER], async (shop) => {
    await shop.fail(bash("npm test"))
    shop.project.write("src/by-hand.py", FORBIDDEN)
    await shop.prompt()
    assert.ok(!(await shop.call(bash("npm test"))).includes(GATHER.quote!))
  }))

test("a line that somebody writes between two calls brings no rule", () =>
  Shop.run([GATHER], async (shop) => {
    await shop.call(bash("npm test"))
    shop.project.write("src/by-hand.py", FORBIDDEN)
    assert.ok(!(await shop.call(bash("npm test"))).includes(GATHER.quote!))
  }))

test("two calls at the same time both bring the rule of the text they wrote", () =>
  Shop.run([GATHER, CAST], async (shop) => {
    const [first, second] = [bash("python3 a.py"), bash("node b.js")]
    const { project } = shop
    const answers = await shop.overlap(first, () => project.write("a.py", FORBIDDEN), second, () => project.write("b.ts", "const x = y as any\n"))
    assert.ok(answers.includes(GATHER.quote!), answers)
    assert.ok(answers.includes(CAST.quote!), answers)
  }))

test("a repository that git cannot read is named once, and the rules arrive for the others", () =>
  Shop.run([GATHER], async (shop) => {
    shop.machine.put({ "broken/.git/": "" })
    const both = bash("cp ../broken/a.py src/")
    const first = await shop.call(both, () => shop.project.write("src/a.py", FORBIDDEN))
    assert.match(first, /git did not compare the files of [^\n]*broken\./)
    assert.match(first, /The cause was: [^"]*not a git repository/)
    assert.ok(first.includes(GATHER.quote!), "the shop is still compared")
    assert.doesNotMatch(await shop.call(both), /git did not compare/)
  }))

test("a session without a rule on a text compares nothing", () =>
  Shop.run([{ file: "AGENTS.md", quote: "Never edit the lock file.", path: "uv.lock" }], async (shop) => {
    shop.machine.put({ "broken/.git/": "" })
    assert.doesNotMatch(await shop.call(bash("cp ../broken/a.py src/")), /git did not compare/)
  }))

test("a repository that is too slow to compare costs time once in a turn", { skip: process.platform === "win32" }, () =>
  Shop.run([GATHER], async (shop) => {
    const log = join(shop.machine.home, "git-calls")
    const countComparisons = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").length - 1 : 0)
    const saved = process.env.PATH
    // Only the comparison is slow: it is the one that asks git to leave the index alone.
    shop.machine.put({ "bin/git": `#!/bin/sh\ncase "$*" in *--no-optional-locks*) echo called >> '${log}'; exec sleep 30;; esac\nPATH='${saved}' exec git "$@"\n` })
    chmodSync(join(shop.machine.home, "bin/git"), 0o755)
    process.env.PATH = `${join(shop.machine.home, "bin")}${delimiter}${saved}`
    try {
      assert.match(await shop.call(bash("make")), /The cause was: the comparison took longer than \d+ ms/)
      const inFirstCall = countComparisons()
      assert.ok(inFirstCall > 0)
      await shop.call(bash("make"))
      assert.equal(countComparisons(), inFirstCall, "the next call of the turn does not ask again")
      await shop.prompt()
      await shop.call(bash("make"))
      assert.ok(countComparisons() > inFirstCall, "the next turn does")
    } finally {
      process.env.PATH = saved
    }
  }))
