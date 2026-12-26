/**
 * The conditions that the trigger and the until of a rizz may name (SRQ-RIZ-044).
 *
 * The matching passes over a name it does not know: a misspelled condition would make a
 * conditional instruction speak at every call, and a skill would never answer to its trigger.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { RIZZDECK_SKILL_CONDITIONS, RIZZDECK_WORK_CONDITIONS, type Rizzplay } from "@cmoniq/cmoniq-rizzler"
import { RizzstructionsEngine, validateRegistryForSave } from "../src/index.js"
import { PROMPT_CONDITIONS, SKILL_CONDITIONS } from "../src/core/prompt-conditions.js"
import { compileRizzplayPrompts } from "../src/rizzplays/prompts.js"
import { undeliveredInstructions } from "../src/service/missing.js"

const FORMS = { full: "Read the failure.", brief: "Read it.", nudge: "Read." }

/** Every condition of a conditional instruction, each in the shape it is written in. */
const EVERY_CONDITION = {
  tools: ["bash"],
  pathContains: ["src/"],
  commandMatches: "npm test",
  outputMatches: "failed",
  promptMatches: "deploy",
  requestMatches: "\\bbugs?\\b",
  contractPhases: ["validated"],
}

/** The conditions of the trigger of a skill: the phase belongs to the request contract, not to the work. */
const { contractPhases: _phase, ...EVERY_CONDITION_OF_A_SKILL } = EVERY_CONDITION

/** The window of a conditional instruction whose trigger holds these conditions. */
const openedBy = (when: unknown, any?: unknown) => ({ trigger: { when, ...(any ? { any } : {}), followUpAction: "Read the first failure." } })

/** A playbook with one conditional instruction, at every place that may carry one. */
const PLACES: Record<string, (instruction: object) => object> = {
  "the general layer": (instruction) => ({ general: { conditionalInstructions: [instruction] } }),
  "a project handbook without scopes": (instruction) => ({ targets: { shop: { conditionalInstructions: [instruction] } } }),
  "a project handbook": (instruction) => ({ targets: { shop: { scopes: { develop: { conditionalInstructions: [instruction] } } } } }),
  "a usage manual": (instruction) => ({ targets: { shop: { scopes: { use: { conditionalInstructions: [instruction] } } } } }),
  "a craft domain": (instruction) => ({ domains: { testing: { conditionalInstructions: [instruction] } } }),
}

/** The refusal of the validation, or the empty text when it accepts the playbook. */
function refusalOf(playbook: object): string {
  const answer = validateRegistryForSave(playbook, { rizzplaySkills: [] })
  return answer.ok ? "" : answer.error
}

for (const [place, playbookWith] of Object.entries(PLACES)) {
  const refusalOfWindow = (window: object) =>
    refusalOf(playbookWith({ id: "read-the-failure", label: "Read the failure", on: "tool.after", forms: FORMS, ...window }))

  test(`a conditional instruction of ${place} may name every known condition and every end of a window`, () => {
    assert.equal(refusalOfWindow(openedBy(EVERY_CONDITION, [EVERY_CONDITION])), "")
    for (const until of ["step-end", "turn-end", "scope-end", EVERY_CONDITION]) assert.equal(refusalOfWindow({ until }), "")
  })

  test(`an unknown condition of a conditional instruction of ${place} is refused by its name, with the known ones`, () => {
    const windows = [openedBy({ ...EVERY_CONDITION, comandMatches: "x" }), openedBy(EVERY_CONDITION, [{ comandMatches: "x" }]), { until: { comandMatches: "x" } }]
    for (const window of windows) {
      const refusal = refusalOfWindow(window)
      assert.match(refusal, /"comandMatches"/)
      assert.match(refusal, /read-the-failure/)
      for (const known of Object.keys(EVERY_CONDITION)) assert.ok(refusal.includes(known), `the refusal offers ${known}: ${refusal}`)
    }
    assert.match(refusalOfWindow({ until: "session-end" }), /"session-end".*step-end/)
  })
}

