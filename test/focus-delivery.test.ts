import test from "node:test"
import assert from "node:assert/strict"
import type { ServiceEventAnswer, TargetRegistry, TargetSessionSnapshot } from "../src/index.js"
import {
  broughtIn,
  FocusedSession,
  forms,
  rulesOf,
  runSession,
  takenOut,
  type TestPlaybook,
} from "./focused-session.js"

/**
 * What a focus does to a session, as the service of the machine delivers it (SRQ-RIZ-003).
 *
 * The focus brings in what it names, whether the work matches it or not, and it takes out the
 * general layer and the craft domains it does not name. The changed paths select the project
 * handbook and the tool calls select the usage manual, so those two stay whatever the focus names.
 */

const REGISTRY: TargetRegistry = {
  general: {
    description: "The rules that hold everywhere.",
    skills: ["plan-work", "search-the-web"],
    reminders: [
      { id: "stay-calm", title: "Stay calm", forms: forms("Stay calm") },
      {
        id: "sync-docs",
        title: "Sync docs",
        situation: "you commit a change",
        triggers: [{ commandMatches: "\\bgit commit\\b" }],
        forms: forms("Sync docs"),
      },
    ],
  },
  skills: {
    "plan-work": { brief: "Plan-work brief.", nudge: "Plan-work nudge.", triggers: [{ promptMatches: "invoice" }] },
    "search-the-web": { brief: "Search brief.", nudge: "Search nudge.", triggers: [{ promptMatches: "invoice" }] },
    "shop-workflow": { brief: "Shop brief.", nudge: "Shop nudge." },
    "use-billing": { brief: "Billing brief.", nudge: "Billing nudge." },
    "web-craft": { brief: "Web-craft brief.", nudge: "Web-craft nudge." },
    "test-craft": { brief: "Test-craft brief.", nudge: "Test-craft nudge." },
  },
  targets: {
    shop: {
      description: "The shop that is worked on.",
      scopes: { develop: { ...rulesOf("targets/shop"), skills: ["shop-workflow"] } },
    },
    billing: {
      description: "The billing service that the shop uses.",
      scopes: { use: { ...rulesOf("targets/billing"), skills: ["use-billing"], match: { commands: ["billctl"] } } },
    },
  },
  domains: {
    "web-design": {
      description: "The craft of a web interface.",
      ...rulesOf("domains/web-design"),
      skills: ["web-craft"],
    },
    testing: {
      description: "The craft of a test.",
      ...rulesOf("domains/testing"),
      skills: ["test-craft"],
      conditionalInstructions: [
        {
          id: "read-the-failure",
          label: "Read the failure",
          on: ["tool.after"],
          forms: forms("Read the failure"),
          trigger: { when: { commandMatches: "npm test" }, followUpAction: "Read the first failure." },
        },
      ],
    },
  },
}

/** Where the body of every skill lies in the playbook. */
const SKILL_FOLDERS: Record<string, string> = {
  "plan-work": "general",
  "search-the-web": "general",
  "shop-workflow": "targets/shop",
  "use-billing": "targets/billing",
  "web-craft": "domains/web-design",
  "test-craft": "domains/testing",
}

/** The folders that hold the rules of a scope. */
const RULE_FOLDERS = ["targets/shop", "targets/billing", "domains/web-design", "domains/testing"]

/** The prompt that calls for both skills of the general layer. */
const PROMPT = "Add the invoice page."

/** A prompt that no scope and no trigger of the playbook answers to. */
const UNMATCHED_PROMPT = "Please have a look at this."

/** The work and its words selected every scope of the playbook, so that only the focus can keep one out. */
const EVERY_SCOPE: TargetSessionSnapshot = {
  handbooks: ["shop"],
  derived: true,
  unmatched: false,
  skills: [],
  lastPrompt: PROMPT,
  useTargets: [{ id: "billing", skills: [] }],
  activeDomains: [
    { id: "web-design", source: "project", skills: [] },
    { id: "testing", source: "project", skills: [] },
  ],
}

