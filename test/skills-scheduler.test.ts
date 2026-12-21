import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  DEFAULT_ATTENTION_BUDGET,
  EMPTY_SCHEDULE_STATE,
  matchesSkillTrigger,
  stepSkills,
  triggeredSkillIds,
  type AttentionBudget,
  type SessionSkill,
  type SkillDeliveryReason,
  type SkillFormKind,
  type SkillPriority,
  type SkillRegistryEntry,
} from "../src/index.js"

/**
 * The budget of the tests: the one Simon approved on 2026-12-05.
 *
 * Every number of the worked examples is derived from it, so that the arithmetic of a test is
 * readable: 5000 tokens per 10 steps are 500 tokens of credit per step.
 */
const BUDGET: AttentionBudget = DEFAULT_ATTENTION_BUDGET

/**
 * A skill whose forms have the given lengths.
 *
 * The text of a form is as long as its length in tokens needs (four characters per token), so
 * that the estimate of the tokens and the length of the test agree.
 */
function makeSkill(
  id: string,
  priority: SkillPriority,
  lengths: { full: number; brief: number; nudge: number },
): SessionSkill {
  const text = (tokens: number) => "x".repeat(tokens * 4)
  return {
    id,
    priority,
    weight: BUDGET.priorityWeights[priority],
    triggers: [],
    forms: {
      full: text(lengths.full),
      brief: text(lengths.brief),
      nudge: text(lengths.nudge),
    },
    lengths,
  }
}

/** The delivery of one step, with the step it happened in. */
interface LoggedDelivery {
  readonly step: number
  readonly skillId: string
  readonly form: SkillFormKind
  readonly reason: SkillDeliveryReason
}

/** Run the steps of a session and note every delivery with the step it happened in. */
function runSession(
  steps: number,
  skills: readonly SessionSkill[],
  extra: (step: number) => { triggered?: readonly string[]; compacted?: boolean } = () => ({}),
): { deliveries: LoggedDelivery[]; state: ReturnType<typeof stepSkills>["state"] } {
  let state = EMPTY_SCHEDULE_STATE
  const deliveries: LoggedDelivery[] = []
  for (let step = 1; step <= steps; step++) {
    const result = stepSkills(state, BUDGET, { skills, ...extra(step) })
    state = result.state
    for (const delivery of result.deliveries) {
      deliveries.push({
        step,
        skillId: delivery.skillId,
        form: delivery.form,
        reason: delivery.reason,
      })
    }
  }
  return { deliveries, state }
}

/** The steps at which one form of one skill was delivered. */
function stepsOf(deliveries: readonly LoggedDelivery[], form: SkillFormKind, skillId?: string): number[] {
  return deliveries
    .filter((d) => d.form === form && (skillId === undefined || d.skillId === skillId))
    .map((d) => d.step)
}

// --- The worked examples of the draft -------------------------------------------------------------

test("one skill alone gets the whole budget, whatever its priority is", () => {
  // 5000 tokens per 10 steps are 500 tokens of credit per step; a skill alone gets all of it,
  // and its credit is split 50/30/20: the full form earns 250 tokens per step and is 2000
  // tokens long, so it comes every eighth step.
  const low = makeSkill("low", "low", { full: 2000, brief: 400, nudge: 30 })
  const { deliveries, state } = runSession(40, [low])

  assert.deepEqual(stepsOf(deliveries, "full"), [1, 16, 24, 32, 40])
  // The first full form is the start of the skill: it is charged at once, so the account of
  // the skill is in debt and the next full form comes 15 steps later, then every 8 steps.
  assert.equal(deliveries[0].reason, "start")
  // The brief earns 150 tokens per step and is 400 tokens long: every third step.
  assert.deepEqual(stepsOf(deliveries, "brief"), [3, 6, 9, 12, 15, 18, 21, 25, 28, 31, 34, 37])
  // The nudge earns 100 tokens per step and is 30 tokens long: it is due at every step, and it
  // yields to the stronger form when one of them wins the step.
  const nudgeSteps = stepsOf(deliveries, "nudge")
  assert.equal(
    nudgeSteps.length,
    40 - stepsOf(deliveries, "brief").length - stepsOf(deliveries, "full").length,
  )
  assert.ok(nudgeSteps.every((step) => !stepsOf(deliveries, "brief").includes(step)))
  // The credit of the step is the whole budget, and the account of a form holds at most one form.
  assert.deepEqual(state.accounts.low, { full: 0, brief: 400, nudge: 30 })
})

