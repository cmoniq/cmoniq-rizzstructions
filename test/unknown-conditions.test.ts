/**
 * The conditions that the trigger and the until of a rizz may name (SRQ-RIZ-044).
 *
 * The matching passes over a name it does not know: a misspelled condition would make a
 * conditional instruction speak at every call, and a skill would never answer to its trigger.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { RIZZDECK_FOLLOW_UP_CONDITIONS, RIZZDECK_SKILL_CONDITIONS, RIZZDECK_WORK_CONDITIONS, type Rizzplay } from "@cmoniq/cmoniq-rizzler"
import { RizzstructionsEngine, validateRegistryForSave } from "../src/index.js"
import { FOLLOW_UP_CONDITIONS, PROMPT_CONDITIONS, SKILL_CONDITIONS } from "../src/core/prompt-conditions.js"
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
  namesPath: ["src/"],
  addsText: " as any",
  contractPhases: ["validated"],
}

/** The conditions of the trigger of a skill: the phase belongs to the request contract, a skill waits for paths with `pathContains`, and it has to arrive before a text is written. */
const { contractPhases: _phase, namesPath: _named, addsText: _written, ...EVERY_CONDITION_OF_A_SKILL } = EVERY_CONDITION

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
  for (const unknown of ["pathContain", "contractPhases", "addsText", "focus"]) {
    const refusal = refusalOfTrigger({ ...EVERY_CONDITION_OF_A_SKILL, [unknown]: ["shop/"] })
    assert.ok(refusal.includes(`"${unknown}"`) && refusal.includes("shop-workflow"), refusal)
  }
})

test("a condition in a wrong shape is refused by its name", () => {
  const instruction = (when: object, any?: unknown) => refusalOf(PLACES["the general layer"]!({ id: "read-it", label: "Read it", on: "tool.after", forms: FORMS, ...openedBy(when, any) }))
  assert.match(instruction({ tools: "bash" }), /The tools of the trigger of the conditional instruction "general:read-it" must be a list of words/)
  assert.match(instruction(EVERY_CONDITION, { commandMatches: "npm test" }), /The any of the trigger of the conditional instruction "general:read-it" must be an array/)
  assert.match(instruction({ commandMatches: ["npm test"] }), /The commandMatches of the trigger of the conditional instruction "general:read-it" must be a pattern/)
  assert.match(instruction({ addsText: [" as any"] }), /The addsText of the trigger of the conditional instruction "general:read-it" must be a text/)
})

/** The values that match never or always, with the words of their refusal. */
const VALUES_WITHOUT_A_CHOICE: readonly (readonly [object, RegExp])[] = [
  [{ commandMatches: "git push(" }, /The commandMatches of PLACE is "git push\(", and that is no regular expression, so it matches never \(.+\)\. Write a pattern that compiles\./],
  [{ promptMatches: "" }, /The promptMatches of PLACE is "", and an empty pattern matches every text\. Write the pattern, or take the condition out\./],
  [{ tools: [] }, /The tools of PLACE is \[\], and an empty list matches every moment\. Name at least one word, or take the condition out\./],
  [{ pathContains: [""] }, /The pathContains of PLACE is \[""\], and an empty word matches every moment\. Take the empty word out\./],
  [{ contractPhases: ["working", " "] }, /The contractPhases of PLACE is \["working"," "\], and an empty word matches every moment\./],
  [{ addsText: " " }, /The addsText of PLACE is " ", and an empty text stands in every line\. Write the text, or take the condition out\./],
  [{ addsText: "a\nb" }, /The addsText of PLACE is "a\\nb", and no line holds a line break, so it matches never\. Write a text of one line\./],
]

/** The conditions that a trigger of a skill does not know. */
const NOT_IN_A_SKILL = ["contractPhases", "addsText"]

/** The pattern of a refusal with the words of the place put in. */
const at = (pattern: RegExp, place: string) => new RegExp(pattern.source.replace("PLACE", place))

test("a value that matches never or always is refused in the when, in an any and in an until", () => {
  const instruction = (window: object) => refusalOf(PLACES["the general layer"]!({ id: "read-it", label: "Read it", on: "tool.after", forms: FORMS, ...window }))
  for (const [conditions, refusal] of VALUES_WITHOUT_A_CHOICE) {
    const trigger = at(refusal, 'the trigger of the conditional instruction "general:read-it"')
    assert.match(instruction(openedBy(conditions)), trigger)
    assert.match(instruction(openedBy(EVERY_CONDITION, [conditions])), trigger)
    assert.match(instruction({ until: conditions }), at(refusal, 'the until of the conditional instruction "general:read-it"'))
  }
})

