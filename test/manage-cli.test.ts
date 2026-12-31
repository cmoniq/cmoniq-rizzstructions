import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { startRizzstructionsUiServer, type TargetRegistry } from "../src/index.js"
import { runCliInProcess, type CliRunResult } from "./in-process-cli.js"

/**
 * The commands of the command line that work on the registry.
 *
 * They read the registry of a config dir, change it and write it back through the one save
 * path the studio uses. These tests check that the registry on the disk is what the command
 * said, and that the studio and the command line write the same registry.
 */

/** Run the command line of the tool (in-process unless `stdin` is piped). */
function run(args: readonly string[], stdin?: string): Promise<CliRunResult> {
  return runCliInProcess(args, stdin !== undefined ? { stdin } : {})
}

/** A config dir with a registry in it. */
function configDir(registry: unknown = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "rizz-manage-"))
  writeFileSync(join(dir, "targets.json"), `${JSON.stringify(registry, null, 2)}\n`, "utf8")
  return dir
}

/** The registry as it stands on the disk. */
function onDisk(dir: string): TargetRegistry {
  return JSON.parse(readFileSync(join(dir, "targets.json"), "utf8")) as TargetRegistry
}

const REMINDER = {
  title: "PRECISE CHANGES",
  priority: "high",
  forms: { full: "The long rule.", brief: "The short rule.", nudge: "The shortest rule." },
}

test("the command line writes a reminder into the registry (WF-RIZ-08)", async () => {
  const dir = configDir()
  const answer = await run(["reminder", "set", "precise", "--json", JSON.stringify(REMINDER), "--config", dir])

  assert.equal(answer.status, 0, answer.stderr)
  const reminders = onDisk(dir).general?.reminders ?? []
  assert.equal(reminders.length, 1)
  assert.equal(reminders[0].id, "precise")
  assert.equal(reminders[0].title, "PRECISE CHANGES")
  assert.equal(reminders[0].forms.brief, "The short rule.")
})

test("the command line keeps the situation of a reminder, and refuses one that nothing can bring", async () => {
  const dir = configDir()
  const waiting = { ...REMINDER, situation: "you commit a change", triggers: [{ commandMatches: "git commit" }] }
  const answer = await run(["reminder", "set", "precise", "--json", JSON.stringify(waiting), "--config", dir])
  assert.equal(answer.status, 0, answer.stderr)
  const [written] = onDisk(dir).general?.reminders ?? []
  assert.equal(written.situation, waiting.situation)
  assert.deepEqual(written.triggers, waiting.triggers)

  const lost = await run(["reminder", "set", "lost", "--json", JSON.stringify({ ...REMINDER, situation: "you commit a change" }), "--config", dir])
  assert.equal(lost.status, 1)
  assert.match(lost.stderr, /names a situation and no trigger/)
  assert.deepEqual(onDisk(dir).general?.reminders?.map(({ id }) => id), ["precise"])
})

test("the command line takes the document of a reminder from stdin", async () => {
  const dir = configDir()
  const answer = await run(["reminder", "set", "precise", "--stdin", "--config", dir], JSON.stringify(REMINDER))

  assert.equal(answer.status, 0, answer.stderr)
  const reminders = onDisk(dir).general?.reminders ?? []
  assert.equal(reminders.length, 1)
  assert.equal(reminders[0].id, "precise")
})

test("the command line installs a starter reminder when it is enabled", async () => {
  const dir = configDir()
  const answer = await run(["reminder", "enable", "simplicity-first", "--config", dir])

  assert.equal(answer.status, 0, answer.stderr)
  const reminders = onDisk(dir).general?.reminders ?? []
  assert.equal(reminders.length, 1)
  assert.equal(reminders[0].id, "simplicity-first")
  assert.equal(reminders[0].enabled, true)
})

test("the command line switches a reminder off and takes it out of the registry", async () => {
  const dir = configDir({
    general: { reminders: [{ id: "precise", title: "PRECISE", forms: { full: "a", brief: "b", nudge: "c" } }] },
  })

  const disabled = await run(["reminder", "disable", "precise", "--config", dir])
  assert.equal(disabled.status, 0, disabled.stderr)
  assert.equal(onDisk(dir).general?.reminders?.[0].enabled, false)

  const removed = await run(["reminder", "remove", "precise", "--config", dir])
  assert.equal(removed.status, 0, removed.stderr)
  assert.equal((onDisk(dir).general?.reminders ?? []).length, 0)
})

