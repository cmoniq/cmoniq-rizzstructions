import test from "node:test"
import assert from "node:assert/strict"
import { RizzstructionsEngine, type ServiceEventAnswer } from "../src/index.js"
import type { FocusedSession } from "./focused-session.js"
import { ask, inSession, runTests } from "./invoice-session.js"

/**
 * A text comes when the context of the session does not hold it, and never because time has
 * passed (SRQ-RIZ-026, SRQ-RIZ-047, SRQ-RIZ-067).
 */

/** The checks of the request contract speak by a rule of their own. */
const CHECKS = /^(accountability-card|post-edit-mirror|request-reading|response-opening)$/

/** The texts of the playbook that an answer brings, with their forms. */
const textsOf = (answer: ServiceEventAnswer): string[] =>
  answer.deliveries.filter(({ id }) => !CHECKS.test(id)).map(({ id, form }) => `${id} ${form}`)

const listFiles = (session: FocusedSession) => session.at("post-tool", { tool: "bash", command: "ls", output: "ok" })

/** The forms in which the conditional instruction on a failing test speaks when the tests run. */
const formsAtTestRun = async (session: FocusedSession): Promise<string[]> =>
  (await runTests(session)).deliveries.filter(({ id }) => id.endsWith("read-the-failure")).map(({ form }) => String(form))

test("a text that the context holds is not said again, however long the session gets", () =>
  inSession(async (session) => {
    const first = [...textsOf(await ask(session, "Add the invoice page to the demo.")), ...textsOf(await runTests(session))]
    for (const kind of [/^rule:target:shop /, /^rule:domain:web-design /, /^reminder:stay-calm /, /^skill:plan-work/, /read-the-failure /]) {
      assert.ok(first.some((text) => kind.test(text)), String(kind))
    }
    for (const text of first) assert.match(text, / full$/)
    const repeated: string[] = []
    for (let step = 1; step <= 120; step++) {
      repeated.push(...textsOf(await (step % 20 === 0 ? ask(session, "Go on.") : listFiles(session))))
    }
    assert.deepEqual(repeated, [])
  }))

test("a conditional instruction says its nudge form when its moment comes again, once per message", () =>
  inSession(async (session) => {
    await ask(session, "Add the invoice page to the demo.")
    assert.deepEqual(await formsAtTestRun(session), ["full"])
    assert.deepEqual(await formsAtTestRun(session), [])
    await ask(session, "Go on.")
    assert.deepEqual(await formsAtTestRun(session), ["nudge"])
    assert.deepEqual(await formsAtTestRun(session), [])
  }))

test("the nudge form leaves the full form in the context: its section has an origin of its own", () =>
  inSession(async (session) => {
    const originOfTestRun = async (): Promise<string | undefined> => {
      const { deliveries } = await runTests(session)
      return deliveries.find(({ id }) => id.endsWith("read-the-failure"))?.text.match(/section \S+ (\S+)/)?.[1]
    }
    await ask(session, "Add the invoice page to the demo.")
    const full = await originOfTestRun()
    assert.ok(full)
    await ask(session, "Go on.")
    // A later section of the same origin would take the full form out of the context.
    assert.equal(await originOfTestRun(), `${full}:nudge`)
  }))

test("a text that changes while the session runs comes in full", () =>
  inSession(async (session) => {
    await ask(session, "Add the invoice page to the demo.")
    session.rewrite("targets/shop/AGENTS.md", "The new rules of the shop.")
    const answer = await listFiles(session)
    assert.deepEqual(textsOf(answer), ["rule:target:shop full"])
    assert.match(answer.deliveries.map(({ text }) => text).join("\n"), /The new rules of the shop\./)
    assert.deepEqual(textsOf(await listFiles(session)), [])
  }))

test("a compaction that is still being prepared takes no text out of the context", () =>
  inSession(async (session) => {
    const first = textsOf(await ask(session, "Add the invoice page to the demo."))
    assert.ok(first.includes("rule:target:shop full"), String(first))

    // Claude Code writes the summary beside the session, and the agent goes on in its old context.
    await session.at("compaction-before", {})
    assert.deepEqual(textsOf(await listFiles(session)), [])
    assert.deepEqual(textsOf(await ask(session, "Go on.")), [])

    const back = textsOf(await session.at("compaction", {}))
    assert.ok(back.includes("rule:target:shop full"), String(back))
  }))

test("the summary gets its instructions at every compaction, also when the one before it never ended", () =>
  inSession(async (session) => {
    const prepare = async () => (await session.at("compaction-before", {})).deliveries.map(({ id }) => id)
    const first = await prepare()
    assert.ok(first.includes("compaction-preservation"), String(first))
    assert.deepEqual(await prepare(), first)
  }))

test("after a compaction every text comes back in full, and a conditional instruction with its moment", () =>
  inSession(async (session) => {
    const first = textsOf(await ask(session, "Add the invoice page to the demo."))
    assert.deepEqual(await formsAtTestRun(session), ["full"])
    assert.deepEqual(textsOf(await session.at("compaction", {})).sort(), first.sort())
    assert.deepEqual(textsOf(await listFiles(session)), [])
    assert.deepEqual(await formsAtTestRun(session), ["full"], "the summary dropped the text, so its short form would point at nothing")
  }))

test("a conditional instruction matched only via an already-open request speaks once in full and does not repeat nudges across turns", async () => {
  const engine = new RizzstructionsEngine()
  engine.register({
    id: "deploy-checklist",
    owner: "project-handbooks",
    label: "deploy checklist",
    purpose: "Checks deploy steps once for a deploy request.",
    on: ["prompt", "tool.after"],
    priority: "normal",
    trigger: {
      when: { requestMatches: "\\bdeploy\\b" },
      followUpAction: "Verify the deploy checklist before deploying.",
    },
    until: "turn-end",
    forms: {
      full: "Check health endpoints before deploying.",
      brief: "Check health before deploying.",
      nudge: "Verify deploy checklist.",
    },
  })
  engine.setState("s1", "contract", {
    phase: "working",
    isChatOnly: false,
    requests: [],
    activeRequests: [{ meaning: "Deploy the release", expectedResult: "healthy", phase: "working" }],
    paths: [],
    settled: [],
  })
  const formsAtPrompt = async (): Promise<string[]> => {
    engine.noteUserPrompt("s1")
    return (await engine.evaluate("s1", "prompt", {}, { pushTranscript: () => {} })).map(({ form }) => form)
  }

  assert.deepEqual(await formsAtPrompt(), ["full"])
  assert.deepEqual(await formsAtPrompt(), [], "an already-open request must not re-trigger repeat nudges on later turns")
  assert.deepEqual(await formsAtPrompt(), [])

  await engine.evaluate("s1", "compaction", {}, { pushTranscript: () => {} })
  assert.deepEqual(await formsAtPrompt(), ["full"], "after compaction the held text returns in full")
})
