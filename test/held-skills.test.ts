import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  NO_SKILLS,
  stepSkills,
  type SessionSkill,
  type SkillPriority,
  type SkillStep,
} from "../src/index.js"

/**
 * The skills of a session: each one comes in full when the context does not hold it, and only then.
 */

/** A skill with the given text. */
function makeSkill(id: string, priority: SkillPriority = "normal", full = `The text of ${id}.`): SessionSkill {
  return { id, priority, triggers: [], forms: { full, brief: `${id} in brief.`, nudge: `${id}.` } }
}

/** The ids of the skills that a step brings, each with its reason. */
const brought = ({ deliveries }: SkillStep) => deliveries.map(({ skill, reason }) => [skill.id, reason])

test("a skill comes in full once, and time alone does not bring it again", () => {
  const skills = [makeSkill("web-craft")]
  const first = stepSkills(NO_SKILLS, { skills })
  assert.deepEqual(brought(first), [["web-craft", "activation"]])

  let held = first.held
  for (let step = 0; step < 200; step += 1) {
    const later = stepSkills(held, { skills })
    assert.deepEqual(brought(later), [])
    held = later.held
  }
})

test("the strongest priority comes first, and the id decides between equals", () => {
  const skills = [makeSkill("b", "low"), makeSkill("d"), makeSkill("c"), makeSkill("a", "critical")]
  assert.deepEqual(brought(stepSkills(NO_SKILLS, { skills })).map(([id]) => id), ["a", "c", "d", "b"])
})

test("a compaction brings every skill back in full", () => {
  const skills = [makeSkill("one"), makeSkill("two")]
  const { held } = stepSkills(NO_SKILLS, { skills })

  // The third skill joins together with the compaction: the context never held it.
  const all = [...skills, makeSkill("three")]
  const compacted = stepSkills(held, { skills: all, compacted: true })
  assert.deepEqual(brought(compacted), [["one", "compaction"], ["three", "activation"], ["two", "compaction"]])
  assert.deepEqual(brought(stepSkills(compacted.held, { skills: all })), [])
})

test("a skill whose full form changed comes again, and a change of its short forms brings nothing", () => {
  const { held } = stepSkills(NO_SKILLS, { skills: [makeSkill("web-craft")] })
  assert.deepEqual(
    brought(stepSkills(held, { skills: [makeSkill("web-craft", "normal", "The new text.")] })),
    [["web-craft", "activation"]],
  )

  const skill = makeSkill("web-craft")
  const reworded = { ...skill, forms: { ...skill.forms, brief: "Another brief form.", nudge: "Another nudge." } }
  assert.deepEqual(brought(stepSkills(held, { skills: [reworded] })), [])
})

test("a skill that leaves the session is named once, and comes in full again when it is back", () => {
  const skills = [makeSkill("web-craft")]
  const start = stepSkills(NO_SKILLS, { skills })
  assert.deepEqual(start.withdrawn, [])

  const gone = stepSkills(start.held, { skills: [] })
  assert.deepEqual(gone.withdrawn, ["web-craft"])
  assert.deepEqual(stepSkills(gone.held, { skills: [] }).withdrawn, [])
  assert.deepEqual(brought(stepSkills(gone.held, { skills })), [["web-craft", "activation"]])
})

test("the module of the skills knows nothing of a host", () => {
  const sourceDir = fileURLToPath(new URL("../../src/skills/", import.meta.url))
  const files = readdirSync(sourceDir).filter((name) => name.endsWith(".ts"))
  assert.ok(files.length > 0)

  for (const file of files) {
    const source = readFileSync(join(sourceDir, file), "utf8")
    const imports = [...source.matchAll(/from\s+"([^"]+)"/g)].map((match) => match[1])
    for (const path of imports) {
      assert.ok(
        !path.includes("/adapters/") && !path.includes("/hosts/") && !path.includes("/ui/"),
        `${file} imports ${path} - the module of the skills must stay free of the host`,
      )
    }
  }
})
