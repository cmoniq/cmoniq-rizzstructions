import test from "node:test"
import assert from "node:assert/strict"
import {
  validateRegistryForSave,
  type ServiceEventAnswer,
  type SkillRegistryEntry,
  type TargetRegistry,
  type TargetSessionSnapshot,
} from "../src/index.js"
import {
  broughtIn,
  FocusedSession,
  rulesOf,
  runSession,
  takenOut,
  type TestPlaybook,
} from "./focused-session.js"

/**
 * A scope lists the skills that wait for their situation, and the situation brings them.
 *
 * A skill with a trigger is needed in one situation of its scope, so the scope only names it: the
 * rules carry a list with the situation of every such skill. A changed file, a command, the
 * reading of a request or the focus brings the skill itself. A skill without a trigger shares the
 * situation of its scope and comes with it.
 */

const texts = (name: string) => ({ brief: `${name} brief.`, nudge: `${name} nudge.` })

const REGISTRY: TargetRegistry = {
  general: { description: "The rules that hold everywhere." },
  skills: {
    "fix-bugs": { ...texts("Fix-bugs"), situation: "you fix a bug", triggers: [{ requestMatches: "\\bbugs?\\b" }] },
    "write-tests": { ...texts("Write-tests"), situation: "you change a test", triggers: [{ pathContains: [".test.ts"] }] },
    "name-things": texts("Name-things"),
    "deploy-shop": { ...texts("Deploy-shop"), situation: "you deploy the shop", triggers: [{ commandMatches: "shopctl deploy" }] },
    "send-invoice": { ...texts("Send-invoice"), situation: "you send an invoice", triggers: [{ commandMatches: "billctl send" }] },
  },
  targets: {
    shop: { scopes: { develop: { ...rulesOf("targets/shop"), skills: ["deploy-shop"] } } },
    // A usage manual may hold skills and no rules.
    billing: { scopes: { use: { skills: ["send-invoice"], match: { commands: ["billctl"] } } } },
  },
  domains: {
    testing: { ...rulesOf("domains/testing"), skills: ["fix-bugs", "write-tests"] },
    naming: { ...rulesOf("domains/naming"), skills: ["name-things"] },
  },
}

const PLAYBOOK: TestPlaybook = {
  registry: REGISTRY,
  ruleFolders: ["targets/shop", "domains/testing", "domains/naming"],
  skillFolders: {
    "fix-bugs": "domains/testing",
    "write-tests": "domains/testing",
    "name-things": "domains/naming",
    "deploy-shop": "targets/shop",
    "send-invoice": "targets/billing",
  },
}

const inSession = (run: (session: FocusedSession) => Promise<void>) => runSession(PLAYBOOK, undefined, run)

/** The text an answer delivers for a rizz, or nothing when it delivers none. */
const textOf = (answer: ServiceEventAnswer, id: string) => answer.deliveries.find((delivery) => delivery.id === id)?.text

const editTest = (session: FocusedSession) => session.at("post-tool", { tool: "edit", path: "src/cart.test.ts" })

test("a focus on a domain delivers its rules with the list of its skills, and no text of a skill", () =>
  inSession(async (session) => {
    await session.focusOn("domain:testing")
    const answer = await session.unmatchedCall()
    assert.deepEqual(broughtIn(answer), ["rule:domain:testing"])
    const rules = textOf(answer, "rule:domain:testing") ?? ""
    assert.match(rules, /The rules of domains\/testing\./)
    assert.match(rules, /`fix-bugs`: when you fix a bug/)
    assert.match(rules, /`write-tests`: when you change a test/)
    assert.doesNotMatch(rules, /The body of/)
  }))

test("a skill without a trigger comes with its scope, and the scope lists none", () =>
  inSession(async (session) => {
    await session.focusOn("domain:naming")
    const answer = await session.unmatchedCall()
    assert.deepEqual(broughtIn(answer), ["rule:domain:naming", "skill:name-things"])
    assert.doesNotMatch(textOf(answer, "rule:domain:naming") ?? "", /name-things/)
  }))

