import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { startRizzstructionsUiServer, type TargetRegistry } from "../src/index.js"

/**
 * The commands of the command line that work on the registry.
 *
 * They read the registry of a config dir, change it and write it back through the one save
 * path the studio uses. These tests check that the registry on the disk is what the command
 * said, and that the studio and the command line write the same registry.
 */

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url))

/** Run the command line of the tool. */
function run(args: readonly string[], stdin = ""): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", input: stdin })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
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

test("the command line writes a reminder into the registry", () => {
  const dir = configDir()
  const answer = run(["reminder", "set", "precise", "--json", JSON.stringify(REMINDER), "--config", dir])

  assert.equal(answer.status, 0, answer.stderr)
  const reminders = onDisk(dir).general?.reminders ?? []
  assert.equal(reminders.length, 1)
  assert.equal(reminders[0].id, "precise")
  assert.equal(reminders[0].title, "PRECISE CHANGES")
  assert.equal(reminders[0].forms.brief, "The short rule.")
})

test("the command line keeps the situation of a reminder, and refuses one that nothing can bring", () => {
  const dir = configDir()
  const waiting = { ...REMINDER, situation: "you commit a change", triggers: [{ commandMatches: "git commit" }] }
  const answer = run(["reminder", "set", "precise", "--json", JSON.stringify(waiting), "--config", dir])
  assert.equal(answer.status, 0, answer.stderr)
  const [written] = onDisk(dir).general?.reminders ?? []
  assert.equal(written.situation, waiting.situation)
  assert.deepEqual(written.triggers, waiting.triggers)

  const lost = run(["reminder", "set", "lost", "--json", JSON.stringify({ ...REMINDER, situation: "you commit a change" }), "--config", dir])
  assert.equal(lost.status, 1)
  assert.match(lost.stderr, /names a situation and no trigger/)
  assert.deepEqual(onDisk(dir).general?.reminders?.map(({ id }) => id), ["precise"])
})

test("the command line takes the document of a reminder from stdin", () => {
  const dir = configDir()
  const answer = run(["reminder", "set", "precise", "--stdin", "--config", dir], JSON.stringify(REMINDER))

  assert.equal(answer.status, 0, answer.stderr)
  const reminders = onDisk(dir).general?.reminders ?? []
  assert.equal(reminders.length, 1)
  assert.equal(reminders[0].id, "precise")
})

test("the command line installs a starter reminder when it is enabled", () => {
  const dir = configDir()
  const answer = run(["reminder", "enable", "simplicity-first", "--config", dir])

  assert.equal(answer.status, 0, answer.stderr)
  const reminders = onDisk(dir).general?.reminders ?? []
  assert.equal(reminders.length, 1)
  assert.equal(reminders[0].id, "simplicity-first")
  assert.equal(reminders[0].enabled, true)
})

test("the command line switches a reminder off and takes it out of the registry", () => {
  const dir = configDir({
    general: { reminders: [{ id: "precise", title: "PRECISE", forms: { full: "a", brief: "b", nudge: "c" } }] },
  })

  const disabled = run(["reminder", "disable", "precise", "--config", dir])
  assert.equal(disabled.status, 0, disabled.stderr)
  assert.equal(onDisk(dir).general?.reminders?.[0].enabled, false)

  const removed = run(["reminder", "remove", "precise", "--config", dir])
  assert.equal(removed.status, 0, removed.stderr)
  assert.equal((onDisk(dir).general?.reminders ?? []).length, 0)
})

test("the command line refuses a reminder it does not know and a set without a document", () => {
  const dir = configDir()

  const unknown = run(["reminder", "enable", "nonsense", "--config", dir])
  assert.equal(unknown.status, 1)
  assert.equal(unknown.stdout, "")
  assert.ok(unknown.stderr.includes('the reminder "nonsense" was not enabled'))

  const without = run(["reminder", "set", "precise", "--config", dir])
  assert.equal(without.status, 2)
  assert.ok(without.stderr.includes("--json <json>"))
  assert.ok(without.stderr.includes("--stdin"))
})

test("the command line writes the rules file of a starter domain when it is enabled", () => {
  const dir = configDir()
  const answer = run(["domain", "enable", "web-design", "--config", dir])

  assert.equal(answer.status, 0, answer.stderr)
  assert.ok(onDisk(dir).domains?.["web-design"])
  const rules = join(dir, "domains", "web-design", "AGENTS.md")
  assert.ok(existsSync(rules), "the rules file of the domain is not there")
  assert.ok(readFileSync(rules, "utf8").includes("Web Design"))
})

