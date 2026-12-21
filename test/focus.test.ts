import assert from "node:assert/strict"
import { test } from "node:test"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { cmoniqToolsPath } from "@cmoniq/cmoniq-config"
import { writeFocus } from "@cmoniq/cmoniq-ide-adapter"
import { filterByFocus, focusOfContract, publishFocus } from "../src/service/focus.js"
import { FOCUS_STATE_NAMESPACE, focusAllowsPrompt, focusAllowsScope, skillsOfFocus } from "../src/core/focus.js"
import { RizzstructionsEngine } from "../src/core/engine.js"
import { refusalOfWriteWithoutFocus } from "../src/core/focus-gate.js"
import { terraformSection, terraformText } from "../src/core/terraform.js"
import { callWritesFile } from "../src/core/write-call.js"
import type { ConditionalInstruction } from "../src/core/types.js"

/** A prompt of the given scope. */
function prompt(id: string, scope: string): ConditionalInstruction {
  return {
    id,
    owner: "rizzstructions",
    scope,
    label: id,
    purpose: "the test",
    on: ["prompt"],
    forms: { full: "x", brief: "x", nudge: "x" },
  } as unknown as ConditionalInstruction
}

/** An environment of a test that touches neither the machine nor the state of the user. */
function testEnv(): NodeJS.ProcessEnv {
  const root = mkdtempSync(join(tmpdir(), "rizzstructions-focus-"))
  return {
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_STATE_HOME: join(root, "state"),
    CMONIQ_WORK_FOCUS_STATE_DIR: join(root, "focus"),
  }
}

/** Write the registry of the tools of the machine. */
function writeToolsRegistry(env: NodeJS.ProcessEnv, tools: Record<string, { enabled?: boolean }>): void {
  const path = cmoniqToolsPath(env)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify({ version: 1, tools }), "utf8")
}

test("a session without a focus is delivered everything", () => {
  const domain = prompt("rule:domain:general-development", "domain:general-development")
  assert.equal(focusAllowsPrompt(domain, undefined), true)
})

test("a focus delivers only the domain it names", () => {
  const focus = { abilities: ["domain:general-development"] }
  assert.equal(
    focusAllowsPrompt(prompt("rule:domain:general-development", "domain:general-development"), focus),
    true,
  )
  assert.equal(
    focusAllowsPrompt(prompt("rule:domain:other", "domain:other"), focus),
    false,
  )
})

test("a focus delivers only the reminder it names", () => {
  const focus = { abilities: ["reminder:breath-and-align"] }
  assert.equal(focusAllowsPrompt(prompt("reminder:breath-and-align", "general"), focus), true)
  assert.equal(focusAllowsPrompt(prompt("reminder:general", "general"), focus), false)
})

test("the rules of a handbook and of a tool are not governed by the focus", () => {
  const focus = { abilities: [] }
  assert.equal(focusAllowsPrompt(prompt("rule:target:portal", "target:portal"), focus), true)
  assert.equal(focusAllowsPrompt(prompt("rule:use:portal", "target:portal:use"), focus), true)
  assert.equal(focusAllowsPrompt(prompt("rule:tool:rattorney", "tool:rattorney"), focus), true)
})

test("a focus allows the skills it names and the skills of the domain it names", () => {
  const domains: Record<string, readonly string[]> = {
    "general-development": ["implement-features"],
  }
  const focus = { abilities: ["domain:general-development", "skill:follow-simons-conventions"] }
  const allowed = skillsOfFocus(focus, (domainId) => domains[domainId] ?? [])
  assert.deepEqual([...(allowed ?? [])].sort(), ["follow-simons-conventions", "implement-features"])
  assert.equal(skillsOfFocus(undefined, () => []), undefined)
})

test("a terraform names the rizz that left", () => {
  const text = terraformText("skill:implement-features", "implement-features")
  assert.match(text, /skill:implement-features/)
  const section = terraformSection("skill:implement-features", "SKILL: implement-features")
  assert.match(section, /rizzstructions\.terraform/)
  assert.match(section, /skill:implement-features/)
})

test("the call of a tool that writes a file is a write", () => {
  assert.equal(callWritesFile("write", undefined), true)
  assert.equal(callWritesFile("bash", "rm -rf build"), true)
  assert.equal(callWritesFile("bash", "git commit -m x"), true)
  assert.equal(callWritesFile("bash", "git status"), false)
  assert.equal(callWritesFile("read", undefined), false)
})