test("a changed file brings the skill that it calls for, once, and the other skills stay out", () =>
  inSession(async (session) => {
    await session.focusOn("domain:testing")
    await session.unmatchedCall()
    assert.deepEqual(broughtIn(await editTest(session)), ["skill:write-tests"])
    assert.deepEqual(broughtIn(await editTest(session)), [])
  }))

test("a skill is not brought by a situation of another scope", () =>
  inSession(async (session) => {
    await session.focusOn("domain:naming")
    await session.unmatchedCall()
    assert.deepEqual(broughtIn(await editTest(session)), [])
  }))

for (const [name, place] of [
  ["a project handbook", { handbooks: ["shop"], command: "shopctl deploy", skill: "deploy-shop", rule: "rule:target:shop" }],
  ["a usage manual without rules", { handbooks: [], command: "billctl send 7", skill: "send-invoice", rule: "rule:use:billing" }],
] as const) {
  test(`${name} lists its skill, and the command brings it`, () => {
    const selected: TargetSessionSnapshot = {
      handbooks: [...place.handbooks], derived: true, unmatched: false, skills: [], lastPrompt: "", useTargets: [], activeDomains: [],
    }
    return runSession(PLAYBOOK, selected, async (session) => {
      await session.focusOn()
      if (place.rule === "rule:use:billing") await session.useBilling()
      const answer = await session.unmatchedCall()
      assert.deepEqual(broughtIn(answer), [place.rule])
      assert.match(textOf(answer, place.rule) ?? "", new RegExp(`\`${place.skill}\`: when you`))
      assert.deepEqual(broughtIn(await session.at("post-tool", { tool: "bash", command: place.command })), [`skill:${place.skill}`])
    })
  })
}

test("the reading of a request brings the skill, and the words of the prompt alone do not", () =>
  inSession(async (session) => {
    await session.focusOn("domain:testing")
    assert.deepEqual(broughtIn(await session.at("prompt", { prompt: "There is a bug, please look." })), ["rule:domain:testing"])
    await session.readRequests({ meaning: "Repair the total of the cart.", expectedResult: "A test shows the bug and passes." })
    assert.deepEqual(broughtIn(await session.unmatchedCall()), ["skill:fix-bugs"])
  }))

test("a reading from before the focus brings the skill together with its domain", () =>
  inSession(async (session) => {
    await session.readRequests({ meaning: "Fix the bug in the cart." })
    assert.deepEqual(broughtIn(await session.unmatchedCall()), [])
    await session.focusOn("domain:testing")
    assert.deepEqual(broughtIn(await session.unmatchedCall()), ["rule:domain:testing", "skill:fix-bugs"])
  }))

test("a request that stays open repeats its skill no more often than a focus that names it", async () => {
  /** The calls of a long stretch of work that bring the skill in full. */
  const callsInFull = async (prepare: (session: FocusedSession) => Promise<void>) => {
    const calls: number[] = []
    await inSession(async (session) => {
      await prepare(session)
      for (let call = 0; call < 60; call++) {
        if (broughtIn(await session.unmatchedCall()).includes("skill:fix-bugs")) calls.push(call)
      }
    })
    return calls
  }
  const named = await callsInFull((session) => session.focusOn("domain:testing", "skill:fix-bugs"))
  const read = await callsInFull(async (session) => {
    await session.focusOn("domain:testing")
    await session.readRequests({ meaning: "Fix the bug in the cart." })
  })
  assert.equal(named[0], 0)
  assert.deepEqual(read, named)
})

test("a skill that the focus names comes without its situation and leaves when the focus drops it", () =>
  inSession(async (session) => {
    await session.focusOn("domain:testing", "skill:fix-bugs")
    assert.deepEqual(broughtIn(await session.unmatchedCall()), ["rule:domain:testing", "skill:fix-bugs"])
    await session.focusOn("domain:testing")
    assert.deepEqual(takenOut(await session.unmatchedCall()), ["skill:fix-bugs"])
  }))