/** The scopes of a session whose work selected these project handbooks and nothing else. */
function onlyHandbooks(...handbooks: string[]): TargetSessionSnapshot {
  return { handbooks, derived: true, unmatched: false, skills: [], lastPrompt: "", useTargets: [], activeDomains: [] }
}

/** The texts of the playbook of the tests. */
const PLAYBOOK: TestPlaybook = { registry: REGISTRY, ruleFolders: RULE_FOLDERS, skillFolders: SKILL_FOLDERS }

/** Run a test on a session of its own. */
function withSession(
  selected: TargetSessionSnapshot | undefined,
  run: (session: FocusedSession) => Promise<void>,
): Promise<void> {
  return runSession(PLAYBOOK, selected, run)
}

test("one delivery carries what the focus names, the always-on reminders, the project handbook and the usage manual, and nothing else", () =>
  withSession(EVERY_SCOPE, async (session) => {
    await session.useBilling()
    await session.focusOn("domain:web-design", "skill:plan-work", "reminder:sync-docs")
    assert.deepEqual(broughtIn(await session.at("prompt", { prompt: PROMPT })), [
      "reminder:stay-calm",
      "reminder:sync-docs",
      "rule:domain:web-design",
      "rule:target:shop",
      "rule:use:billing",
      "skill:plan-work",
      "skill:shop-workflow",
      "skill:use-billing",
      "skill:web-craft",
    ])
  }))

test("a new focus withdraws what it does not name and keeps always-on reminders, the handbook and the manual", () =>
  withSession(EVERY_SCOPE, async (session) => {
    await session.useBilling()
    await session.at("prompt", { prompt: PROMPT })
    await session.focusOn("domain:testing")
    assert.deepEqual(takenOut(await session.unmatchedCall()), [
      "rule:domain:web-design",
      "skill:plan-work",
      "skill:search-the-web",
      "skill:web-craft",
    ])
  }))

test("a focus takes out a usage manual that only the words had selected", () =>
  withSession(EVERY_SCOPE, async (session) => {
    const manual = ["rule:use:billing", "skill:use-billing"]
    const ofManual = (ids: string[]): string[] => ids.filter((id) => manual.includes(id))
    assert.deepEqual(ofManual(broughtIn(await session.at("prompt", { prompt: PROMPT }))), manual)
    await session.focusOn("domain:testing")
    assert.deepEqual(ofManual(takenOut(await session.unmatchedCall())), manual)
  }))

test("a focus that names nothing keeps always-on reminders, the handbook and the manual", () =>
  withSession(EVERY_SCOPE, async (session) => {
    await session.useBilling()
    await session.at("prompt", { prompt: PROMPT })
    await session.focusOn()
    assert.deepEqual(takenOut(await session.unmatchedCall()), [
      "rule:domain:testing",
      "rule:domain:web-design",
      "skill:plan-work",
      "skill:search-the-web",
      "skill:test-craft",
      "skill:web-craft",
    ])
  }))

for (const [work, selected] of [
  ["a session without a project handbook", undefined],
  ["a session with a project handbook", onlyHandbooks("shop")],
] as const) {
  test(`a focus brings in a craft domain that nothing in the work matches, and the domain stays: ${work}`, () =>
    withSession(selected, async (session) => {
      await session.at("prompt", { prompt: UNMATCHED_PROMPT })
      await session.focusOn("domain:testing")
      assert.deepEqual(broughtIn(await session.unmatchedCall()), ["rule:domain:testing", "skill:test-craft"])
      for (let call = 0; call < 5; call++) {
        const later = await session.unmatchedCall()
        assert.deepEqual([broughtIn(later), takenOut(later)], [[], []])
      }
    }))
}

test("a focus brings in a single skill without its trigger and without the rest of its scope", () =>
  withSession(undefined, async (session) => {
    await session.focusOn("skill:plan-work", "skill:test-craft", "skill:shop-workflow")
    assert.deepEqual(broughtIn(await session.unmatchedCall()), [
      "reminder:stay-calm",
      "skill:plan-work",
      "skill:shop-workflow",
      "skill:test-craft",
    ])
  }))

