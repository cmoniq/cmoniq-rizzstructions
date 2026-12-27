import test from "node:test"
import assert from "node:assert/strict"
import type { Rizzplay } from "@cmoniq/cmoniq-rizzler"
import { RizzstructionsEngine, validateRegistryForSave, type InstructionEvent, type ServiceEventAnswer, type TargetRegistry } from "../src/index.js"
import { compileRizzplayPrompts } from "../src/rizzplays/prompts.js"
import { broughtIn, forms, runSession, takenOut, type FocusedSession, type TestPlaybook } from "./focused-session.js"

/**
 * A general reminder with a situation waits for it, and a reminder without one comes at once.
 *
 * The situation begins with a call of the agent, or with the phase of the request contract in which
 * the reading of a request is recorded. From then on the reminder belongs to the session.
 */

const PLAYBOOK: TestPlaybook = {
  registry: {
    general: {
      description: "The rules that hold everywhere.",
      reminders: [
        { id: "stay-calm", title: "Stay calm", forms: forms("Stay-calm") },
        {
          id: "precise-changes",
          title: "Precise changes",
          situation: "you start to work on a request",
          triggers: [{ contractPhases: ["working"] }],
          forms: forms("Precise-changes"),
        },
        {
          id: "sync-docs",
          title: "Sync docs",
          situation: "you commit a change",
          triggers: [{ commandMatches: "\\bgit commit\\b" }],
          forms: forms("Sync-docs"),
        },
      ],
    },
    domains: { naming: { rules: "domains/naming/AGENTS.md", rulesBrief: "Naming brief.", rulesNudge: "Naming nudge." } },
  } as TargetRegistry,
  ruleFolders: ["domains/naming"],
  skillFolders: {},
}

const inSession = (run: (session: FocusedSession) => Promise<void>) => runSession(PLAYBOOK, undefined, run)

const message = (session: FocusedSession, text = "Rename the cart") => session.at("prompt", { text })
const commit = (session: FocusedSession) => session.at("pre-tool", { tool: "bash", command: "git commit -m 'rename the cart'" })

/** The reminders an answer delivers, each with its form. */
const spoken = (answer: ServiceEventAnswer) =>
  answer.deliveries.filter(({ id }) => id.startsWith("reminder:")).map(({ id, form }) => `${id} ${form}`).sort()

test("a reminder with a situation comes in full when its situation begins, and not before", () =>
  inSession(async (session) => {
    await session.publishContract({ phase: "reading" })
    assert.deepEqual(broughtIn(await message(session)), ["reminder:stay-calm"], "the reading is not recorded yet")

    await session.publishContract({ phase: "working" })
    assert.deepEqual(spoken(await session.unmatchedCall()), ["reminder:precise-changes full"])
    assert.deepEqual(spoken(await commit(session)), ["reminder:sync-docs full"])
  }))

test("a reminder whose situation has begun stays silent while the context holds it, and comes back after a compaction", () =>
  inSession(async (session) => {
    await session.publishContract({ phase: "working" })
    await message(session)
    await commit(session)

    await session.publishContract({ phase: "reading" })
    assert.deepEqual(spoken(await message(session, "Now rename the order")), [], "a new message begins no text again")
    await session.publishContract({ phase: "working" })
    assert.deepEqual(spoken(await commit(session)), [], "the next commit neither")

    const again = await session.at("compaction", {})
    assert.deepEqual(broughtIn(again), ["reminder:precise-changes", "reminder:stay-calm", "reminder:sync-docs"])
  }))

test("without a request contract, a reminder that waits for its reading comes with the first message", () =>
  inSession(async (session) => {
    assert.deepEqual(broughtIn(await message(session)), ["reminder:precise-changes", "reminder:stay-calm"])
  }))

test("a focus that does not name a reminder does not withdraw a situation-less reminder or block a waiting one", () =>
  inSession(async (session) => {
    await session.focusOn("domain:naming")
    await session.publishContract({ phase: "working" })
    const first = broughtIn(await message(session))
    assert.ok(first.includes("reminder:precise-changes"), "its situation has begun")
    assert.ok(first.includes("reminder:stay-calm"), "a reminder without a situation holds in every session, whatever the focus names")
    assert.deepEqual(broughtIn(await commit(session)), ["reminder:sync-docs"])

    await session.focusOn()
    assert.deepEqual(takenOut(await session.unmatchedCall()), ["rule:domain:naming"], "unloading focus keeps both situation-less and triggered reminders")
  }))

test("a focus that names a waiting reminder brings it before its situation, and takes it out again", () =>
  inSession(async (session) => {
    await session.publishContract({ phase: "reading" })
    await session.focusOn("reminder:sync-docs")
    assert.deepEqual(broughtIn(await message(session)), ["reminder:stay-calm", "reminder:sync-docs"])

    await session.focusOn("domain:naming")
    assert.deepEqual(takenOut(await session.unmatchedCall()), ["reminder:sync-docs"])
    assert.deepEqual(broughtIn(await commit(session)), ["reminder:sync-docs"], "now its situation begins")
    await session.focusOn("domain:naming")
    assert.deepEqual(takenOut(await session.unmatchedCall()), [], "a reminder whose situation has begun stays")
  }))

