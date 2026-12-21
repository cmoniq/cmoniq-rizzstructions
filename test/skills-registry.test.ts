import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  DEFAULT_ATTENTION_BUDGET,
  PromptFormValidationError,
  estimateTokens,
  normalizeAttentionBudget,
  readSkillBody,
  resolveSessionSkill,
  type SkillRegistryEntry,
} from "../src/index.js"

/**
 * The budget of the tests: the one Simon approved on 2026-12-05.
 */
const BUDGET = DEFAULT_ATTENTION_BUDGET

// --- The registry: what it says about a skill -------------------------------------------------

test("a skill with all three forms defaults to priority normal when priority is omitted", () => {
  const entry: SkillRegistryEntry = { brief: "plain brief", nudge: "plain nudge" }
  const body = { path: "/tmp/SKILL.md", name: "plain", description: "desc", content: "plain full" }
  const skill = resolveSessionSkill("plain", entry, body, BUDGET)
  assert.equal(skill.priority, "normal")
  assert.equal(skill.weight, 2)
  assert.deepEqual(skill.triggers, [])
})

test("the priorities weigh 8, 4, 2 and 1", () => {
  assert.deepEqual(BUDGET.priorityWeights, { critical: 8, high: 4, normal: 2, low: 1 })
})

test("the registry names the priority, the triggers and the forms of a skill", () => {
  const entry: SkillRegistryEntry = {
    priority: "high",
    triggers: [{ tools: ["edit"] }],
    brief: "the short form",
    nudge: "the one-line form",
  }
  const body = { path: "/tmp/SKILL.md", name: "a", description: "the description", content: "the body" }
  const skill = resolveSessionSkill("a-skill", entry, body, BUDGET)

  assert.equal(skill.priority, "high")
  assert.equal(skill.weight, 4)
  assert.deepEqual(skill.triggers, [{ tools: ["edit"] }])
  assert.equal(skill.forms.full, "the body")
  assert.equal(skill.forms.brief, "the short form")
  assert.equal(skill.forms.nudge, "the one-line form")
})

test("a skill missing any of full, brief, or nudge fails loudly instead of falling back", () => {
  const body = { path: "/tmp/SKILL.md", name: "a", description: "the description", content: "the body" }
  assert.throws(
    () => resolveSessionSkill("a-skill", undefined, body, BUDGET),
    (err: unknown) =>
      err instanceof PromptFormValidationError &&
      /skill:a-skill/.test(err.message) &&
      /brief, nudge/.test(err.message),
  )
  assert.throws(
    () => resolveSessionSkill("a-skill", { brief: "short only" }, body, BUDGET),
    (err: unknown) =>
      err instanceof PromptFormValidationError &&
      /nudge/.test(err.message),
  )
  assert.throws(
    () => resolveSessionSkill("a-skill", { brief: "short", nudge: "nudge" }, undefined, BUDGET),
    (err: unknown) =>
      err instanceof PromptFormValidationError &&
      /full/.test(err.message),
  )
})

test("the length of a form is a cheap estimate of its tokens", () => {
  assert.equal(estimateTokens(""), 0)
  assert.equal(estimateTokens("x".repeat(400)), 100)
  assert.equal(estimateTokens("x".repeat(401)), 101)
})

// --- The place the skills are read from --------------------------------------------------------

test("a skill is read from the store beside the registry", () => {
  const configDir = mkdtempSync(join(tmpdir(), "rizzstructions-store-"))
  try {
    mkdirSync(join(configDir, "general", "skills", "a-skill"), { recursive: true })
    writeFileSync(
      join(configDir, "general", "skills", "a-skill", "SKILL.md"),
      "---\nname: a-skill\ndescription: the description\n---\nthe body",
    )
    const body = readSkillBody(configDir, "a-skill")
    assert.ok(body)
    assert.equal(body.description, "the description")
    assert.equal(body.content.trim(), "the body")
  } finally {
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("a skill of the old place is not read any more", () => {
  const configDir = mkdtempSync(join(tmpdir(), "rizzstructions-legacy-"))
  try {
    mkdirSync(join(configDir, "skills", "a-skill"), { recursive: true })
    writeFileSync(
      join(configDir, "skills", "a-skill", "SKILL.md"),
      "---\nname: a-skill\ndescription: the old description\n---\nthe old body",
    )
    // The bodies live in the store beside the registry: the folder the hosts scan holds no
    // skill of rizzstructions any more.
    assert.equal(readSkillBody(configDir, "a-skill"), undefined)
  } finally {
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("the body of a skill of the general layer is read from the store", () => {
  const configDir = mkdtempSync(join(tmpdir(), "rizzstructions-store-"))
  try {
    mkdirSync(join(configDir, "general", "skills", "a-skill"), { recursive: true })
    writeFileSync(
      join(configDir, "general", "skills", "a-skill", "SKILL.md"),
      "---\ndescription: the new description\n---\nthe new body",
    )
    const body = readSkillBody(configDir, "a-skill")
    assert.ok(body)
    assert.equal(body.content.trim(), "the new body")
  } finally {
    rmSync(configDir, { recursive: true, force: true })
  }
})

test("the skills of a project handbook and of a domain are read from their own place", () => {
  const configDir = mkdtempSync(join(tmpdir(), "rizzstructions-scopes-"))
  try {
    mkdirSync(join(configDir, "targets", "marvin", "skills", "talk-to-marvin"), { recursive: true })
    mkdirSync(join(configDir, "domains", "web-design", "skills", "web-craft"), { recursive: true })
    writeFileSync(
      join(configDir, "targets", "marvin", "skills", "talk-to-marvin", "SKILL.md"),
      "---\ndescription: marvin\n---\nthe marvin body",
    )
    writeFileSync(
      join(configDir, "domains", "web-design", "skills", "web-craft", "SKILL.md"),
      "---\ndescription: craft\n---\nthe craft body",
    )
    const target = readSkillBody(configDir, "talk-to-marvin", { kind: "target", owner: "marvin" })
    const domain = readSkillBody(configDir, "web-craft", { kind: "domain", owner: "web-design" })
    assert.equal(target?.content.trim(), "the marvin body")
    assert.equal(domain?.content.trim(), "the craft body")
    // The general layer knows nothing of the scopes: a skill of a project handbook is not a
    // skill of the store.
    assert.equal(readSkillBody(configDir, "talk-to-marvin"), undefined)
  } finally {
    rmSync(configDir, { recursive: true, force: true })
  }
})

// --- The budget ---------------------------------------------------------------------------------

test("the budget is 5000 tokens per 10 steps and the forms split 50/30/20", () => {
  assert.equal(BUDGET.tokensPerWindow, 5000)
  assert.equal(BUDGET.windowSteps, 10)
  assert.deepEqual(BUDGET.formSplit, { full: 0.5, brief: 0.3, nudge: 0.2 })
})

test("a setting of the registry replaces the default it names and keeps the rest", () => {
  const budget = normalizeAttentionBudget({ tokensPerWindow: 1000, formSplit: { full: 1 } })
  assert.equal(budget.tokensPerWindow, 1000)
  assert.equal(budget.windowSteps, 10)
  assert.deepEqual(budget.formSplit, { full: 1, brief: 0.3, nudge: 0.2 })
  assert.deepEqual(budget.priorityWeights, { critical: 8, high: 4, normal: 2, low: 1 })
})