test("the command line refuses a reminder it does not know and a set without a document", async () => {
  const dir = configDir()

  const unknown = await run(["reminder", "enable", "nonsense", "--config", dir])
  assert.equal(unknown.status, 1)
  assert.equal(unknown.stdout, "")
  assert.ok(unknown.stderr.includes('the reminder "nonsense" was not enabled'))

  const without = await run(["reminder", "set", "precise", "--config", dir])
  assert.equal(without.status, 2)
  assert.ok(without.stderr.includes("--json <json>"))
  assert.ok(without.stderr.includes("--stdin"))
})

test("the command line writes the rules file of a starter domain when it is enabled", async () => {
  const dir = configDir()
  const answer = await run(["domain", "enable", "web-design", "--config", dir])

  assert.equal(answer.status, 0, answer.stderr)
  assert.ok(onDisk(dir).domains?.["web-design"])
  const rules = join(dir, "domains", "web-design", "AGENTS.md")
  assert.ok(existsSync(rules), "the rules file of the domain is not there")
  assert.ok(readFileSync(rules, "utf8").includes("Web Design"))
})

test("the command line takes a domain out of the registry and deletes its rules file", async () => {
  const dir = configDir()
  assert.equal((await run(["domain", "enable", "web-design", "--config", dir])).status, 0)

  const disabled = await run(["domain", "disable", "web-design", "--config", dir])
  assert.equal(disabled.status, 0, disabled.stderr)
  assert.equal(onDisk(dir).domains?.["web-design"], undefined)
  assert.ok(existsSync(join(dir, "domains", "web-design", "AGENTS.md")), "the rules file stays")

  const removed = await run(["domain", "remove", "web-design", "--config", dir])
  assert.equal(removed.status, 1, "the domain is not in the registry any more")
})

test("the command line writes a domain and deletes its rules file when it is removed", async () => {
  const dir = configDir()
  const answer = await run([
    "domain",
    "set",
    "my-domain",
    "--json",
    JSON.stringify({
      description: "The craft of my domain.",
      rules: "domains/my-domain/AGENTS.md",
      rulesBrief: "The brief of my domain.",
      rulesNudge: "The nudge of my domain.",
      rulesMarkdown: "# My domain\n",
    }),
    "--config",
    dir,
  ])

  assert.equal(answer.status, 0, answer.stderr)
  assert.equal(onDisk(dir).domains?.["my-domain"]?.description, "The craft of my domain.")
  assert.ok(existsSync(join(dir, "domains", "my-domain", "AGENTS.md")))

  const removed = await run(["domain", "remove", "my-domain", "--config", dir])
  assert.equal(removed.status, 0, removed.stderr)
  assert.equal(onDisk(dir).domains?.["my-domain"], undefined)
  assert.equal(existsSync(join(dir, "domains", "my-domain", "AGENTS.md")), false)
})

test("the command line writes a target into the registry and takes it out again", async () => {
  const dir = configDir()
  const set = await run([
    "targets",
    "set",
    "board",
    "--json",
    JSON.stringify({ colour: "error", description: "The remote server of the house.", match: { hosts: ["192.0.2.10"] } }),
    "--config",
    dir,
  ])

  assert.equal(set.status, 0, set.stderr)
  assert.equal(onDisk(dir).targets?.board?.colour, "error")

  const removed = await run(["targets", "remove", "board", "--config", dir])
  assert.equal(removed.status, 0, removed.stderr)
  assert.equal(onDisk(dir).targets?.board, undefined)
})

test("the command line writes and lists the situation a skill waits for", async () => {
  const dir = configDir()
  const skill = { description: "D.", content: "The body.", brief: "B.", nudge: "N.", situation: "you style a page", triggers: [{ pathContains: [".css"] }] }
  const answer = await run(["skill", "set", "my-skill", "--json", JSON.stringify(skill), "--config", dir])
  assert.equal(answer.status, 0, answer.stderr)
  assert.equal(onDisk(dir).skills?.["my-skill"]?.situation, "you style a page")

  const listed = JSON.parse((await run(["skill", "list", "--json", "--config", dir])).stdout) as { skills: { id: string; situation?: string }[] }
  assert.equal(listed.skills.find((entry) => entry.id === "my-skill")?.situation, "you style a page")
})

