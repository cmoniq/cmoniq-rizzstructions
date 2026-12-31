import assert from "node:assert/strict"
import { test } from "node:test"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { cmoniqToolsPath } from "@cmoniq/cmoniq-config"
import { writeFocus } from "@cmoniq/cmoniq-ide-adapter"
import { focusOfContract, publishFocus } from "../src/service/focus.js"
import { FOCUS_STATE_NAMESPACE, focusAllowsPrompt } from "../src/core/focus.js"
import { scopesUnderFocus } from "../src/targets/session-scopes.js"
import { RizzstructionsEngine } from "../src/core/engine.js"
import { refusalOfWriteWithoutFocus } from "../src/core/focus-gate.js"
import { terraformSection, terraformText } from "../src/core/terraform.js"
import { callWritesFile } from "../src/core/write-call.js"
import type { ConditionalInstruction } from "../src/core/types.js"

/** A prompt of the given scope. */
function prompt(id: string, scope: string, ability?: string): ConditionalInstruction {
  return {
    id,
    owner: "rizzstructions",
    scope,
    ...(ability ? { ability } : {}),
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

test("a session without a focus is delivered everything (WF-RIZ-05)", () => {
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

test("a focus delivers only the waiting reminder it names, while a situation-less reminder speaks under every focus", () => {
  const focus = { abilities: ["reminder:sync-docs"] }
  assert.equal(focusAllowsPrompt(prompt("reminder:sync-docs", "general", "reminder:sync-docs"), focus), true)
  assert.equal(focusAllowsPrompt(prompt("reminder:simplicity-first", "general", "reminder:simplicity-first"), focus), false)
  assert.equal(focusAllowsPrompt(prompt("reminder:breath-and-align", "general"), focus), true)
})

test("a conditional instruction that belongs to no scope speaks under every focus, named or not", () => {
  const instruction = prompt("irreversible-action-check", "general")
  for (const focus of [{ abilities: ["domain:testing"] }, { abilities: ["skill:plan-work"] }, { abilities: [], unloaded: true }]) {
    assert.equal(focusAllowsPrompt(instruction, focus), true, JSON.stringify(focus))
  }
})

test("the rules of a handbook and of a tool are not governed by the focus", () => {
  const focus = { abilities: [] }
  assert.equal(focusAllowsPrompt(prompt("rule:target:portal", "target:portal"), focus), true)
  assert.equal(focusAllowsPrompt(prompt("rule:use:portal", "target:portal:use"), focus), true)
  assert.equal(focusAllowsPrompt(prompt("rule:tool:rattorney", "tool:rattorney"), focus), true)
})

/** The scopes the work of a session selected; words selected the usage manual. */
const SELECTED = { handbooks: ["shop"], useTargets: ["billing"], domains: ["web-design"] }

test("a focus decides the craft domains and adds handbooks to the selected ones and manuals to the called ones", () => {
  const focus = { abilities: ["domain:testing", "target:shop", "target:board", "use:mail", "skill:plan-work"] }
  assert.deepEqual(scopesUnderFocus(focus, SELECTED, ["search"]), {
    handbooks: ["shop", "board"],
    useTargets: ["search", "mail"],
    domains: ["testing"],
  })
  assert.deepEqual(scopesUnderFocus(undefined, SELECTED, ["search"]), SELECTED)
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
  for (const tool of ["Write", "MultiEdit", "NotebookEdit", "apply_patch", "write_to_file", "replace_file_content"]) {
    assert.equal(callWritesFile(tool, undefined), true, tool)
  }
})

test("a command is a write by what the shell runs, not by the words in it", () => {
  const writes = ["echo done>status.txt", 'echo "say \\"hi\\"" ; rm x', "echo $(touch x)", "python3 change.py", "cat <<'E' > a.md\nx\nE"]
  const reads = ["sed -n 1,5p a.md", "cat a.md | sed 's/a/b/'", 'grep -rn "rm -rf" docs', "ls > /dev/null 2>&1", "for f in a b; do cat $f; done"]
  assert.deepEqual(writes.filter((command) => !callWritesFile("bash", command)), [], "expected writes")
  assert.deepEqual(reads.filter((command) => callWritesFile("bash", command)), [], "expected reads")
})

test("the command that names the focus is never refused, and a write beside the command is", () => {
  const env = testEnv()
  const isRefused = (command: string) => refusalOfWriteWithoutFocus({ session: "ses-7", tool: "bash", command }, env) !== undefined
  const focus = "rizzstructions focus --session ses-7 --abilities domain:general-development"
  assert.equal(isRefused(focus), false)
  assert.equal(isRefused(`cd /repo && ${focus} 2>&1 | tail -3`), false)
  assert.equal(isRefused(`${focus}; rm x`), true)
  assert.equal(isRefused(`${focus} > notes.md`), true)
  assert.equal(isRefused("rizzstructions init --yes"), true)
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

test("rattorney holds the gate when it is registered and enabled, and no other way", () => {
  const env = testEnv()
  writeToolsRegistry(env, { rattorney: { enabled: true } })
  assert.equal(refusalOfWriteWithoutFocus({ session: "ses-4", tool: "write" }, env), undefined)
  writeToolsRegistry(env, { rattorney: { enabled: false } })
  assert.match(refusalOfWriteWithoutFocus({ session: "ses-4", tool: "write" }, env)?.reason ?? "", /focus_work/)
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

  // Craft domains and waiting reminders are withdrawn when unloaded, while situation-less reminders, handbooks, and tool rules stay allowed.
  assert.equal(
    focusAllowsPrompt(prompt("rule:domain:general-development", "domain:general-development"), unloadedFromFlag),
    false,
  )
  assert.equal(
    focusAllowsPrompt(prompt("reminder:simplicity-first", "general", "reminder:simplicity-first"), unloadedFromFlag),
    false,
  )
  assert.equal(
    focusAllowsPrompt(prompt("reminder:breath-and-align", "general"), unloadedFromFlag),
    true,
  )
  assert.equal(
    focusAllowsPrompt(prompt("rule:target:portal", "target:portal"), unloadedFromFlag),
    true,
  )
  assert.equal(
    focusAllowsPrompt(prompt("rule:tool:rattorney", "tool:rattorney"), unloadedFromFlag),
    true,
  )

  assert.deepEqual(scopesUnderFocus(unloadedFromFlag, SELECTED, ["search"]), {
    handbooks: ["shop"],
    useTargets: ["search"],
    domains: [],
  })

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
