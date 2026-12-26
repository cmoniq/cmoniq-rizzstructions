import test from "node:test"
import assert from "node:assert/strict"
import type { TargetRegistry } from "../src/index.js"
import { rulesOf, runSession, type FocusedSession, type TestPlaybook } from "./focused-session.js"

/**
 * A text that no message can hold comes in its brief form, with the file that holds the full one
 * (SRQ-RIZ-037). Every kind of text knows its file.
 */

/** A text that is longer than every message. */
const LONG = "One rule of the craft.\n".repeat(600)

const longForms = (name: string) => ({ full: LONG, brief: `${name} in brief.`, nudge: `${name}.` })

const REGISTRY: TargetRegistry = {
  general: {
    description: "The rules that hold everywhere.",
    reminders: [{ id: "stay-calm", title: "Stay calm", forms: longForms("Stay calm") }],
  },
  targets: {},
  domains: {
    web: {
      ...rulesOf("domains/web"),
      conditionalInstructions: [
        {
          id: "read-the-failure",
          label: "Read the failure",
          on: ["tool.after"],
          forms: longForms("Read the failure"),
          trigger: { when: { commandMatches: "npm test" }, followUpAction: "Read the first failure." },
        },
      ],
    },
  },
}

const PLAYBOOK: TestPlaybook = { registry: REGISTRY, ruleFolders: ["domains/web"], skillFolders: {} }

/** A session whose focus names the reminder and the craft domain; their texts are longer than a message. */
const inSession = (run: (session: FocusedSession) => Promise<void>) =>
  runSession(PLAYBOOK, undefined, async (session) => {
    session.rewrite("domains/web/AGENTS.md", LONG)
    await session.focusOn("domain:web", "reminder:stay-calm")
    await run(session)
  })

const runTests = (session: FocusedSession) =>
  session.hookMessage("PostToolUse", { tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: "1 failed" })

test("a reminder, the rules of a scope and a conditional instruction name the file of their full form", () =>
  inSession(async (session) => {
    const first = await session.hookMessage("UserPromptSubmit", { prompt: "Go on." })
    assert.match(first, /^\s*Stay calm in brief\.\nThe full text is too long for a message\. Read it before you go on: .*\/playbook\/targets\.json$/m)
    assert.match(first, /^domains\/web brief\.\nThe full text is too long for a message\. Read it before you go on: .*\/playbook\/domains\/web\/AGENTS\.md$/m)

    const second = await runTests(session)
    assert.match(second, /^Read the failure in brief\.(?:\n.*)*?\nThe full text is too long for a message\. Read it before you go on: .*\/playbook\/targets\.json$/m)
    for (const message of [first, second]) assert.doesNotMatch(message, /One rule of the craft/)
  }))

test("the brief form with the file counts as held: it does not come again", () =>
  inSession(async (session) => {
    await session.hookMessage("UserPromptSubmit", { prompt: "Go on." })
    await runTests(session)
    assert.doesNotMatch(await runTests(session), /too long for a message/)
    assert.doesNotMatch(await session.hookMessage("UserPromptSubmit", { prompt: "And on." }), /too long for a message/)
  }))