test("the trigger of a skill may name every condition on the work, and no other one", () => {
  const refusalOfTrigger = (trigger: unknown) => refusalOf({ skills: { "shop-workflow": { brief: "B.", nudge: "N.", triggers: [trigger] } } })
  assert.equal(refusalOfTrigger(EVERY_CONDITION_OF_A_SKILL), "")
  for (const unknown of ["pathContain", "contractPhases", "focus"]) {
    const refusal = refusalOfTrigger({ ...EVERY_CONDITION_OF_A_SKILL, [unknown]: ["shop/"] })
    assert.ok(refusal.includes(`"${unknown}"`) && refusal.includes("shop-workflow"), refusal)
  }
})

test("a condition in a wrong shape is refused by its name", () => {
  const instruction = (when: object, any?: unknown) => refusalOf(PLACES["the general layer"]!({ id: "read-it", label: "Read it", on: "tool.after", forms: FORMS, ...openedBy(when, any) }))
  assert.match(instruction({ tools: "bash" }), /The tools of the trigger of the conditional instruction "general:read-it" must be a list of words/)
  assert.match(instruction(EVERY_CONDITION, { commandMatches: "npm test" }), /The any of the trigger of the conditional instruction "general:read-it" must be an array/)
  assert.match(instruction({ commandMatches: ["npm test"] }), /The commandMatches of the trigger of the conditional instruction "general:read-it" must be a pattern/)
})

test("the schema of the rizzdeck allows exactly the conditions that rizzstructions knows", () => {
  assert.deepEqual([...RIZZDECK_WORK_CONDITIONS], [...PROMPT_CONDITIONS])
  assert.deepEqual([...RIZZDECK_SKILL_CONDITIONS], [...SKILL_CONDITIONS])
  assert.deepEqual([...PROMPT_CONDITIONS].sort(), Object.keys(EVERY_CONDITION).sort())
})

test("a rizz of a compiled rizzplay that names an unknown condition never speaks, and the others do", async () => {
  const skill = { title: "A skill", description: "A skill.", always: false, priority: "normal", emphasis: [], forms: { ...FORMS, full: "The skill." } }
  const reminder = { title: "A reminder", situation: "you run the tests", priority: "normal", forms: { ...FORMS, full: "The reminder." } }
  const instruction = { title: "An instruction", on: "tool.after", priority: "normal", forms: FORMS }
  const rizzplay = {
    skills: [
      { ...skill, id: "newer", triggers: [{ commandMatches: "npm test" }, { focus: ["skill:x"] }] },
      { ...skill, id: "known", triggers: [{ commandMatches: "npm test" }] },
    ],
    reminders: [
      { ...reminder, id: "newer", triggers: [{ focus: ["skill:x"] }] },
      { ...reminder, id: "known", triggers: [{ commandMatches: "npm test" }] },
    ],
    conditionalInstructions: [
      { ...instruction, id: "newer", ...openedBy({ focus: ["skill:x"] }) },
      { ...instruction, id: "known", ...openedBy({ commandMatches: "npm test" }) },
    ],
  } as unknown as Rizzplay
  const engine = new RizzstructionsEngine()
  for (const prompt of compileRizzplayPrompts(rizzplay, "shop")) engine.register(prompt)

  const spoken = await engine.evaluate("s1", "tool.after", { tool: "bash", command: "npm test", output: "ok" }, { pushTranscript: () => {} })

  assert.deepEqual(spoken.map(({ ruleId }) => ruleId).sort(), ["rizzplay:shop:instruction:known", "rizzplay:shop:reminder:known", "rizzplay:shop:skill:known"])
  const refused = engine.getTrace("s1").filter(({ action }) => action === "error")
  assert.deepEqual(refused.map(({ ruleId }) => ruleId).sort(), ["rizzplay:shop:instruction:newer", "rizzplay:shop:reminder:newer", "rizzplay:shop:skill:newer"])
  for (const { reason } of refused) assert.match(reason ?? "", /"focus"/)
  for (const { detail } of undeliveredInstructions(refused, [], [], new Set())) assert.match(detail, /The way out: update rizzstructions .*shop/)
})
