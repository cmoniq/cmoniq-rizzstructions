import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { normalizeTargetScopes } from "../src/targets/registry.js"
import { nativeSkill, onDisk, run, sandbox } from "./adopt-harness.js"

/**
 * The `adopt` command: a native skill file becomes a skill of the playbook.
 *
 * The tests run the command line against a machine of their own: a home folder with the skill
 * folders of the IDEs in it, and a playbook with a registry in it.
 */

test("the command takes a native skill file into the general layer of the playbook (WF-RIZ-08)", async () => {
  const box = sandbox()
  const path = nativeSkill(box.home, "my-skill")

  const answer = await run(["adopt", path, "--json"], box.env)

  assert.equal(answer.status, 0, answer.stderr)
  const adopted = JSON.parse(answer.stdout) as {
    ok: boolean
    id: string
    scope: string
    file: string
    removedNative: string | null
  }
  assert.equal(adopted.ok, true)
  assert.equal(adopted.id, "my-skill")
  assert.equal(adopted.scope, "general")
  assert.equal(adopted.file, join("general", "skills", "my-skill", "SKILL.md"))
  assert.equal(adopted.removedNative, null)

  const registry = onDisk(box.configDir)
  assert.deepEqual(registry.general?.skills, ["my-skill"])
  const body = join(box.configDir, "general", "skills", "my-skill", "SKILL.md")
  assert.ok(existsSync(body), "the body of the skill is not there")
  assert.ok(readFileSync(body, "utf8").includes("The body of my-skill."))
  assert.ok(existsSync(path), "the native file is still there")
})

test("the command takes the defaults of the skill from the front matter of the file", async () => {
  const box = sandbox()
  const path = nativeSkill(box.home, "my-skill")

  const answer = await run(["adopt", path, "--json"], box.env)

  assert.equal(answer.status, 0, answer.stderr)
  const entry = onDisk(box.configDir).skills?.["my-skill"]
  assert.equal(entry?.brief, "The craft of my-skill.")
  assert.equal(entry?.nudge, "The craft of my-skill.")
  assert.equal(entry?.priority, "normal")
  assert.equal(entry?.triggers, undefined)
})

test("the command takes the brief, the nudge, the priority and the trigger from the flags", async () => {
  const box = sandbox()
  const path = nativeSkill(box.home, "my-skill")

  const answer = await run(
    [
      "adopt",
      path,
      "--brief",
      "The brief of the skill.",
      "--nudge",
      "The nudge of the skill.",
      "--priority",
      "high",
      "--trigger",
      '{"promptMatches":"adopt"}',
      "--json",
    ],
    box.env,
  )

  assert.equal(answer.status, 0, answer.stderr)
  const entry = onDisk(box.configDir).skills?.["my-skill"]
  assert.equal(entry?.brief, "The brief of the skill.")
  assert.equal(entry?.nudge, "The nudge of the skill.")
  assert.equal(entry?.priority, "high")
  assert.deepEqual(entry?.triggers, [{ promptMatches: "adopt" }])
})

test("the command takes the situation in which a domain needs the skill, with the trigger that brings it", async () => {
  const box = sandbox({ domains: { "web-design": { description: "The craft of the web." } } })
  const path = nativeSkill(box.home, "my-skill")
  const adopt = (...flags: string[]) => run(["adopt", path, "--domain", "web-design", ...flags, "--json"], box.env)

  const alone = await adopt("--situation", "you style a page")
  assert.notEqual(alone.status, 0)
  assert.match(alone.stderr, /names a situation and no trigger/)
  assert.equal(onDisk(box.configDir).skills?.["my-skill"], undefined)

  const trigger = { pathContains: [".css"], requestMatches: "\\bstyle\\b" }
  const answer = await adopt("--situation", "you style a page", "--trigger", JSON.stringify(trigger))
  assert.equal(answer.status, 0, answer.stderr)
  const entry = onDisk(box.configDir).skills?.["my-skill"]
  assert.equal(entry?.situation, "you style a page")
  assert.deepEqual(entry?.triggers, [trigger])
})