test("SRQ-RIZ-044: skill set with a refused entry leaves the existing skill file unchanged and creates no orphan file", async () => {
  const dir = configDir()
  const valid = { description: "D.", content: "Original skill body.", brief: "Old brief.", nudge: "Old nudge." }
  assert.equal((await run(["skill", "set", "my-skill", "--json", JSON.stringify(valid), "--config", dir])).status, 0)
  const existingBody = join(dir, "general", "skills", "my-skill", "SKILL.md")
  const beforeText = readFileSync(existingBody, "utf8")

  const refusedUpdate = await run([
    "skill",
    "set",
    "my-skill",
    "--json",
    JSON.stringify({ description: "D.", content: "Replaced body.", brief: "New brief.", nudge: "New nudge.", situation: "you edit css" }),
    "--config",
    dir,
  ])
  assert.equal(refusedUpdate.status, 1)
  assert.match(refusedUpdate.stderr, /names a situation and no trigger/)
  assert.equal(readFileSync(existingBody, "utf8"), beforeText)
  assert.equal(onDisk(dir).skills?.["my-skill"]?.brief, "Old brief.")

  const refusedNew = await run([
    "skill",
    "set",
    "orphan-skill",
    "--json",
    JSON.stringify({ description: "D.", content: "Orphan body.", brief: "B.", nudge: "N.", situation: "you edit css" }),
    "--config",
    dir,
  ])
  assert.equal(refusedNew.status, 1)
  assert.equal(existsSync(join(dir, "general", "skills", "orphan-skill", "SKILL.md")), false)
})

test("the command line writes the body of a skill and the entry of the registry", async () => {
  const dir = configDir()
  const answer = await run([
    "skill",
    "set",
    "my-skill",
    "--json",
    JSON.stringify({
      description: "The craft of my skill.",
      content: "# My skill\n\nThe body of the skill.\n",
      brief: "The brief of my skill.",
      nudge: "The nudge of my skill.",
      priority: "normal",
    }),
    "--config",
    dir,
  ])

  assert.equal(answer.status, 0, answer.stderr)
  assert.equal(onDisk(dir).skills?.["my-skill"]?.brief, "The brief of my skill.")
  const body = join(dir, "general", "skills", "my-skill", "SKILL.md")
  assert.ok(existsSync(body), "the body of the skill is not there")
  assert.ok(readFileSync(body, "utf8").includes("The body of the skill."))

  const listed = await run(["skill", "list", "--config", dir])
  assert.equal(listed.status, 0, listed.stderr)
  assert.ok(listed.stdout.includes("my-skill"))

  const removed = await run(["skill", "remove", "my-skill", "--config", dir])
  assert.equal(removed.status, 0, removed.stderr)
  assert.equal(onDisk(dir).skills?.["my-skill"], undefined)
  assert.equal(existsSync(body), false, "the body of the skill stays")
})

test("removing a skill takes it out of every scope, so that the playbook stays valid", async () => {
  const skills = ["my-skill", "other-skill"]
  const entry = { brief: "b", nudge: "n" }
  const dir = configDir({
    general: { alwaysSkills: skills, skills },
    targets: { board: { skills }, shop: { scopes: { develop: { skills }, use: { skills } } } },
    domains: { testing: { skills } },
    skills: { "my-skill": entry, "other-skill": entry },
  })
  const removed = await run(["skill", "remove", "my-skill", "--config", dir])
  assert.equal(removed.status, 0, removed.stderr)

  const left = ["other-skill"]
  assert.deepEqual(onDisk(dir), {
    general: { alwaysSkills: left, skills: left },
    targets: { board: { skills: left }, shop: { scopes: { develop: { skills: left }, use: { skills: left } } } },
    domains: { testing: { skills: left } },
    skills: { "other-skill": entry },
  })
  assert.equal((await run(["validate", "--config", dir])).status, 0)
})

test("a skill that cannot be removed keeps its body", async () => {
  const dir = configDir({ skills: { "my-skill": { brief: "b", nudge: "n" } }, focusProfiles: { mine: ["skill:my-skill"] } })
  const body = join(dir, "general", "skills", "my-skill", "SKILL.md")
  mkdirSync(dirname(body), { recursive: true })
  writeFileSync(body, "---\nname: my-skill\ndescription: mine\n---\nThe body.\n", "utf8")

  const refused = await run(["skill", "remove", "my-skill", "--config", dir])
  assert.equal(refused.status, 1)
  assert.match(refused.stderr, /focus profile "mine"/)
  assert.ok(existsSync(body), "the body went although the skill stays")
  assert.ok(onDisk(dir).skills?.["my-skill"])
})