test("a value that matches never or always is refused in the trigger of a skill", () => {
  for (const [conditions, refusal] of VALUES_WITHOUT_A_CHOICE) {
    if (NOT_IN_A_SKILL.some((name) => name in conditions)) continue
    const answer = refusalOf({ skills: { "shop-workflow": { brief: "B.", nudge: "N.", triggers: [{ commandMatches: "npm test" }, conditions] } } })
    assert.match(answer, at(refusal, "a trigger of .*shop-workflow.*"))
  }
})

test("a rizz of a compiled rizzplay whose pattern does not compile never speaks, and the others do", async () => {
  const instruction = { title: "An instruction", on: "tool.after", priority: "normal", forms: FORMS }
  const rizzplay = {
    skills: [],
    reminders: [],
    conditionalInstructions: [
      { ...instruction, id: "broken", ...openedBy({ commandMatches: "npm test(" }) },
      { ...instruction, id: "known", ...openedBy({ commandMatches: "npm test" }) },
    ],
  } as unknown as Rizzplay
  const engine = new RizzstructionsEngine()
  for (const prompt of compileRizzplayPrompts(rizzplay, "shop")) engine.register(prompt)

  const spoken = await engine.evaluate("s1", "tool.after", { tool: "bash", command: "npm test", output: "ok" }, { pushTranscript: () => {} })

  assert.deepEqual(spoken.map(({ ruleId }) => ruleId), ["rizzplay:shop:instruction:known"])
  const refused = engine.getTrace("s1").filter(({ action }) => action === "error")
  assert.deepEqual(refused.map(({ ruleId }) => ruleId), ["rizzplay:shop:instruction:broken"])
  assert.match(refused[0]?.reason ?? "", /no regular expression/)
})

test("the schema of the rizzdeck allows exactly the conditions that rizzstructions knows", () => {
  assert.deepEqual([...RIZZDECK_WORK_CONDITIONS], [...PROMPT_CONDITIONS])
  assert.deepEqual([...RIZZDECK_SKILL_CONDITIONS], [...SKILL_CONDITIONS])
  assert.deepEqual([...RIZZDECK_FOLLOW_UP_CONDITIONS], [...FOLLOW_UP_CONDITIONS])
  assert.deepEqual([...PROMPT_CONDITIONS].sort(), Object.keys(EVERY_CONDITION).sort())
})

test("followUpCheck accepts only tools, pathContains, and commandMatches with valid values across playbook rizzes", () => {
  const valid = { tools: ["bash"], pathContains: ["src/"], commandMatches: "npm\\s+test" }
  const targets: readonly (readonly [string, (check: unknown) => object])[] = [
    ["conditional instruction", (followUpCheck) => PLACES["the general layer"]!({ id: "ci-1", label: "CI 1", on: "tool.after", forms: FORMS, followUpCheck })],
    ["reminder", (followUpCheck) => ({ general: { reminders: [{ id: "rem-1", title: "Rem 1", forms: FORMS, followUpCheck }] } })],
    ["disabled reminder", (followUpCheck) => ({ general: { reminders: [{ id: "rem-2", title: "Rem 2", enabled: false, forms: FORMS, followUpCheck }] } })],
    ["skill", (followUpCheck) => ({ skills: { "shop-workflow": { brief: "B.", nudge: "N.", followUpCheck } } })],
  ]

  for (const [label, build] of targets) {
    assert.equal(refusalOf(build(valid)), "", `${label} accepts valid followUpCheck`)
    assert.match(refusalOf(build({})), /names no condition/, `${label} refuses empty followUpCheck`)
    assert.match(refusalOf(build("npm test")), /must be an object/, `${label} refuses non-object followUpCheck`)
    for (const disallowed of ["outputMatches", "promptMatches", "requestMatches", "contractPhases", "comandMatches"]) {
      const refusal = refusalOf(build({ [disallowed]: disallowed === "contractPhases" ? ["validated"] : "x" }))
      assert.match(refusal, new RegExp(`"${disallowed}"`), `${label} refuses ${disallowed}: ${refusal}`)
    }
    assert.match(refusalOf(build({ tools: [] })), /empty list/, `${label} refuses empty tools list`)
    assert.match(refusalOf(build({ pathContains: [""] })), /empty word/, `${label} refuses empty word`)
    assert.match(refusalOf(build({ commandMatches: "" })), /empty pattern/, `${label} refuses empty pattern`)
    assert.match(refusalOf(build({ commandMatches: "npm test(" })), /no regular expression/, `${label} refuses invalid regex`)
  }
})