test("the command takes the skill into the domain and into the project handbook that are named", async () => {
  const box = sandbox({
    domains: { "web-design": { description: "The craft of the web." } },
    targets: { board: { description: "The remote server of the house." } },
  })

  const domainPath = nativeSkill(box.home, "domain-skill")
  const domain = await run(["adopt", domainPath, "--domain", "web-design", "--json"], box.env)
  assert.equal(domain.status, 0, domain.stderr)
  assert.equal(JSON.parse(domain.stdout).scope, "domain:web-design")
  assert.deepEqual(onDisk(box.configDir).domains?.["web-design"]?.skills, ["domain-skill"])
  assert.ok(existsSync(join(box.configDir, "domains", "web-design", "skills", "domain-skill", "SKILL.md")))

  const targetPath = nativeSkill(box.home, "target-skill")
  const target = await run(["adopt", targetPath, "--target", "board", "--json"], box.env)
  assert.equal(target.status, 0, target.stderr)
  assert.equal(JSON.parse(target.stdout).scope, "target:board")
  assert.deepEqual(onDisk(box.configDir).targets?.board?.skills, ["target-skill"])
  // Without the entry the skill would lack its brief and its nudge, and no session could load it.
  assert.equal(onDisk(box.configDir).skills?.["target-skill"]?.brief, "The craft of target-skill.")
  assert.equal(onDisk(box.configDir).skills?.["target-skill"]?.nudge, "The craft of target-skill.")
  assert.ok(existsSync(join(box.configDir, "targets", "board", "skills", "target-skill", "SKILL.md")))
})

test("the command removes the native file when it lies in the skill folder of an IDE", async () => {
  const box = sandbox()
  const path = nativeSkill(box.home, "my-skill")

  const answer = await run(["adopt", path, "--remove-native", "--json"], box.env)

  assert.equal(answer.status, 0, answer.stderr)
  const adopted = JSON.parse(answer.stdout) as { removedNative: string | null }
  assert.equal(adopted.removedNative, path)
  assert.equal(existsSync(path), false, "the native file is still there")
  assert.equal(existsSync(join(box.home, ".claude", "skills", "my-skill")), false, "the folder is still there")
  assert.ok(existsSync(join(box.configDir, "general", "skills", "my-skill", "SKILL.md")))
})

test("the registry of the playbook stays valid after an adoption", async () => {
  const box = sandbox()
  const path = nativeSkill(box.home, "my-skill")
  assert.equal((await run(["adopt", path], box.env)).status, 0)

  const validated = await run(["validate"], box.env)

  assert.equal(validated.status, 0, validated.stderr)
  assert.ok(validated.stdout.includes("is a valid registry"))
})

test("SRQ-RIZ-044: adopt into a project whose develop scope has no skills list keeps the older flat skills", async () => {
  const box = sandbox({
    skills: {
      "existing-skill": { brief: "Existing brief.", nudge: "Existing nudge." },
    },
    targets: {
      board: {
        description: "The remote server of the house.",
        skills: ["existing-skill"],
        scopes: {
          develop: {
            rules: "targets/board/AGENTS.md",
            rulesBrief: "Board brief.",
            rulesNudge: "Board nudge.",
          },
        },
      },
    },
  })
  const path = nativeSkill(box.home, "adopted-skill")

  const answer = await run(["adopt", path, "--target", "board", "--json"], box.env)
  assert.equal(answer.status, 0, answer.stderr)

  const board = onDisk(box.configDir).targets?.board
  assert.ok(board)
  assert.deepEqual(board.scopes?.develop?.skills, ["existing-skill", "adopted-skill"])
  assert.deepEqual(normalizeTargetScopes(board).develop.skills, ["existing-skill", "adopted-skill"])
  assert.equal((await run(["validate"], box.env)).status, 0)
})