test("the command line validates the registry of a config dir and a file", async () => {
  const dir = configDir({ general: { reminders: [] } })
  const answer = await run(["validate", "--config", dir])

  assert.equal(answer.status, 0, answer.stderr)
  assert.ok(answer.stdout.includes("is a valid registry"))

  const broken = mkdtempSync(join(tmpdir(), "rizz-manage-broken-"))
  const path = join(broken, "targets.json")
  writeFileSync(path, JSON.stringify({ targets: { board: { colour: "not-a-colour" } } }), "utf8")
  const refused = await run(["validate", "--file", path])

  assert.equal(refused.status, 1)
  assert.ok(refused.stderr.includes("not a valid registry"))
  assert.ok(refused.stderr.includes("not-a-colour"))
})

test("the read commands of the registry answer with a JSON document", async () => {
  const dir = configDir({
    targets: { board: { colour: "error", description: "The remote server of the house." } },
    general: { reminders: [{ id: "precise", title: "PRECISE", forms: { full: "a", brief: "b", nudge: "c" } }] },
  })

  const list = await run(["targets", "list", "--json", "--config", dir])
  assert.equal(list.status, 0, list.stderr)
  const listed = JSON.parse(list.stdout) as { command: string; targets: Array<{ id: string }> }
  assert.equal(listed.command, "targets list")
  assert.equal(listed.targets[0].id, "board")

  const describe = await run(["targets", "describe", "board", "--json", "--config", dir])
  assert.equal(describe.status, 0, describe.stderr)
  const described = JSON.parse(describe.stdout) as { command: string; id: string; description: string }
  assert.equal(described.command, "targets describe")
  assert.equal(described.id, "board")
  assert.ok(described.description.includes("The remote server of the house."))

  const test = await run(["targets", "test", "--text", "the remote server of the house", "--json", "--config", dir])
  assert.equal(test.status, 0, test.stderr)
  const tested = JSON.parse(test.stdout) as { command: string; develop: string[] }
  assert.equal(tested.command, "targets test")

  const reminders = await run(["reminder", "list", "--json", "--config", dir])
  assert.equal(reminders.status, 0, reminders.stderr)
  const listedReminders = JSON.parse(reminders.stdout) as { command: string; reminders: Array<{ id: string }> }
  assert.equal(listedReminders.command, "reminder list")
  assert.equal(listedReminders.reminders[0].id, "precise")
})

/** A step of a session as the service writes it into the history. */
function step(session: string, at: number, deliveries: readonly string[], transitions: readonly string[] = []): string {
  return JSON.stringify({
    seq: 1,
    at,
    program: "claude-code",
    session,
    step: 1,
    moment: "tool.after",
    scopes: {},
    activePrompts: [],
    transitions: transitions.map((id) => ({ id, kind: "left", reason: "window-closed" })),
    deliveries: deliveries.map((id) => ({ id, form: "full", reason: "entered", tokens: 3, text: "THE TEXT OF AN INSTRUCTION" })),
  })
}

/** A history folder with the files of two sessions, and the bytes of every file. */
function historyOfTwoSessions(): { dir: string; bytes: () => Record<string, string> } {
  const dir = mkdtempSync(join(tmpdir(), "rizz-manage-trace-"))
  writeFileSync(join(dir, "claude-code__ses_1.jsonl"), `${step("ses_1", 1000, ["precise"])}\n${step("ses_1", 3000, ["worktrees"], ["precise"])}\n`, "utf8")
  writeFileSync(join(dir, "claude-code__ses_2.jsonl"), `${step("ses_2", 2000, ["general", "breath"])}\nhalf a rec`, "utf8")
  const bytes = () => Object.fromEntries(readdirSync(dir).sort().map((name) => [name, readFileSync(join(dir, name), "utf8")]))
  return { dir, bytes }
}

interface Traced {
  command: string
  entries: Array<{ at: number; sessionID: string; program: string; ruleId: string; event: string; action: string; form?: string; reason?: string; text?: string }>
}

