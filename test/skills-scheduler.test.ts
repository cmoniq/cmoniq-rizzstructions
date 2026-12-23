import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { staggerOffset } from "../src/core/cadence.js"
import {
  DEFAULT_ATTENTION_BUDGET,
  EMPTY_SCHEDULE_STATE,
  ZERO_MIN_STEPS,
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

/** Default append-only attention budget (`5000 tok / 10 steps` with `minSteps: { full: 40, brief: 20, nudge: 10 }`). */
const BUDGET: AttentionBudget = DEFAULT_ATTENTION_BUDGET

/** Pure token-rate budget (`minSteps: 0`) for testing raw priority-weight sharing and debt repayment. */
const RAW_BUDGET: AttentionBudget = { ...DEFAULT_ATTENTION_BUDGET, minSteps: ZERO_MIN_STEPS }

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
  budget: AttentionBudget = BUDGET,
): { deliveries: LoggedDelivery[]; state: ReturnType<typeof stepSkills>["state"] } {
  let state = EMPTY_SCHEDULE_STATE
  const deliveries: LoggedDelivery[] = []
  for (let step = 1; step <= steps; step++) {
    const result = stepSkills(state, budget, { skills, ...extra(step) })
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

// --- Append-only transcript pacing & weighted token sharing ---------------------------------------

test("one skill alone follows append-only minSteps, phase staggering, and cascade-charging without spamming every step", () => {
  // With DEFAULT_MIN_STEPS ({ full: 40, brief: 20, nudge: 10 }) + deterministic stagger offset
  // + downward cascade charging, both a 2000-token skill and a short 250-token skill follow the
  // steady rhythm: step 1 full -> (11+p) nudge -> (21+p) brief -> (31+p) nudge -> (41+p) full.
  for (const skill of [
    makeSkill("low", "low", { full: 2000, brief: 400, nudge: 30 }),
    makeSkill("short", "normal", { full: 250, brief: 60, nudge: 25 }),
  ]) {
    const offset = staggerOffset(`skill:${skill.id}`, BUDGET.minSteps!.nudge)
    const { deliveries } = runSession(45 + offset, [skill])
    assert.equal(deliveries[0].reason, "start")
    assert.deepEqual(stepsOf(deliveries, "full"), [1, 41 + offset])
    assert.deepEqual(stepsOf(deliveries, "brief"), [21 + offset])
    assert.deepEqual(stepsOf(deliveries, "nudge"), [11 + offset, 31 + offset])
  }
})

test("a high and a low skill share the budget by their weight (80/20 split under minSteps: 0)", () => {
  // The weight of a high skill is 4 and the weight of a low one is 1: the high one gets 80 %
  // of the credit of the step (400 tokens), the low one 20 % (100 tokens).
  const high = makeSkill("high", "high", { full: 2000, brief: 400, nudge: 30 })
  const low = makeSkill("low", "low", { full: 2000, brief: 400, nudge: 30 })

  // Step 1 delivers full on start and cascade-resets brief/nudge to 0; step 2 shows the exact 80/20 credit split.
  const first = stepSkills(EMPTY_SCHEDULE_STATE, RAW_BUDGET, { skills: [high, low] })
  const second = stepSkills(first.state, RAW_BUDGET, { skills: [high, low] })
  assert.equal(second.state.accounts.high.brief, 120)
  assert.equal(second.state.accounts.low.brief, 30)
  assert.equal(
    second.state.accounts.high.brief / (second.state.accounts.high.brief + second.state.accounts.low.brief),
    0.8,
  )

  const { deliveries } = runSession(40, [high, low], () => ({}), RAW_BUDGET)
  // The high skill earns 200 tokens/step for full (steps 1, 20, 30, 40); the low skill earns 50 (only step 1 in 40 steps).
  assert.deepEqual(stepsOf(deliveries, "full", "high"), [1, 20, 30, 40])
  assert.deepEqual(stepsOf(deliveries, "full", "low"), [1])
  assert.deepEqual(stepsOf(deliveries, "brief", "high"), [5, 9, 13, 17, 24, 28, 34, 38])
  assert.deepEqual(stepsOf(deliveries, "brief", "low"), [15, 29])
})

test("ten normal skills share the budget evenly and stagger their nudges across steps", () => {
  const skills = Array.from({ length: 10 }, (_, index) =>
    makeSkill(`n${index}`, "normal", { full: 2000, brief: 400, nudge: 30 }),
  )
  const { deliveries } = runSession(45, skills)

  assert.deepEqual(stepsOf(deliveries, "full"), skills.map(() => 1).flat())
  const offset0 = staggerOffset("skill:n0", BUDGET.minSteps!.nudge)
  assert.deepEqual(stepsOf(deliveries, "nudge", "n0"), [11 + offset0, 21 + offset0])
  assert.deepEqual(stepsOf(deliveries, "brief", "n0"), [31 + offset0])
  // Distinct skills spread their first nudge across multiple steps rather than colliding in lockstep.
  const firstNudgeSteps = new Set(skills.map((s) => stepsOf(deliveries, "nudge", s.id)[0]))
  assert.ok(firstNudgeSteps.size >= 4, `expected staggered first nudges across >= 4 steps, got ${[...firstNudgeSteps]}`)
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
  // Under RAW_BUDGET (minSteps: 0), start charges -1750 and seven steps of 250 pay it back.
  let state = runSession(8, [skill], () => ({}), RAW_BUDGET).state
  const withoutTrigger = stepSkills(state, RAW_BUDGET, { skills: [skill] })
  const withTrigger = stepSkills(state, RAW_BUDGET, { skills: [skill], triggered: ["a-skill"] })

  assert.equal(withTrigger.deliveries.length, 1)
  assert.equal(withTrigger.deliveries[0].form, "full")
  assert.equal(withTrigger.deliveries[0].reason, "trigger")
  assert.equal(
    withoutTrigger.state.accounts["a-skill"].full - withTrigger.state.accounts["a-skill"].full,
    2000,
  )
  assert.ok(withTrigger.state.accounts["a-skill"].full < 0)
})

test("a trigger that matches again before debt repayment or minSteps.full brings no further full skill", () => {
  const skill = makeSkill("a-skill", "normal", { full: 2000, brief: 400, nudge: 30 })
  const raw = runSession(20, [skill], () => ({ triggered: ["a-skill"] }), RAW_BUDGET)
  assert.deepEqual(
    raw.deliveries.filter((d) => d.form === "full").map((d) => [d.step, d.reason]),
    [
      [1, "start"],
      [8, "trigger"],
      [16, "trigger"],
    ],
  )

  // Under DEFAULT_ATTENTION_BUDGET, a continuously matching prompt trigger on a short skill still obeys minSteps.full.
  const shortSkill = makeSkill("short", "normal", { full: 250, brief: 60, nudge: 25 })
  const shortOffset = staggerOffset("skill:short", BUDGET.minSteps!.nudge)
  const paced = runSession(45 + shortOffset, [shortSkill], () => ({ triggered: ["short"] }), BUDGET)
  assert.deepEqual(
    paced.deliveries.filter((d) => d.form === "full").map((d) => [d.step, d.reason]),
    [
      [1, "start"],
      [41 + shortOffset, "trigger"],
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