test("the command line takes a domain out of the registry and deletes its rules file", () => {
  const dir = configDir()
  assert.equal(run(["domain", "enable", "web-design", "--config", dir]).status, 0)

  const disabled = run(["domain", "disable", "web-design", "--config", dir])
  assert.equal(disabled.status, 0, disabled.stderr)
  assert.equal(onDisk(dir).domains?.["web-design"], undefined)
  assert.ok(existsSync(join(dir, "domains", "web-design", "AGENTS.md")), "the rules file stays")

  const removed = run(["domain", "remove", "web-design", "--config", dir])
  assert.equal(removed.status, 1, "the domain is not in the registry any more")
})

test("the command line writes a domain and deletes its rules file when it is removed", () => {
  const dir = configDir()
  const answer = run([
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

  const removed = run(["domain", "remove", "my-domain", "--config", dir])
  assert.equal(removed.status, 0, removed.stderr)
  assert.equal(onDisk(dir).domains?.["my-domain"], undefined)
  assert.equal(existsSync(join(dir, "domains", "my-domain", "AGENTS.md")), false)
})

test("the command line writes a target into the registry and takes it out again", () => {
  const dir = configDir()
  const set = run([
    "targets",
    "set",
    "board",
    "--json",
    JSON.stringify({ colour: "error", description: "The board of the house.", match: { hosts: ["192.0.2.10"] } }),
    "--config",
    dir,
  ])

  assert.equal(set.status, 0, set.stderr)
  assert.equal(onDisk(dir).targets?.board?.colour, "error")

  const removed = run(["targets", "remove", "board", "--config", dir])
  assert.equal(removed.status, 0, removed.stderr)
  assert.equal(onDisk(dir).targets?.board, undefined)
})

test("the command line writes and lists the situation a skill waits for", () => {
  const dir = configDir()
  const skill = { description: "D.", content: "The body.", brief: "B.", nudge: "N.", situation: "you style a page", triggers: [{ pathContains: [".css"] }] }
  const answer = run(["skill", "set", "my-skill", "--json", JSON.stringify(skill), "--config", dir])
  assert.equal(answer.status, 0, answer.stderr)
  assert.equal(onDisk(dir).skills?.["my-skill"]?.situation, "you style a page")

  const listed = JSON.parse(run(["skill", "list", "--json", "--config", dir]).stdout) as { skills: { id: string; situation?: string }[] }
  assert.equal(listed.skills.find((entry) => entry.id === "my-skill")?.situation, "you style a page")
})

test("the command line writes the body of a skill and the entry of the registry", () => {
  const dir = configDir()
  const answer = run([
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

  const listed = run(["skill", "list", "--config", dir])
  assert.equal(listed.status, 0, listed.stderr)
  assert.ok(listed.stdout.includes("my-skill"))

  const removed = run(["skill", "remove", "my-skill", "--config", dir])
  assert.equal(removed.status, 0, removed.stderr)
  assert.equal(onDisk(dir).skills?.["my-skill"], undefined)
  assert.equal(existsSync(body), false, "the body of the skill stays")
})

test("removing a skill takes it out of every scope, so that the playbook stays valid", () => {
  const skills = ["my-skill", "other-skill"]
  const entry = { brief: "b", nudge: "n" }
  const dir = configDir({
    general: { alwaysSkills: skills, skills },
    targets: { board: { skills }, shop: { scopes: { develop: { skills }, use: { skills } } } },
    domains: { testing: { skills } },
    skills: { "my-skill": entry, "other-skill": entry },
  })
  const removed = run(["skill", "remove", "my-skill", "--config", dir])
  assert.equal(removed.status, 0, removed.stderr)

  const left = ["other-skill"]
  assert.deepEqual(onDisk(dir), {
    general: { alwaysSkills: left, skills: left },
    targets: { board: { skills: left }, shop: { scopes: { develop: { skills: left }, use: { skills: left } } } },
    domains: { testing: { skills: left } },
    skills: { "other-skill": entry },
  })
  assert.equal(run(["validate", "--config", dir]).status, 0)
})

test("a skill that cannot be removed keeps its body", () => {
  const dir = configDir({ skills: { "my-skill": { brief: "b", nudge: "n" } }, focusProfiles: { mine: ["skill:my-skill"] } })
  const body = join(dir, "general", "skills", "my-skill", "SKILL.md")
  mkdirSync(dirname(body), { recursive: true })
  writeFileSync(body, "---\nname: my-skill\ndescription: mine\n---\nThe body.\n", "utf8")

  const refused = run(["skill", "remove", "my-skill", "--config", dir])
  assert.equal(refused.status, 1)
  assert.match(refused.stderr, /focus profile "mine"/)
  assert.ok(existsSync(body), "the body went although the skill stays")
  assert.ok(onDisk(dir).skills?.["my-skill"])
})

test("the command line validates the registry of a config dir and a file", () => {
  const dir = configDir({ general: { reminders: [] } })
  const answer = run(["validate", "--config", dir])

  assert.equal(answer.status, 0, answer.stderr)
  assert.ok(answer.stdout.includes("is a valid registry"))

  const broken = mkdtempSync(join(tmpdir(), "rizz-manage-broken-"))
  const path = join(broken, "targets.json")
  writeFileSync(path, JSON.stringify({ targets: { board: { colour: "not-a-colour" } } }), "utf8")
  const refused = run(["validate", "--file", path])

  assert.equal(refused.status, 1)
  assert.ok(refused.stderr.includes("not a valid registry"))
  assert.ok(refused.stderr.includes("not-a-colour"))
})

test("the read commands of the registry answer with a JSON document", () => {
  const dir = configDir({
    targets: { board: { colour: "error", description: "The board of the house." } },
    general: { reminders: [{ id: "precise", title: "PRECISE", forms: { full: "a", brief: "b", nudge: "c" } }] },
  })

  const list = run(["targets", "list", "--json", "--config", dir])
  assert.equal(list.status, 0, list.stderr)
  const listed = JSON.parse(list.stdout) as { command: string; targets: Array<{ id: string }> }
  assert.equal(listed.command, "targets list")
  assert.equal(listed.targets[0].id, "board")

  const describe = run(["targets", "describe", "board", "--json", "--config", dir])
  assert.equal(describe.status, 0, describe.stderr)
  const described = JSON.parse(describe.stdout) as { command: string; id: string; description: string }
  assert.equal(described.command, "targets describe")
  assert.equal(described.id, "board")
  assert.ok(described.description.includes("The board of the house."))

  const test = run(["targets", "test", "--text", "the board of the house", "--json", "--config", dir])
  assert.equal(test.status, 0, test.stderr)
  const tested = JSON.parse(test.stdout) as { command: string; develop: string[] }
  assert.equal(tested.command, "targets test")

  const reminders = run(["reminder", "list", "--json", "--config", dir])
  assert.equal(reminders.status, 0, reminders.stderr)
  const listedReminders = JSON.parse(reminders.stdout) as { command: string; reminders: Array<{ id: string }> }
  assert.equal(listedReminders.command, "reminder list")
  assert.equal(listedReminders.reminders[0].id, "precise")
})

test("the trace command answers with a JSON document", () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-manage-trace-"))
  const log = join(dir, "trace.log")
  writeFileSync(
    log,
    `${JSON.stringify({ at: "2026-12-12T10:00:00.000Z", action: "injected", owner: "general", ruleId: "precise", event: "pre-tool", sessionID: "ses_1" })}\n`,
    "utf8",
  )

  const answer = run(["trace", "--log", log, "--json"])

  assert.equal(answer.status, 0, answer.stderr)
  const traced = JSON.parse(answer.stdout) as { command: string; entries: Array<{ ruleId: string }> }
  assert.equal(traced.command, "trace")
  assert.equal(traced.entries[0].ruleId, "precise")
})

test("the studio and the command line write the same registry", async () => {
  const registry: TargetRegistry = {
    general: {
      reminders: [
        { id: "precise", title: "PRECISE CHANGES", enabled: true, forms: { full: "a", brief: "b", nudge: "c" } },
      ],
    },
    targets: { board: { colour: "error", description: "The board of the house." } },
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
  const reminder = run(["reminder", "set", "precise", "--json", JSON.stringify(registry.general?.reminders?.[0]), "--config", cliDir])
  assert.equal(reminder.status, 0, reminder.stderr)
  const target = run([
    "targets",
    "set",
    "board",
    "--json",
    JSON.stringify({ colour: "error", description: "The board of the house." }),
    "--config",
    cliDir,
  ])
  assert.equal(target.status, 0, target.stderr)

  assert.deepEqual(onDisk(cliDir), onDisk(studioDir))
})
