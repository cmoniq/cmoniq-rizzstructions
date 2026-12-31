import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { nativeSkill, onDisk, run, sandbox } from "./adopt-harness.js"

/**
 * The refusals of the `adopt` command.
 *
 * A refused adoption writes nothing: the playbook keeps no trace of it and the file of the
 * machine stays where it was.
 */

test("the command refuses a skill that is already in the playbook", async () => {
  const box = sandbox()
  const path = nativeSkill(box.home, "my-skill")
  assert.equal((await run(["adopt", path], box.env)).status, 0)

  const again = await run(["adopt", path], box.env)

  assert.equal(again.status, 1)
  assert.ok(again.stderr.includes('The skill was: "my-skill"'))
  assert.ok(again.stderr.includes("it is already in the playbook"))
  assert.deepEqual(onDisk(box.configDir).general?.skills, ["my-skill"])
})

test("the command refuses a file without a name in its front matter", async () => {
  const box = sandbox()
  const path = nativeSkill(box.home, "my-skill", "description: The craft of my-skill.")

  const answer = await run(["adopt", path], box.env)

  assert.equal(answer.status, 2)
  assert.ok(answer.stderr.includes("has no name in its front matter"))
  assert.deepEqual(onDisk(box.configDir).general?.skills, undefined)
})

test("the command refuses a trigger that is not JSON", async () => {
  const box = sandbox()
  const path = nativeSkill(box.home, "my-skill")

  const answer = await run(["adopt", path, "--trigger", "{not json}"], box.env)

  assert.equal(answer.status, 2)
  assert.ok(answer.stderr.includes("its trigger is not JSON"))
  assert.ok(answer.stderr.includes('The skill was: "my-skill"'))
  assert.ok(answer.stderr.includes('The trigger was: "{not json}"'))
  assert.ok(answer.stderr.includes(`The way out: rizzstructions adopt "${path}" --trigger`))
  assert.deepEqual(onDisk(box.configDir).general?.skills, undefined)
})

test("the command refuses a skill whose nudge is empty", async () => {
  const box = sandbox()
  const path = nativeSkill(box.home, "my-skill")

  const answer = await run(["adopt", path, "--nudge", ""], box.env)

  assert.equal(answer.status, 2)
  assert.ok(answer.stderr.includes("it has no nudge"))
  assert.ok(answer.stderr.includes('The skill was: "my-skill"'))
  assert.ok(answer.stderr.includes('The nudge was: ""'))
  assert.ok(answer.stderr.includes(`The way out: rizzstructions adopt "${path}" --nudge`))
  assert.deepEqual(onDisk(box.configDir).general?.skills, undefined)
})

test("the command refuses a flag that carries no value", async () => {
  const box = sandbox()
  const path = nativeSkill(box.home, "my-skill")

  const answer = await run(["adopt", path, "--nudge"], box.env)

  assert.equal(answer.status, 2)
  assert.ok(answer.stderr.includes("the flag --nudge carries no value"))
  assert.ok(answer.stderr.includes(`The way out: rizzstructions adopt "${path}" --nudge`))
  assert.deepEqual(onDisk(box.configDir).general?.skills, undefined)
})

test("the command refuses a priority that is not a priority of a skill", async () => {
  const box = sandbox()
  const path = nativeSkill(box.home, "my-skill")

  const answer = await run(["adopt", path, "--priority", "urgent"], box.env)

  assert.equal(answer.status, 2)
  assert.ok(answer.stderr.includes("its priority is not a priority of a skill"))
  assert.ok(answer.stderr.includes('The priority was: "urgent"'))
  assert.ok(answer.stderr.includes("the priorities of a skill: critical, high, normal, low"))
  assert.ok(answer.stderr.includes(`The way out: rizzstructions adopt "${path}" --priority`))
  assert.deepEqual(onDisk(box.configDir).general?.skills, undefined)
})

test("the command refuses a trigger whose field does not hold what its kind holds", async () => {
  const box = sandbox()
  const path = nativeSkill(box.home, "my-skill")

  const answer = await run(["adopt", path, "--trigger", '{"tools": "edit"}'], box.env)

  assert.equal(answer.status, 2)
  assert.ok(answer.stderr.includes("its trigger is not a trigger of a skill"))
  assert.ok(answer.stderr.includes('the field "tools" is not a list of words'))
  assert.ok(answer.stderr.includes('The trigger was: "{\\"tools\\": \\"edit\\"}"'))
  assert.deepEqual(onDisk(box.configDir).general?.skills, undefined)
})

test("the command refuses a trigger that carries a field the registry does not know", async () => {
  const box = sandbox()
  const path = nativeSkill(box.home, "my-skill")

  const answer = await run(["adopt", path, "--trigger", '{"promptMatch": "adopt"}'], box.env)

  assert.equal(answer.status, 2)
  assert.ok(answer.stderr.includes("its trigger is not a trigger of a skill"))
  assert.ok(answer.stderr.includes('the field "promptMatch" is not a field of a trigger'))
  assert.ok(answer.stderr.includes("the fields of a trigger: tools, pathContains"))
  assert.deepEqual(onDisk(box.configDir).general?.skills, undefined)
})

