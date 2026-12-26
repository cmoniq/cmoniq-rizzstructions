import test from "node:test"
import assert from "node:assert/strict"
import { matchesSkillTrigger } from "../src/index.js"

/**
 * The trigger of a skill: the work it answers to.
 */

test("a trigger answers to the tool, the path, the command and the prompt", () => {
  assert.equal(matchesSkillTrigger({ tools: ["edit"] }, { tool: "edit" }), true)
  assert.equal(matchesSkillTrigger({ tools: ["edit"] }, { tool: "read" }), false)
  assert.equal(matchesSkillTrigger({ pathContains: ["targets/"] }, { filePath: "src/targets/x.ts" }), true)
  assert.equal(matchesSkillTrigger({ commandMatches: "npm run" }, { command: "npm run build" }), true)
  assert.equal(matchesSkillTrigger({ commandMatches: "npm run" }, { command: "ls" }), false)
  assert.equal(matchesSkillTrigger({ promptMatches: "targets.json" }, { prompt: "change the targets.json" }), true)
})

test("a trigger that names no condition never fires", () => {
  assert.equal(matchesSkillTrigger({}, { tool: "edit", prompt: "anything" }), false)
})

test("a trigger whose pattern does not compile never fires", () => {
  assert.equal(matchesSkillTrigger({ commandMatches: "(" }, { command: "anything" }), false)
})
