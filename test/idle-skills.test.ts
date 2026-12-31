import test from "node:test"
import assert from "node:assert/strict"
import { RizzstructionsEngine, type ConditionalInstruction, type TargetRegistry } from "../src/index.js"
import { transitionsOf, activeIdsOf, withdrawalReasonsOf } from "../src/service/history-record.js"
import { FOCUS_STATE_NAMESPACE } from "../src/core/focus.js"
import { broughtIn, runSession, takenOut, type FocusedSession } from "./focused-session.js"
import { PLAYBOOK, REGISTRY, SCOPES, ask } from "./invoice-session.js"

/**
 * A compaction takes the skills out of the session that the work has not needed since the
 * compaction before it (SRQ-RIZ-103). The skills of the playbook and the skills of a rizzdeck are
 * kept in two places, so every case looks at both.
 */

const DECK_SKILL = "rizzplay:demo:skill:use-demo"
const PLAYBOOK_SKILL = "skill:fill-form"

const registry: TargetRegistry = {
  ...REGISTRY,
  skills: {
    ...REGISTRY.skills,
    "fill-form": {
      brief: "Fill-form brief.",
      nudge: "Fill-form nudge.",
      situation: "you change a form",
      triggers: [{ promptMatches: "\\bform\\b" }, { requestMatches: "\\bform\\b" }],
    },
  },
  domains: { "web-design": { ...REGISTRY.domains!["web-design"]!, skills: ["web-craft", "fill-form"] } },
}

const inSession = (run: (session: FocusedSession) => Promise<void>) =>
  runSession({ ...PLAYBOOK, registry, skillFolders: { ...PLAYBOOK.skillFolders, "fill-form": "domains/web-design" } }, SCOPES, run)

const compact = (session: FocusedSession) => session.at("compaction", {})

/** Which of the two waiting skills an answer brings in full. */
const waiting = (answer: Awaited<ReturnType<typeof ask>>): string[] =>
  broughtIn(answer).filter((id) => id === DECK_SKILL || id === PLAYBOOK_SKILL)

test("a skill that no trigger called for since the last compaction leaves in silence, and its next match brings it (WF-RIZ-05)", () =>
  inSession(async (session) => {
    assert.deepEqual(waiting(await ask(session, "Change the form of the demo.")), [DECK_SKILL, PLAYBOOK_SKILL])
    assert.deepEqual(waiting(await compact(session)), [DECK_SKILL, PLAYBOOK_SKILL], "the first compaction follows a match")

    await ask(session, "Fix the button.")
    const second = await compact(session)
    assert.deepEqual(waiting(second), [])
    assert.deepEqual(takenOut(second), [], "the summary dropped the texts, so there is nothing to take out")
    assert.ok(broughtIn(second).includes("rule:target:shop"), "the rules of a scope come back")
    assert.ok(broughtIn(second).includes("skill:web-craft"), "a skill that comes with its scope comes back")
    assert.deepEqual(waiting(await ask(session, "Go on.")), [])

    assert.deepEqual(waiting(await ask(session, "Change the form of the demo.")), [DECK_SKILL, PLAYBOOK_SKILL])
  }))

test("a skill whose trigger matches between two compactions comes back after each of them", () =>
  inSession(async (session) => {
    for (let round = 1; round <= 3; round++) {
      await ask(session, "Change the form of the demo.")
      await ask(session, "Fix the button.")
      assert.deepEqual(waiting(await compact(session)), [DECK_SKILL, PLAYBOOK_SKILL], `compaction ${round}`)
    }
  }))

test("a skill that the focus names comes back without a match", () =>
  inSession(async (session) => {
    await session.focusOn("domain:web-design", "skill:use-demo", "skill:fill-form")
    assert.deepEqual(waiting(await ask(session, "Fix the button.")), [DECK_SKILL, PLAYBOOK_SKILL])
    for (let round = 1; round <= 3; round++) {
      assert.deepEqual(waiting(await compact(session)), [DECK_SKILL, PLAYBOOK_SKILL], `compaction ${round}`)
      await ask(session, "Go on.")
    }
  }))

test("a matched skill that the focus names stays with its scope when the focus moves on", () =>
  inSession(async (session) => {
    await session.focusOn("domain:web-design", "skill:fill-form")
    await ask(session, "Change the form.")
    await compact(session)
    await ask(session, "Fix the button.")
    await compact(session)
    await session.focusOn("domain:web-design")
    assert.ok(!takenOut(await ask(session, "Go on.")).includes(PLAYBOOK_SKILL))
  }))