test("the trace command reads the history of the service: one entry per delivery and per transition, oldest first", async () => {
  const { dir, bytes } = historyOfTwoSessions()
  const before = bytes()

  const answer = await run(["trace", "--history", dir, "--json"])

  assert.equal(answer.status, 0, answer.stderr)
  const traced = JSON.parse(answer.stdout) as Traced
  assert.equal(traced.command, "trace")
  assert.deepEqual(
    traced.entries.map(({ at, sessionID, ruleId, action }) => `${at} ${sessionID} ${ruleId} ${action}`),
    ["1000 ses_1 precise delivered", "2000 ses_2 general delivered", "2000 ses_2 breath delivered", "3000 ses_1 worktrees delivered", "3000 ses_1 precise left"],
  )
  assert.deepEqual(traced.entries[0], {
    at: 1000,
    sessionID: "ses_1",
    program: "claude-code",
    ruleId: "precise",
    event: "tool.after",
    action: "delivered",
    form: "full",
    reason: "entered",
    evidence: "selection-only",
  })
  assert.equal(traced.entries.at(-1)?.reason, "window-closed")
  assert.equal(answer.stdout.includes("THE TEXT OF AN INSTRUCTION"), false)
  assert.deepEqual(bytes(), before)
})

test("the trace command keeps the entries of one session and the last entries", async () => {
  const { dir } = historyOfTwoSessions()

  const ofSession = JSON.parse((await run(["trace", "--history", dir, "--session", "ses_2", "--json"])).stdout) as Traced
  assert.deepEqual(ofSession.entries.map(({ ruleId }) => ruleId), ["general", "breath"])

  const last = JSON.parse((await run(["trace", "--history", dir, "--tail", "2", "--json"])).stdout) as Traced
  assert.deepEqual(last.entries.map(({ ruleId, action }) => `${ruleId} ${action}`), ["worktrees delivered", "precise left"])

  const text = await run(["trace", "--history", dir, "--tail", "1"])
  assert.equal(text.stdout.trim(), "1970-01-01T00:00:03.000Z [left] precise on=tool.after ses=claude-code/ses_1 reason=window-closed")
})

test("the trace command refuses the log it read before, and names the history", async () => {
  const answer = await run(["trace", "--log", "/tmp/trace.log", "--json"])
  assert.equal(answer.status, 2)
  assert.match(answer.stderr, /--log/)
  assert.match(answer.stderr, /--history/)

  for (const usage of [await run(["--help"]), await run(["trace", "--help"])]) {
    assert.match(usage.stdout, /trace \[--session <id>\] \[--tail <n>\] \[--history <dir>\] \[--opening\] \[--json\]/)
  }

  const wrongTail = await run(["trace", "--tail", "many"])
  assert.equal(wrongTail.status, 2)
  assert.match(wrongTail.stderr, /REFUSED: --tail is "many"/)
})

test("the trace command says where it found no history", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "rizz-manage-trace-")), "history")
  const answer = await run(["trace", "--history", dir])
  assert.equal(answer.status, 0, answer.stderr)
  assert.match(answer.stdout, new RegExp(`No history of a session found in ${dir}`))
  assert.deepEqual(JSON.parse((await run(["trace", "--history", dir, "--json"])).stdout), { command: "trace", entries: [] })
})

test("the studio and the command line write the same registry", async () => {
  const registry: TargetRegistry = {
    general: {
      reminders: [
        { id: "precise", title: "PRECISE CHANGES", enabled: true, forms: { full: "a", brief: "b", nudge: "c" } },
      ],
    },
    targets: { board: { colour: "error", description: "The remote server of the house." } },
  }

  const studioDir = configDir()
  const studio = await startRizzstructionsUiServer({ configDir: studioDir, port: 0 })
  try {
    const res = await fetch(`${studio.url}/api/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": studio.token },
      body: JSON.stringify({ registry }),
    })
    assert.equal(res.status, 200)
  } finally {
    await studio.close()
  }

  const cliDir = configDir()
  const reminder = await run(["reminder", "set", "precise", "--json", JSON.stringify(registry.general?.reminders?.[0]), "--config", cliDir])
  assert.equal(reminder.status, 0, reminder.stderr)
  const target = await run([
    "targets",
    "set",
    "board",
    "--json",
    JSON.stringify({ colour: "error", description: "The remote server of the house." }),
    "--config",
    cliDir,
  ])
  assert.equal(target.status, 0, target.stderr)

  assert.deepEqual(onDisk(cliDir), onDisk(studioDir))
})