test("a high and a low skill share the budget by their weight", () => {
  // The weight of a high skill is 4 and the weight of a low one is 1: the high one gets 80 %
  // of the credit of the step (400 tokens), the low one 20 % (100 tokens).
  const high = makeSkill("high", "high", { full: 2000, brief: 400, nudge: 30 })
  const low = makeSkill("low", "low", { full: 2000, brief: 400, nudge: 30 })

  // The credit of the first step, seen in the accounts: the brief of the high skill earns 120
  // tokens (400 of credit at 30 % for the brief), the one of the low skill 30.
  const first = stepSkills(EMPTY_SCHEDULE_STATE, BUDGET, { skills: [high, low] })
  assert.equal(first.state.accounts.high.brief, 120)
  assert.equal(first.state.accounts.low.brief, 30)
  assert.equal(
    first.state.accounts.high.brief / (first.state.accounts.high.brief + first.state.accounts.low.brief),
    0.8,
  )

  const { deliveries } = runSession(40, [high, low])

  // The high skill earns 200 tokens per step for its full form: every tenth step. The low one
  // earns 50: every fortieth step, which is beyond the forty steps of this run.
  assert.deepEqual(stepsOf(deliveries, "full", "high"), [1, 20, 30, 40])
  assert.deepEqual(stepsOf(deliveries, "full", "low"), [1])
  // The brief of the high skill comes every fourth step, the one of the low skill every
  // fourteenth: the low skill waits longer for the same text.
  assert.deepEqual(stepsOf(deliveries, "brief", "high"), [4, 8, 12, 16, 21, 25, 29, 33, 37])
  assert.deepEqual(stepsOf(deliveries, "brief", "low"), [14, 28])
})

test("ten normal skills share the budget evenly and their full forms wait", () => {
  // Ten skills of the priority normal: each of them gets a tenth of the credit of the step
  // (50 tokens), and the full form of 2000 tokens needs 25 tokens per step: it comes after
  // 80 steps, far beyond the run.
  const skills = Array.from({ length: 10 }, (_, index) =>
    makeSkill(`n${index}`, "normal", { full: 2000, brief: 400, nudge: 30 }),
  )
  const { deliveries } = runSession(40, skills)

  // The full form comes once, at the start of every skill, and then waits.
  assert.deepEqual(stepsOf(deliveries, "full"), skills.map(() => 1).flat())
  // The brief of a skill comes after 27 steps (400 tokens at 15 tokens per step).
  assert.deepEqual(stepsOf(deliveries, "brief", "n0"), [27])
  // The nudge comes every third step (30 tokens at 10 tokens per step).
  assert.deepEqual(stepsOf(deliveries, "nudge", "n0"), [3, 6, 9, 12, 15, 18, 21, 24, 28, 31, 34, 37, 40])
})

test("a step delivers at most one form of a skill, and the strongest one wins", () => {
  const skill = makeSkill("a-skill", "normal", { full: 100, brief: 50, nudge: 10 })
  const { deliveries } = runSession(20, [skill])

  const steps = new Set(deliveries.map((d) => d.step))
  assert.equal(steps.size, deliveries.length)
  // The full form is the strongest and is due first: it comes before the weaker forms.
  const first = deliveries[0]
  assert.equal(first.form, "full")
  assert.equal(first.reason, "start")
})

// --- The forms that come at once -------------------------------------------------------------------

test("the start of a skill brings the full skill at once and is charged", () => {
  const skill = makeSkill("a-skill", "normal", { full: 2000, brief: 400, nudge: 30 })
  const first = stepSkills(EMPTY_SCHEDULE_STATE, BUDGET, { skills: [skill] })

  assert.equal(first.deliveries.length, 1)
  assert.equal(first.deliveries[0].form, "full")
  assert.equal(first.deliveries[0].reason, "start")
  // The account paid for the full skill with the credit of one step: it is in debt.
  assert.equal(first.state.accounts["a-skill"].full, -1750)
})

test("a compaction brings the brief form of every skill and forgets the debt of the full form", () => {
  const skills = [
    makeSkill("one", "normal", { full: 2000, brief: 400, nudge: 30 }),
    makeSkill("two", "normal", { full: 2000, brief: 400, nudge: 30 }),
  ]
  let state = EMPTY_SCHEDULE_STATE
  state = stepSkills(state, BUDGET, { skills }).state
  // The start charged the full form of every skill: the accounts are in debt.
  assert.ok(state.accounts["one"].full < 0)

  const compacted = stepSkills(state, BUDGET, { skills, compacted: true })

  assert.deepEqual(
    compacted.deliveries.map((d) => [d.skillId, d.form, d.reason]),
    [
      ["one", "brief", "compaction"],
      ["two", "brief", "compaction"],
    ],
  )
  // The compaction starts the accounts over: the debt of the full form is gone with the context.
  assert.ok(compacted.state.accounts["one"].full >= 0)
})