test("a focus brings in a project handbook and a usage manual that the work did not select", () =>
  withSession(undefined, async (session) => {
    await session.focusOn("target:shop", "use:billing")
    assert.deepEqual(broughtIn(await session.unmatchedCall()), [
      "reminder:stay-calm",
      "rule:target:shop",
      "rule:use:billing",
      "skill:shop-workflow",
      "skill:use-billing",
    ])
  }))

for (const [name, selected] of [["in a project", EVERY_SCOPE], ["without a project", undefined]] as const) {
  test(`a conditional instruction of a craft domain needs its focus and its step, ${name}`, () =>
    withSession(selected, async (session) => {
      const speaksAt = async (call: Promise<ServiceEventAnswer>): Promise<boolean> =>
        broughtIn(await call).includes("domain:testing:read-the-failure")
      const runTests = () => session.at("post-tool", { tool: "bash", command: "npm test", output: "1 failing" })
      await session.focusOn("domain:web-design")
      assert.equal(await speaksAt(runTests()), false, "the step without the focus")
      await session.focusOn("domain:testing")
      assert.equal(await speaksAt(session.unmatchedCall()), false, "the focus without the step")
      assert.equal(await speaksAt(runTests()), true, "both")
    }))
}

test("a focus brings in a skill of a governed tool without its trigger and takes it out again", () =>
  withSession(undefined, async (session) => {
    const skill = "rizzplay:demo:skill:use-demo"
    assert.deepEqual(broughtIn(await session.unmatchedCall()), ["reminder:stay-calm"])
    await session.focusOn("skill:use-demo")
    assert.deepEqual(broughtIn(await session.unmatchedCall()), [skill])
    await session.focusOn()
    assert.deepEqual(takenOut(await session.unmatchedCall()), [skill])
    await session.focusOn("skill:use-demo")
    assert.deepEqual(broughtIn(await session.unmatchedCall()), [skill])
  }))

test("a skill of a governed tool whose trigger matched stays when the focus moves on", () =>
  withSession(undefined, async (session) => {
    await session.focusOn("skill:use-demo")
    await session.unmatchedCall()
    await session.at("prompt", { prompt: "Now run the demo." })
    await session.focusOn("domain:testing")
    assert.deepEqual(takenOut(await session.unmatchedCall()), [])
  }))

test("what a focus names again comes back in full", () =>
  withSession(undefined, async (session) => {
    const first = ["domain:testing", "skill:plan-work", "reminder:sync-docs"]
    const knowledge = ["reminder:sync-docs", "rule:domain:testing", "skill:plan-work", "skill:test-craft"]
    await session.focusOn(...first)
    assert.deepEqual(broughtIn(await session.unmatchedCall()), ["reminder:stay-calm", ...knowledge])
    await session.focusOn("domain:web-design")
    assert.deepEqual(takenOut(await session.unmatchedCall()), knowledge)
    await session.focusOn(...first)
    assert.deepEqual(broughtIn(await session.unmatchedCall()), knowledge)
  }))

test("a project handbook the work returns to comes back in full", () =>
  withSession(onlyHandbooks("shop"), async (session) => {
    const handbook = ["rule:target:shop", "skill:shop-workflow"]
    await session.focusOn()
    assert.deepEqual(broughtIn(await session.unmatchedCall()), ["reminder:stay-calm", ...handbook])
    await session.select(onlyHandbooks())
    assert.deepEqual(takenOut(await session.unmatchedCall()), handbook)
    await session.select(onlyHandbooks("shop"))
    assert.deepEqual(broughtIn(await session.unmatchedCall()), handbook)
  }))

test("the directive of a compaction names the scopes the focus brings in, not the ones it leaves out", () =>
  withSession(EVERY_SCOPE, async (session) => {
    await session.useBilling()
    await session.focusOn("domain:testing")
    const text = (await session.at("compaction-before", {})).deliveries.map((delivery) => delivery.text).join("\n")
    assert.match(text, /the active scopes: shop, billing, domain:testing\n/)
  }))