test("a reminder of a deck waits for its situation like a reminder of the playbook", async () => {
  const reminder = { priority: "normal", emphasis: [] }
  const rizzplay = {
    skills: [],
    reminders: [
      { ...reminder, id: "at-once", title: "At once", forms: forms("At-once") },
      { ...reminder, id: "at-work", title: "At work", situation: "you start to work on a request", triggers: [{ contractPhases: ["working"] }], forms: forms("At-work") },
      { ...reminder, id: "at-close", title: "At close", situation: "you close a task", triggers: [{ tools: ["close_task"] }, { commandMatches: "task close" }], forms: forms("At-close") },
    ],
    conditionalInstructions: [],
  } as unknown as Rizzplay
  const engine = new RizzstructionsEngine()
  const prompts = compileRizzplayPrompts(rizzplay, "demo")
  for (const prompt of prompts) engine.register(prompt)
  assert.deepEqual(prompts.map(({ ability }) => ability), [undefined, "reminder:at-work", "reminder:at-close"], "a focus can name what waits")
  const spokenAt = async (event: InstructionEvent, payload: Record<string, unknown> = {}) =>
    (await engine.evaluate("s1", event, payload, { pushTranscript: () => {} })).map(({ ruleId, form }) => `${ruleId.split(":").at(-1)} ${form}`)

  engine.setState("s1", "contract", { phase: "reading" })
  assert.deepEqual(await spokenAt("prompt", { prompt: "Close the task" }), ["at-once full"])
  engine.setState("s1", "contract", { phase: "working" })
  assert.deepEqual(await spokenAt("tool.after", { tool: "bash", command: "ls" }), ["at-work full"])
  assert.deepEqual(await spokenAt("tool.before", { tool: "bash", command: "demo task close t-1" }), ["at-close full"])
  assert.deepEqual(await spokenAt("tool.before", { tool: "close_task" }), [], "the context holds it")
})

test("a reminder of a deck that nothing can bring is refused by name, and the others come", async () => {
  const reminder = { priority: "normal", emphasis: [], situation: "you close a task" }
  const rizzplay = {
    skills: [],
    reminders: [
      { ...reminder, id: "lost", title: "Lost", triggers: [], forms: forms("Lost") },
      { ...reminder, id: "known", title: "Known", triggers: [{ commandMatches: "task close" }], forms: forms("Known") },
    ],
    conditionalInstructions: [],
  } as unknown as Rizzplay
  const engine = new RizzstructionsEngine()
  for (const prompt of compileRizzplayPrompts(rizzplay, "demo")) engine.register(prompt)

  const spokenRules = await engine.evaluate("s1", "tool.before", { tool: "bash", command: "demo task close t-1" }, { pushTranscript: () => {} })
  assert.deepEqual(spokenRules.map(({ ruleId }) => ruleId), ["rizzplay:demo:reminder:known"])
  const [refused] = engine.getTrace("s1").filter(({ action }) => action === "error")
  assert.equal(refused?.ruleId, "rizzplay:demo:reminder:lost")
  assert.match(refused?.reason ?? "", /"lost" names a situation and no trigger/)
})

test("without a request contract, an instruction for the moment of a phase stays silent", async () => {
  const engine = new RizzstructionsEngine()
  engine.register({
    id: "at-work",
    owner: "demo",
    label: "At work",
    on: ["prompt", "tool.after"],
    trigger: { when: { contractPhases: ["working"] }, followUpAction: "Go on." },
    forms: forms("At-work"),
  })
  const spokenOn = async (event: InstructionEvent) => (await engine.evaluate("s1", event, { prompt: "Go on" }, { pushTranscript: () => {} })).map(({ ruleId }) => ruleId)

  assert.deepEqual(await spokenOn("prompt"), [], "that moment does not exist here")
  engine.setState("s1", "contract", { phase: "working" })
  assert.deepEqual(await spokenOn("tool.after"), ["at-work"])
})

test("a reminder is refused when nothing can bring it", () => {
  const refusalOf = (change: Record<string, unknown>) => {
    const answer = validateRegistryForSave({
      general: { reminders: [{ id: "sync-docs", title: "Sync docs", forms: forms("Sync-docs"), ...change }] },
    })
    return answer.ok ? "" : answer.error
  }

  const situation = "you commit a change"
  assert.equal(refusalOf({ situation, triggers: [{ commandMatches: "git commit" }] }), "")
  assert.equal(refusalOf({ situation, triggers: [{ contractPhases: ["working"] }] }), "", "a reminder may wait for a phase of the request contract")
  assert.match(refusalOf({ situation }), /"Sync docs" names a situation and no trigger/)
  assert.match(refusalOf({ situation, triggers: [] }), /names a situation and no trigger/)
  assert.match(refusalOf({ situation, triggers: [{}] }), /names a situation and no trigger/)
  assert.match(refusalOf({ situation: " ", triggers: [{ commandMatches: "x" }] }), /You need it when/)
  assert.match(refusalOf({ situation, triggers: [{ comandMatches: "git commit" }] }), /The condition "comandMatches" of a trigger of the reminder "Sync docs" is unknown/)
  assert.match(refusalOf({ triggers: [{ commandMatches: "git commit" }] }), /"Sync docs" names triggers and no situation/)
})

test("a running session names a reminder that nothing can bring instead of losing it", async () => {
  const lost = { id: "lost", title: "Lost", situation: "you commit a change", forms: forms("Lost") }
  const playbook = { ...PLAYBOOK, registry: { general: { reminders: [lost] } } as unknown as TargetRegistry }
  await runSession(playbook, undefined, async (session) => {
    const answer = await message(session)
    assert.deepEqual(answer.deliveries.filter(({ id }) => id === "reminder:lost"), [])
    assert.match(JSON.stringify(answer), /names a situation and no trigger/)
  })
})