test("a skill stays with its domain once its situation came, and waits again when the domain comes back", () =>
  inSession(async (session) => {
    await session.focusOn("domain:testing", "skill:write-tests")
    await editTest(session)
    await session.focusOn("domain:testing")
    assert.deepEqual(takenOut(await session.unmatchedCall()), [], "its situation came while the focus named it")
    await session.focusOn("domain:naming")
    assert.deepEqual(takenOut(await session.unmatchedCall()), ["rule:domain:testing", "skill:write-tests"])
    await session.focusOn("domain:testing")
    assert.deepEqual(broughtIn(await session.unmatchedCall()), ["rule:domain:testing"])
    assert.deepEqual(broughtIn(await editTest(session)), ["skill:write-tests"])
  }))

test("a restart of the service keeps a skill whose situation came", () =>
  inSession(async (session) => {
    await session.focusOn("domain:testing")
    await editTest(session)
    await session.restart()
    await session.focusOn("domain:testing")
    const answer = await session.unmatchedCall()
    assert.deepEqual([broughtIn(answer).includes("skill:write-tests"), takenOut(answer)], [false, []])
  }))

test("after a compaction the rules come back with the situation of every skill", () =>
  inSession(async (session) => {
    await session.focusOn("domain:testing")
    await session.unmatchedCall()
    const rules = textOf(await session.at("compaction", {}), "rule:domain:testing") ?? ""
    assert.match(rules, /`fix-bugs`: when you fix a bug/)
  }))

/** The playbook of the tests with another entry for the skill that waits for a bug fix. */
const playbookWith = (entry: object): TargetRegistry => ({
  ...REGISTRY,
  skills: { ...REGISTRY.skills, "fix-bugs": { ...texts("Fix-bugs"), ...entry } as SkillRegistryEntry },
})

for (const [name, entry, cause] of [
  ["no trigger", { situation: "you fix a bug" }, /The entry of the skill "fix-bugs" names a situation and no trigger/],
  ["an empty list of triggers", { situation: "you fix a bug", triggers: [] }, /The entry of the skill "fix-bugs" names a situation and no trigger/],
  ["a trigger without a condition", { situation: "you fix a bug", triggers: [{}] }, /The entry of the skill "fix-bugs" names a situation and no trigger/],
  ["a trigger with a misspelled condition", { situation: "you fix a bug", triggers: [{ requestMatch: "bug" }] }, /"requestMatch"/],
] as const) {
  test(`a situation with ${name} is refused, and a running session does not lose the skill in silence`, () => {
    const answer = validateRegistryForSave(playbookWith(entry), { rizzplaySkills: [] })
    assert.match(answer.ok ? "" : answer.error, cause)
    return runSession({ ...PLAYBOOK, registry: playbookWith(entry) }, undefined, async (session) => {
      await session.focusOn("domain:testing")
      const first = await session.unmatchedCall()
      const came = broughtIn(first).includes("skill:fix-bugs")
      const reported = first.missing.some((missing) => JSON.stringify(missing).includes("fix-bugs"))
      assert.ok(came || reported, "the skill comes with its scope, or the session says why it does not")
      assert.doesNotMatch(textOf(first, "rule:domain:testing") ?? "", /`fix-bugs`/)
    })
  })
}

test("a situation is a text, and a skill with a situation and a trigger is accepted", () => {
  const refusalOf = (entry: object) => {
    const answer = validateRegistryForSave(playbookWith(entry), { rizzplaySkills: [] })
    return answer.ok ? "" : answer.error
  }
  const triggers = [{ requestMatches: "bug" }]
  for (const situation of ["", "  ", 7]) assert.match(refusalOf({ situation, triggers }), /The situation of the skill "fix-bugs" must be a text/)
  assert.equal(refusalOf({ situation: "you fix a bug", triggers }), "")
})