test("a matching trigger brings the full skill at once and is charged", () => {
  const skill = makeSkill("a-skill", "normal", { full: 2000, brief: 400, nudge: 30 })
  // The start charges the full skill (account −1750 after its 250 of credit), and seven more
  // steps of 250 pay it back: the trigger comes when the account is at zero again.
  let state = runSession(8, [skill]).state
  const withoutTrigger = stepSkills(state, BUDGET, { skills: [skill] })
  const withTrigger = stepSkills(state, BUDGET, { skills: [skill], triggered: ["a-skill"] })

  assert.equal(withTrigger.deliveries.length, 1)
  assert.equal(withTrigger.deliveries[0].form, "full")
  assert.equal(withTrigger.deliveries[0].reason, "trigger")
  // The trigger is charged to the account of the skill: the same step without the trigger
  // leaves the account 2000 tokens higher.
  assert.equal(
    withoutTrigger.state.accounts["a-skill"].full - withTrigger.state.accounts["a-skill"].full,
    2000,
  )
  // The account may go below zero: the credit of the coming steps pays it back.
  assert.ok(withTrigger.state.accounts["a-skill"].full < 0)
})

test("a trigger that matches again before the share has paid back brings no further full skill", () => {
  // A trigger on the prompt matches on every step of a turn: before SRQ-RIZ-035 was changed on
  // 2026-12-09 it brought the full skill on every step and flooded the context of OpenCode.
  const skill = makeSkill("a-skill", "normal", { full: 2000, brief: 400, nudge: 30 })
  const { deliveries } = runSession(20, [skill], () => ({ triggered: ["a-skill"] }))
  const fulls = deliveries.filter((d) => d.form === "full")

  // 250 of credit per step: the start leaves −1750, paid back at step 8; that trigger leaves
  // −2000, paid back at step 16.
  assert.deepEqual(
    fulls.map((d) => [d.step, d.reason]),
    [
      [1, "start"],
      [8, "trigger"],
      [16, "trigger"],
    ],
  )
})

test("a skill that leaves the session and comes back gets its full skill again", () => {
  const skill = makeSkill("a-skill", "normal", { full: 100, brief: 50, nudge: 10 })
  let state = stepSkills(EMPTY_SCHEDULE_STATE, BUDGET, { skills: [skill] }).state
  state = stepSkills(state, BUDGET, { skills: [] }).state
  const back = stepSkills(state, BUDGET, { skills: [skill] })

  assert.equal(back.deliveries.length, 1)
  assert.equal(back.deliveries[0].reason, "start")
})

// --- The triggers ---------------------------------------------------------------------------------

test("a trigger answers to the tool, the path, the command and the prompt", () => {
  assert.equal(matchesSkillTrigger({ tools: ["edit"] }, { tool: "edit" }), true)
  assert.equal(matchesSkillTrigger({ tools: ["edit"] }, { tool: "read" }), false)
  assert.equal(matchesSkillTrigger({ pathContains: ["targets/"] }, { filePath: "src/targets/x.ts" }), true)
  assert.equal(matchesSkillTrigger({ commandMatches: "npm run" }, { command: "npm run build" }), true)
  assert.equal(matchesSkillTrigger({ commandMatches: "npm run" }, { command: "ls" }), false)
  assert.equal(matchesSkillTrigger({ promptMatches: "targets.json" }, { prompt: "change the targets.json" }), true)
})

test("a trigger that names no condition never fires", () => {
  assert.equal(matchesSkillTrigger({}, { tool: "edit", prompt: "anything" }), false)
})

test("a trigger whose pattern does not compile never fires", () => {
  assert.equal(matchesSkillTrigger({ commandMatches: "(" }, { command: "anything" }), false)
})

test("the skills whose trigger matches the work are named", () => {
  const withTrigger = (id: string, triggers: SkillRegistryEntry["triggers"]): SessionSkill => ({
    ...makeSkill(id, "normal", { full: 10, brief: 10, nudge: 10 }),
    triggers: triggers ?? [],
  })
  const skills = [
    withTrigger("editor", [{ tools: ["edit"] }]),
    withTrigger("builder", [{ tools: ["shell"] }]),
    withTrigger("quiet", undefined),
  ]

  assert.deepEqual(triggeredSkillIds(skills, { tool: "edit" }), ["editor"])
  assert.deepEqual(triggeredSkillIds(skills, { tool: "bash" }), [])
})

// --- The purity of the module -----------------------------------------------------------------------

test("the module of the skills knows nothing of a host", () => {
  const sourceDir = fileURLToPath(new URL("../../src/skills/", import.meta.url))
  const files = readdirSync(sourceDir).filter((name) => name.endsWith(".ts"))
  assert.ok(files.length > 0)

  for (const file of files) {
    const source = readFileSync(join(sourceDir, file), "utf8")
    const imports = [...source.matchAll(/from\s+"([^"]+)"/g)].map((match) => match[1])
    for (const path of imports) {
      assert.ok(
        !path.includes("/adapters/") && !path.includes("/hosts/") && !path.includes("/ui/"),
        `${file} imports ${path} - the module of the skills must stay free of the host`,
      )
    }
  }
})