test("the command refuses a trigger that is not an object", async () => {
  const box = sandbox()
  const path = nativeSkill(box.home, "my-skill")

  const answer = await run(["adopt", path, "--trigger", '"adopt"'], box.env)

  assert.equal(answer.status, 2)
  assert.ok(answer.stderr.includes("its trigger is neither an object nor a list of objects"))
  assert.deepEqual(onDisk(box.configDir).general?.skills, undefined)
})

test("the command refuses a word that names no tool of the registry", async () => {
  const box = sandbox()

  const answer = await run(["adopt", "pytest"], box.env)

  assert.equal(answer.status, 1)
  assert.ok(answer.stderr.includes('the tool "pytest" has no entry in the registry of the tools'))
})

test("the command refuses a domain or a project handbook it does not know", async () => {
  const box = sandbox()
  const path = nativeSkill(box.home, "my-skill")

  const domain = await run(["adopt", path, "--domain", "web-design"], box.env)
  assert.equal(domain.status, 2)
  assert.ok(domain.stderr.includes('The domain was: "web-design"'))

  const target = await run(["adopt", path, "--target", "board"], box.env)
  assert.equal(target.status, 2)
  assert.ok(target.stderr.includes('The project handbook was: "board"'))
})

test("the command refuses two scopes at once", async () => {
  const box = sandbox({
    domains: { "web-design": { description: "The craft of the web." } },
    targets: { board: { description: "The remote server of the house." } },
  })
  const path = nativeSkill(box.home, "my-skill")

  const answer = await run(["adopt", path, "--domain", "web-design", "--target", "board"], box.env)

  assert.equal(answer.status, 2)
  assert.ok(answer.stderr.includes("give one scope"))
  assert.deepEqual(onDisk(box.configDir).general?.skills, undefined)
})

test("the command refuses a scope option that is empty", async () => {
  const box = sandbox({
    domains: { "web-design": { description: "The craft of the web." } },
    targets: { board: { description: "The remote server of the house." } },
  })
  const path = nativeSkill(box.home, "my-skill")

  const domain = await run(["adopt", path, "--domain", ""], box.env)
  assert.equal(domain.status, 2)
  assert.ok(domain.stderr.includes("the domain is empty"))
  assert.ok(domain.stderr.includes('The domain was: ""'))

  const target = await run(["adopt", path, "--target", ""], box.env)
  assert.equal(target.status, 2)
  assert.ok(target.stderr.includes("the project handbook is empty"))
  assert.ok(target.stderr.includes('The project handbook was: ""'))

  assert.deepEqual(onDisk(box.configDir).general?.skills, undefined)
})

test("the command refuses a scope flag that carries no value", async () => {
  const box = sandbox({
    domains: { "web-design": { description: "The craft of the web." } },
    targets: { board: { description: "The remote server of the house." } },
  })
  const path = nativeSkill(box.home, "my-skill")

  const domain = await run(["adopt", path, "--domain"], box.env)
  assert.equal(domain.status, 2)
  assert.ok(domain.stderr.includes("the flag --domain carries no value"))

  const target = await run(["adopt", path, "--target"], box.env)
  assert.equal(target.status, 2)
  assert.ok(target.stderr.includes("the flag --target carries no value"))

  assert.deepEqual(onDisk(box.configDir).general?.skills, undefined)
})

test("the command refuses to remove a file outside the skill folder of an IDE, and writes nothing", async () => {
  const box = sandbox()
  const folder = join(box.home, "elsewhere")
  mkdirSync(folder, { recursive: true })
  const path = join(folder, "SKILL.md")
  writeFileSync(path, "---\nname: my-skill\ndescription: The craft of my-skill.\n---\nThe body.\n", "utf8")

  const answer = await run(["adopt", path, "--remove-native"], box.env)

  assert.equal(answer.status, 2)
  assert.ok(answer.stderr.includes("--remove-native may only delete a file in the skill folder of an IDE"))
  assert.equal(existsSync(path), true, "the file was deleted")
  assert.deepEqual(onDisk(box.configDir).general?.skills, undefined)
  assert.equal(existsSync(join(box.configDir, "general", "skills", "my-skill", "SKILL.md")), false)
})

test("a refused save leaves no body behind, so the adoption can be tried again", async () => {
  // A registry whose targets are a list cannot be saved: the save of the adoption is refused.
  const box = sandbox({ general: { skills: [] }, targets: [], domains: {}, skills: {} })
  const path = nativeSkill(box.home, "my-skill")

  assert.equal((await run(["adopt", path], box.env)).status, 1)
  assert.equal(existsSync(join(box.configDir, "general", "skills", "my-skill", "SKILL.md")), false)
  assert.equal(existsSync(path), true, "the native file stays where it was")
})