test("a write without a focus is refused", () => {
  const env = testEnv()
  const refusal = refusalOfWriteWithoutFocus({ session: "ses-1", tool: "write" }, env)
  assert.ok(refusal)
  assert.match(refusal?.reason ?? "", /focus_work/)
})

test("a write with a focus is not refused", () => {
  const env = testEnv()
  writeFocus("ses-2", { requests: [], abilities: ["domain:general-development"], setAt: 1, toolCalls: 0 }, env)
  assert.equal(refusalOfWriteWithoutFocus({ session: "ses-2", tool: "write" }, env), undefined)
})

test("a call that reads is never refused", () => {
  const env = testEnv()
  assert.equal(refusalOfWriteWithoutFocus({ session: "ses-3", tool: "read" }, env), undefined)
})

test("rattorney holds the gate when it is registered and enabled", () => {
  const env = testEnv()
  writeToolsRegistry(env, { rattorney: { enabled: true } })
  assert.equal(refusalOfWriteWithoutFocus({ session: "ses-4", tool: "write" }, env), undefined)
})

test("the focus travels with the contract, the store serves the setup without rattorney", () => {
  const env = testEnv()
  writeFocus("ses-6", { requests: [], abilities: ["skill:from-store"], setAt: 1, toolCalls: 0 }, env)
  assert.deepEqual(focusOfContract({ focus: { abilities: ["skill:from-contract"] } }), {
    abilities: ["skill:from-contract"],
  })
  assert.equal(focusOfContract({}), undefined)
  assert.equal(focusOfContract(undefined), undefined)
})

test("explicitly unloaded focus withdraws craft domains, reminders, and skills instead of delivering everything", () => {
  const unloadedFromFlag = focusOfContract({ focus: { abilities: [], unloaded: true } })
  assert.deepEqual(unloadedFromFlag, { abilities: [], unloaded: true })
  assert.deepEqual(focusOfContract({ focus: { abilities: [] } }), { abilities: [], unloaded: true })

  // Craft domains and reminders are withdrawn when unloaded, while handbooks and tool rules stay allowed.
  assert.equal(
    focusAllowsPrompt(prompt("rule:domain:general-development", "domain:general-development"), unloadedFromFlag),
    false,
  )
  assert.equal(
    focusAllowsPrompt(prompt("reminder:simplicity-first", "general"), unloadedFromFlag),
    false,
  )
  assert.equal(
    focusAllowsPrompt(prompt("rule:target:portal", "target:portal"), unloadedFromFlag),
    true,
  )
  assert.equal(
    focusAllowsPrompt(prompt("rule:tool:rattorney", "tool:rattorney"), unloadedFromFlag),
    true,
  )

  const unloadedCtx = {
    state: <T>(ns: string) => (ns === FOCUS_STATE_NAMESPACE ? (unloadedFromFlag as unknown as T) : undefined),
  }
  assert.equal(focusAllowsScope(unloadedCtx, "domain:general-development"), false)
  assert.equal(focusAllowsScope(unloadedCtx, "reminder:simplicity-first"), false)

  // Skills are filtered to empty (withdrawn) rather than unfiltered (undefined).
  const allowed = skillsOfFocus(unloadedFromFlag, () => ["implement-features"])
  assert.ok(allowed instanceof Set)
  assert.equal(allowed.size, 0)
  assert.deepEqual(
    filterByFocus(unloadedFromFlag, [{ id: "implement-features" }, { id: "explore-and-archive" }], undefined),
    [],
  )

  // publishFocus keeps explicitly unloaded contract state instead of falling back to the store.
  const env = testEnv()
  writeFocus("ses-unloaded", { requests: [], abilities: ["domain:general-development"], setAt: 1, toolCalls: 0 }, env)
  const engine = new RizzstructionsEngine()
  const published = publishFocus(
    engine,
    "opencode:ses-unloaded",
    "ses-unloaded",
    { focus: { abilities: [], unloaded: true } },
    env,
  )
  assert.deepEqual(published, { abilities: [], unloaded: true })
  assert.deepEqual(engine.getState("opencode:ses-unloaded", FOCUS_STATE_NAMESPACE), {
    abilities: [],
    unloaded: true,
  })
})
