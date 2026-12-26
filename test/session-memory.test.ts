import test from "node:test"
import assert from "node:assert/strict"
import type { ServiceEventAnswer, TargetRegistry, TargetSessionSnapshot } from "../src/index.js"
import {
  broughtIn,
  forms,
  rulesOf,
  runSession,
  type FocusedSession,
  type PublishedContract,
  type TestPlaybook,
} from "./focused-session.js"

/**
 * A restart of the service changes nothing for a session (SRQ-RIZ-012).
 *
 * The context of a session still holds every text that arrived, so a service that starts again
 * must not say them once more. What the context lost, by a compaction, or never held, because
 * the text changed, comes in full.
 */

const REGISTRY: TargetRegistry = {
  general: {
    description: "The rules that hold everywhere.",
    skills: ["plan-work"],
    reminders: [{ id: "stay-calm", title: "Stay calm", forms: forms("Stay calm") }],
  },
  skills: {
    "plan-work": { brief: "Plan-work brief.", nudge: "Plan-work nudge.", triggers: [{ promptMatches: "invoice" }] },
    "web-craft": { brief: "Web-craft brief.", nudge: "Web-craft nudge." },
  },
  targets: {
    shop: { description: "The shop that is worked on.", scopes: { develop: { ...rulesOf("targets/shop"), skills: [] } } },
  },
  domains: {
    "web-design": {
      description: "The craft of a web interface.",
      ...rulesOf("domains/web-design"),
      skills: ["web-craft"],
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

const PLAYBOOK: TestPlaybook = {
  registry: REGISTRY,
  ruleFolders: ["targets/shop", "domains/web-design"],
  skillFolders: { "plan-work": "general", "web-craft": "domains/web-design" },
  hasRattorney: true,
}

/** The work of the session selected the project handbook and the craft domain. */
const SCOPES: TargetSessionSnapshot = {
  handbooks: ["shop"],
  derived: true,
  unmatched: false,
  skills: [],
  lastPrompt: "Add the invoice page.",
  useTargets: [],
  activeDomains: [{ id: "web-design", source: "project", skills: ["web-craft"] }],
}

/** The agent recorded its reading and works on the request. */
const AT_WORK: PublishedContract = {
  phase: "working",
  isChatOnly: false,
  requests: [],
  activeRequests: [{ meaning: "Add the invoice page", expectedResult: "the page shows an invoice", phase: "working" }],
  settled: [],
  paths: ["shop/invoice.ts"],
}

/** The agent has not recorded its reading of the message yet. */
const BEFORE_READING: PublishedContract = { phase: "reading", isChatOnly: false, requests: [], activeRequests: [], settled: [], paths: [] }

/** A session that works on the invoice page of the shop. */
const inSession = (run: (session: FocusedSession) => Promise<void>, contract = AT_WORK) =>
  runSession(PLAYBOOK, SCOPES, async (session) => {
    await session.publishContract(contract)
    await run(session)
  })

const ask = (session: FocusedSession, prompt: string) => session.at("prompt", { prompt, cwd: "/work" })
const runTests = (session: FocusedSession) => session.at("post-tool", { tool: "bash", command: "npm test", output: "1 failed" })

/** A piece of work with a compaction in it, step by step. */
const WORK: readonly ((session: FocusedSession) => Promise<ServiceEventAnswer>)[] = [
  (session) => ask(session, "Add the invoice page to the demo."),
  (session) => session.at("pre-tool", { tool: "edit", path: "shop/invoice.ts" }),
  (session) => session.at("post-tool", { tool: "edit", path: "shop/invoice.ts", output: "ok" }),
  runTests,
  (session) => ask(session, "Go on."),
  runTests,
  (session) => session.at("compaction", {}),
  runTests,
  (session) => ask(session, "Show the demo."),
]

/** What every step of the work brings, when the service starts again before one of them. */
async function deliveredBy(contract: PublishedContract, restartBefore?: number): Promise<string[][]> {
  const delivered: string[][] = []
  await inSession(async (session) => {
    for (const [index, step] of WORK.entries()) {
      if (index === restartBefore) await session.restart()
      delivered.push((await step(session)).deliveries.map(({ id, form }) => `${id} ${form}`))
    }
  }, contract)
  return delivered
}

/** The texts of every kind that the first message of the work brings. */
const FIRST_TEXTS = [/^rule:target:shop full$/m, /^rule:domain:web-design full$/m, /^reminder:stay-calm full$/m, /:skill:use-demo full$/m]

for (const [name, contract, check] of [
  ["at work", AT_WORK, /^accountability-card full$/m],
  ["without a reading", BEFORE_READING, /^request-reading full$/m],
] as const) {
  test(`a restart of the service changes nothing in what the work brings: a session ${name}`, async (t) => {
    const undisturbed = await deliveredBy(contract)
    for (const text of [...FIRST_TEXTS, check]) assert.match(undisturbed[0]!.join("\n"), text)
    for (let step = 1; step < WORK.length; step++) {
      await t.test(`a restart before step ${step + 1}`, async () => assert.deepEqual(await deliveredBy(contract, step), undisturbed))
    }
  })
}

test("a text that changed while the service was down comes in full, and the others stay away", () =>
  inSession(async (session) => {
    await ask(session, "Add the invoice page to the demo.")
    await session.restart(() => {
      const reminders = [{ id: "stay-calm", title: "Stay calm", forms: { ...forms("Stay calm"), full: "Take a breath." } }]
      session.rewrite("targets.json", JSON.stringify({ ...REGISTRY, general: { ...REGISTRY.general, reminders } }))
      session.rewrite("targets/shop/AGENTS.md", "The new rules of the shop.")
    })
    const answer = await session.unmatchedCall()
    assert.deepEqual(broughtIn(answer), ["reminder:stay-calm", "rule:target:shop"])
    assert.match(answer.deliveries.map(({ text }) => text).join("\n"), /The new rules of the shop\./)
    assert.deepEqual(broughtIn(await session.unmatchedCall()), [])
  }))

test("a compaction that happens while the service is down brings the texts back with the next event", () =>
  inSession(async (session) => {
    const listFiles = () => session.hookMessage("PostToolUse", { tool_name: "Bash", tool_input: { command: "ls" }, tool_response: "ok" })
    assert.match(await session.hookMessage("UserPromptSubmit", { prompt: "Add the invoice page.", cwd: "/work" }), /The rules of targets\/shop\./)
    await session.restart(() => session.hookMessage("SessionStart", { source: "compact", cwd: "/work" }))
    assert.match(await listFiles(), /The rules of targets\/shop\./)
    assert.doesNotMatch(await listFiles(), /The rules of targets\/shop\./)
  }))

test("a compaction that a program can only report brings the same texts back after a restart", async () => {
  const broughtBack = async (restart: (session: FocusedSession) => Promise<void>): Promise<string[]> => {
    let texts: string[] = []
    await inSession(async (session) => {
      await ask(session, "Add the invoice page to the demo.")
      await session.report("compaction")
      await restart(session)
      texts = (await session.unmatchedCall()).deliveries.map(({ id, form }) => `${id} ${form}`)
    })
    return texts
  }
  const undisturbed = await broughtBack(async () => {})
  for (const text of ["rule:target:shop full", "rule:domain:web-design full", "skill:plan-work:full full"]) assert.ok(undisturbed.includes(text), text)
  assert.deepEqual(await broughtBack((session) => session.restart()), undisturbed)
})

test("a session that was deleted starts anew", () =>
  inSession(async (session) => {
    const first = broughtIn(await ask(session, "Add the invoice page to the demo."))
    await session.at("session-deleted", {})
    await session.restart()
    await session.select(SCOPES)
    await session.publishContract(AT_WORK)
    assert.deepEqual(broughtIn(await ask(session, "Add the invoice page to the demo.")), first)
  }))
