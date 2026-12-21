import test from "node:test"
import assert from "node:assert/strict"
import { normalizeTargetScopes, type TargetSpec } from "../src/index.js"

/**
 * The `develop` / `use` split of a project handbook.
 *
 * A target that knows nothing about scopes must keep behaving exactly as before: its flat
 * fields are its `develop` scope, and it has no `use` scope. A target that names scopes
 * says what each scope carries, and the flat fields only fill the gaps.
 * Proves TST-RIZ-010 — the system requirements whose proof this suite carries.
 */

const INSTRUCTION = {
  id: "reminder",
  label: "a reminder",
  on: "prompt" as const,
  forms: { full: "Remember.", brief: "Remember.", nudge: "Remember." },
}

test("a legacy flat target normalizes into develop and has no use scope", () => {
  const spec: TargetSpec = {
    rules: "targets/marvin/AGENTS.md", rulesBrief: "Brief rules (targets/marvin/AGENTS.md)", rulesNudge: "Nudge rules (targets/marvin/AGENTS.md)",
    skills: ["communicate-with-marvin"],
    conditionalInstructions: [INSTRUCTION],
    match: { keywords: ["marvin"] },
    mcpServers: [{ name: "redmine-mcp-server", command: ["uvx", "mcp-redmine"] }],
  }

  const scopes = normalizeTargetScopes(spec)
  assert.equal(scopes.use, undefined)
  assert.equal(scopes.develop.rules, "targets/marvin/AGENTS.md")
  assert.deepEqual(scopes.develop.skills, ["communicate-with-marvin"])
  assert.deepEqual(scopes.develop.conditionalInstructions, [INSTRUCTION])
  assert.deepEqual(scopes.develop.match, { keywords: ["marvin"] })
  assert.deepEqual(scopes.develop.mcpServers, spec.mcpServers)
})

test("a scoped target keeps develop and use apart", () => {
  const spec: TargetSpec = {
    colour: "accent",
    scopes: {
      develop: {
        rules: "targets/marvin/AGENTS.md", rulesBrief: "Brief rules (targets/marvin/AGENTS.md)", rulesNudge: "Nudge rules (targets/marvin/AGENTS.md)",
        skills: ["communicate-with-marvin"],
        conditionalInstructions: [INSTRUCTION],
      },
      use: {
        rules: "targets/marvin/USE.md", rulesBrief: "Brief rules (targets/marvin/USE.md)", rulesNudge: "Nudge rules (targets/marvin/USE.md)",
        skills: ["ping-marvin"],
        match: { keywords: ["ping marvin"] },
      },
    },
  }

  const scopes = normalizeTargetScopes(spec)
  assert.equal(scopes.develop.rules, "targets/marvin/AGENTS.md")
  assert.deepEqual(scopes.develop.skills, ["communicate-with-marvin"])
  assert.deepEqual(scopes.develop.conditionalInstructions, [INSTRUCTION])
  assert.equal(scopes.develop.match, undefined)
  assert.equal(scopes.use?.rules, "targets/marvin/USE.md")
  assert.deepEqual(scopes.use?.skills, ["ping-marvin"])
  assert.deepEqual(scopes.use?.conditionalInstructions, [])
  assert.deepEqual(scopes.use?.mcpServers, [])
  assert.deepEqual(scopes.use?.match, { keywords: ["ping marvin"] })
})

test("a scope that names skills replaces the flat ones, and a scope that names none inherits them", () => {
  const scoped = normalizeTargetScopes({
    skills: ["flat-skill"],
    scopes: { develop: { rules: "targets/x/AGENTS.md", rulesBrief: "Brief rules (targets/x/AGENTS.md)", rulesNudge: "Nudge rules (targets/x/AGENTS.md)" } },
  })
  assert.deepEqual(scoped.develop.skills, ["flat-skill"])

  const replaced = normalizeTargetScopes({
    skills: ["flat-skill"],
    scopes: { develop: { skills: ["scoped-skill"] } },
  })
  assert.deepEqual(replaced.develop.skills, ["scoped-skill"])
})

test("a mixed target keeps the flat rules of develop and adds the use scope beside them", () => {
  const spec: TargetSpec = {
    rules: "targets/harness/AGENTS.md", rulesBrief: "Brief rules (targets/harness/AGENTS.md)", rulesNudge: "Nudge rules (targets/harness/AGENTS.md)",
    skills: ["improve-opencode-config"],
    match: { paths: ["02_configs/opencode/simon-harness"] },
    scopes: {
      use: {
        skills: ["opencode-config-viz"],
        match: { keywords: ["opencode config viz"] },
      },
    },
  }

  const scopes = normalizeTargetScopes(spec)
  assert.equal(scopes.develop.rules, "targets/harness/AGENTS.md")
  assert.deepEqual(scopes.develop.skills, ["improve-opencode-config"])
  assert.deepEqual(scopes.develop.match, { paths: ["02_configs/opencode/simon-harness"] })
  assert.deepEqual(scopes.use?.skills, ["opencode-config-viz"])
  assert.deepEqual(scopes.use?.match, { keywords: ["opencode config viz"] })
  assert.equal(scopes.use?.rules, undefined)
})

test("the skills of a scope are free of duplicates", () => {
  const scopes = normalizeTargetScopes({
    scopes: { develop: { skills: ["a", "b", "a"] }, use: { skills: ["b", "b"] } },
  })
  assert.deepEqual(scopes.develop.skills, ["a", "b"])
  assert.deepEqual(scopes.use?.skills, ["b"])
})