test("a rizz of a compiled rizzplay with an invalid followUpCheck never speaks, and the others do", async () => {
  const skill = { title: "A skill", description: "A skill.", always: false, priority: "normal", emphasis: [], forms: { ...FORMS, full: "The skill." } }
  const reminder = { title: "A reminder", situation: "you run the tests", priority: "normal", forms: { ...FORMS, full: "The reminder." } }
  const instruction = { title: "An instruction", on: "tool.after", priority: "normal", forms: FORMS }
  const rizzplay = {
    skills: [
      { ...skill, id: "bad", triggers: [{ commandMatches: "npm test" }], followUpCheck: { outputMatches: "pass" } },
      { ...skill, id: "good", triggers: [{ commandMatches: "npm test" }], followUpCheck: { commandMatches: "npm test" } },
    ],
    reminders: [
      { ...reminder, id: "bad", triggers: [{ commandMatches: "npm test" }], followUpCheck: { tools: [] } },
      { ...reminder, id: "good", triggers: [{ commandMatches: "npm test" }], followUpCheck: { tools: ["bash"] } },
    ],
    conditionalInstructions: [
      { ...instruction, id: "bad", ...openedBy({ commandMatches: "npm test" }), followUpCheck: { commandMatches: "bad(" } },
      { ...instruction, id: "good", ...openedBy({ commandMatches: "npm test" }), followUpCheck: { pathContains: ["test/"] } },
    ],
  } as unknown as Rizzplay
  const engine = new RizzstructionsEngine()
  for (const prompt of compileRizzplayPrompts(rizzplay, "shop")) engine.register(prompt)

  const spoken = await engine.evaluate("s1", "tool.after", { tool: "bash", command: "npm test", output: "ok" }, { pushTranscript: () => {} })

  assert.deepEqual(
    spoken.map(({ ruleId }) => ruleId).sort(),
    ["rizzplay:shop:instruction:good", "rizzplay:shop:reminder:good", "rizzplay:shop:skill:good"],
  )
  const refused = engine.getTrace("s1").filter(({ action }) => action === "error")
  assert.deepEqual(
    refused.map(({ ruleId }) => ruleId).sort(),
    ["rizzplay:shop:instruction:bad", "rizzplay:shop:reminder:bad", "rizzplay:shop:skill:bad"],
  )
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

test("situationCheck accepts only tools, pathContains, and commandMatches, and requires followUpCheck across playbook rizzes", () => {
  const validFollowUp = { commandMatches: "validate_config\\.py" }
  const validSituation = { tools: ["edit"], pathContains: ["02_configs/opencode/"], commandMatches: "opencode" }
  const targets: readonly (readonly [string, (situationCheck: unknown, withFollowUp?: boolean) => object])[] = [
    [
      "conditional instruction",
      (situationCheck, withFollowUp = true) =>
        PLACES["the general layer"]!({
          id: "ci-sit",
          label: "CI Sit",
          on: "tool.after",
          forms: FORMS,
          ...(withFollowUp ? { followUpCheck: validFollowUp } : {}),
          situationCheck,
        }),
    ],
    [
      "reminder",
      (situationCheck, withFollowUp = true) => ({
        general: {
          reminders: [
            {
              id: "rem-sit",
              title: "Rem Sit",
              forms: FORMS,
              ...(withFollowUp ? { followUpCheck: validFollowUp } : {}),
              situationCheck,
            },
          ],
        },
      }),
    ],
    [
      "disabled reminder",
      (situationCheck, withFollowUp = true) => ({
        general: {
          reminders: [
            {
              id: "rem-sit-off",
              title: "Rem Sit Off",
              enabled: false,
              forms: FORMS,
              ...(withFollowUp ? { followUpCheck: validFollowUp } : {}),
              situationCheck,
            },
          ],
        },
      }),
    ],
    [
      "skill",
      (situationCheck, withFollowUp = true) => ({
        skills: {
          "shop-workflow": {
            brief: "B.",
            nudge: "N.",
            ...(withFollowUp ? { followUpCheck: validFollowUp } : {}),
            situationCheck,
          },
        },
      }),
    ],
  ]

  for (const [label, build] of targets) {
    assert.equal(refusalOf(build(validSituation, true)), "", `${label} accepts valid situationCheck with followUpCheck`)
    assert.match(refusalOf(build(validSituation, false)), /followUpCheck/, `${label} refuses situationCheck without followUpCheck`)
    assert.match(refusalOf(build({})), /names no condition/, `${label} refuses empty situationCheck`)
    assert.match(refusalOf(build("02_configs/")), /must be an object/, `${label} refuses non-object situationCheck`)
    for (const disallowed of ["outputMatches", "promptMatches", "requestMatches", "contractPhases", "pathContain"]) {
      const refusal = refusalOf(build({ [disallowed]: disallowed === "contractPhases" ? ["validated"] : "x" }))
      assert.match(refusal, new RegExp(`"${disallowed}"`), `${label} refuses ${disallowed}: ${refusal}`)
    }
    assert.match(refusalOf(build({ tools: [] })), /empty list/, `${label} refuses empty tools list`)
    assert.match(refusalOf(build({ pathContains: [""] })), /empty word/, `${label} refuses empty word`)
    assert.match(refusalOf(build({ commandMatches: "" })), /empty pattern/, `${label} refuses empty pattern`)
    assert.match(refusalOf(build({ commandMatches: "bad(" })), /no regular expression/, `${label} refuses invalid regex`)
  }
})

test("a rizz of a compiled rizzplay with an invalid situationCheck or without followUpCheck never speaks, and the others do", async () => {
  const validFollowUp = { commandMatches: "npm test" }
  const validSituation = { pathContains: ["src/"] }
  const skill = { title: "A skill", description: "A skill.", always: false, priority: "normal", emphasis: [], forms: { ...FORMS, full: "The skill." } }
  const reminder = { title: "A reminder", situation: "you run the tests", priority: "normal", forms: { ...FORMS, full: "The reminder." } }
  const instruction = { title: "An instruction", on: "tool.after", priority: "normal", forms: FORMS }
  const rizzplay = {
    skills: [
      { ...skill, id: "no-followup", triggers: [{ commandMatches: "npm test" }], situationCheck: validSituation },
      { ...skill, id: "bad-cond", triggers: [{ commandMatches: "npm test" }], followUpCheck: validFollowUp, situationCheck: { outputMatches: "x" } },
      { ...skill, id: "good", triggers: [{ commandMatches: "npm test" }], followUpCheck: validFollowUp, situationCheck: validSituation },
    ],
    reminders: [
      { ...reminder, id: "no-followup", triggers: [{ commandMatches: "npm test" }], situationCheck: validSituation },
      { ...reminder, id: "bad-empty", triggers: [{ commandMatches: "npm test" }], followUpCheck: validFollowUp, situationCheck: { pathContains: [] } },
      { ...reminder, id: "good", triggers: [{ commandMatches: "npm test" }], followUpCheck: validFollowUp, situationCheck: validSituation },
    ],
    conditionalInstructions: [
      { ...instruction, id: "no-followup", ...openedBy({ commandMatches: "npm test" }), situationCheck: validSituation },
      { ...instruction, id: "bad-regex", ...openedBy({ commandMatches: "npm test" }), followUpCheck: validFollowUp, situationCheck: { commandMatches: "bad(" } },
      { ...instruction, id: "good", ...openedBy({ commandMatches: "npm test" }), followUpCheck: validFollowUp, situationCheck: validSituation },
    ],
  } as unknown as Rizzplay
  const engine = new RizzstructionsEngine()
  for (const prompt of compileRizzplayPrompts(rizzplay, "shop")) engine.register(prompt)

  const spoken = await engine.evaluate("s1", "tool.after", { tool: "bash", command: "npm test", output: "ok" }, { pushTranscript: () => {} })

  assert.deepEqual(
    spoken.map(({ ruleId }) => ruleId).sort(),
    ["rizzplay:shop:instruction:good", "rizzplay:shop:reminder:good", "rizzplay:shop:skill:good"],
  )
  const refused = engine.getTrace("s1").filter(({ action }) => action === "error")
  assert.deepEqual(
    refused.map(({ ruleId }) => ruleId).sort(),
    [
      "rizzplay:shop:instruction:bad-regex",
      "rizzplay:shop:instruction:no-followup",
      "rizzplay:shop:reminder:bad-empty",
      "rizzplay:shop:reminder:no-followup",
      "rizzplay:shop:skill:bad-cond",
      "rizzplay:shop:skill:no-followup",
    ],
  )
})