test("a skill stays while an open request calls for it", () =>
  inSession(async (session) => {
    await session.readRequests({ meaning: "Change the form", phase: "working" })
    assert.deepEqual(waiting(await ask(session, "Go on.")), [PLAYBOOK_SKILL])
    await compact(session)
    await session.unmatchedCall()
    assert.deepEqual(waiting(await compact(session)), [PLAYBOOK_SKILL])

    await session.readRequests({ meaning: "Fix the button", phase: "working" })
    await compact(session)
    await session.unmatchedCall()
    assert.deepEqual(waiting(await compact(session)), [])
  }))

test("a compaction that is reported first and answered with the next message counts once", () =>
  inSession(async (session) => {
    await ask(session, "Change the form of the demo.")
    await session.report("compaction")
    assert.deepEqual(waiting(await ask(session, "Fix the button.")), [DECK_SKILL, PLAYBOOK_SKILL])
    await session.report("compaction")
    assert.deepEqual(waiting(await ask(session, "Go on.")), [])
  }))

test("a restart of the service does not make an idle skill look needed", () =>
  inSession(async (session) => {
    await ask(session, "Change the form of the demo.")
    await compact(session)
    await ask(session, "Fix the button.")
    await session.restart()
    assert.deepEqual(waiting(await compact(session)), [])
  }))

const forms = { full: "The full text.", brief: "The brief text.", nudge: "The nudge." }
const waitsForOutbox = (id: string, ability?: string): ConditionalInstruction => ({
  id,
  owner: "demo",
  label: id,
  ...(ability ? { ability } : {}),
  on: ["prompt", "tool.after", "compaction"],
  priority: "normal",
  trigger: { when: { pathContains: ["outbox/"] }, followUpAction: "Follow it." },
  forms,
})

/** An engine with one matching change, one compaction and one change elsewhere. */
async function engineWithIdleTexts() {
  const engine = new RizzstructionsEngine()
  engine.register(waitsForOutbox("email-rules", "skill:email-rules"))
  engine.register(waitsForOutbox("small-steps", "reminder:small-steps"))
  const step = (event: "tool.after" | "compaction", changedPaths: string[] = []) =>
    engine.evaluate("s", event, { changedPaths }, { pushTranscript: () => {} })
  await step("tool.after", ["outbox/a.ts"])
  await step("compaction")
  await step("tool.after", ["rattorney/a.ts"])
  return { engine, step }
}

test("a general reminder comes back at every compaction, also without a new match", async () => {
  const { step } = await engineWithIdleTexts()
  assert.deepEqual((await step("compaction")).map(({ ruleId }) => ruleId), ["small-steps"])
})

test("the history names the compaction as the reason, so the adherence does not count the skill as followed", async () => {
  const { engine, step } = await engineWithIdleTexts()
  const before = activeIdsOf(engine, "s")
  const seen = engine.getTrace("s").length
  await step("compaction")
  const reasons = withdrawalReasonsOf(engine.getTrace("s").slice(seen))
  assert.deepEqual(transitionsOf(engine, before, activeIdsOf(engine, "s"), "compaction", reasons), [
    { id: "email-rules", kind: "deactivated", reason: "compaction" },
  ])
})

test("the next match of a removed skill counts as a new activation, not as a return after the compaction", async () => {
  const { step } = await engineWithIdleTexts()
  await step("compaction")
  const brought = await step("tool.after", ["outbox/b.ts"])
  assert.deepEqual(brought.map(({ ruleId, reason }) => [ruleId, reason]), [["email-rules", "activation"]])
})

test("the trace names no removal of a skill that the focus names", async () => {
  const engine = new RizzstructionsEngine()
  engine.register(waitsForOutbox("email-rules", "skill:email-rules"))
  engine.setState("s", FOCUS_STATE_NAMESPACE, { abilities: ["skill:email-rules"] })
  for (let round = 1; round <= 2; round++) await engine.evaluate("s", "compaction", {}, { pushTranscript: () => {} })
  assert.deepEqual(engine.getTrace("s").filter(({ action }) => action === "withdrawn"), [])
})

test("a session that an older build saved keeps its skills at the first compaction", async () => {
  const { engine } = await engineWithIdleTexts()
  const [saved] = engine.exportSessions()
  const rules = saved!.rules.map(([id, { isIdle: _new, ...old }]) => [id, old] as const)
  const next = new RizzstructionsEngine()
  next.register(waitsForOutbox("email-rules", "skill:email-rules"))
  next.importSessions([{ ...saved!, rules: rules as unknown as typeof saved.rules }])
  const brought = await next.evaluate("s", "compaction", {}, { pushTranscript: () => {} })
  assert.deepEqual(brought.map(({ ruleId }) => ruleId), ["email-rules"])
})
