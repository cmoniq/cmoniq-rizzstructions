import test from "node:test"
import assert from "node:assert/strict"
import type { TargetRegistry } from "../src/index.js"
import { FocusedSession, rulesOf, runSession, type TestPlaybook } from "./focused-session.js"

/**
 * A skill arrives in full, whatever its size.
 *
 * The limits of a message keep the reminders short, and most skills are longer than the room of a
 * tool call. A skill that arrives is no reminder: the session holds nothing of it yet, so the
 * agent gets the whole text once.
 */

/** A message that is longer is not shown to the agent: Claude Code replaces it by a preview. */
const LONGEST_MESSAGE = 10_000

/** A body of a given size whose last line shows that nothing was cut. */
function bodyOf(id: string, size: number): string {
  const end = `The last line of ${id}.`
  return `${"One step of the craft.\n".repeat(Math.ceil(size / 23)).slice(0, size - end.length - 1)}\n${end}`
}

const SIZES = { layout: 5_000, colours: 5_000, motion: 5_000, type: 7_900, catalogue: 12_000 } as const

const skill = (id: string) => ({
  brief: `The brief of ${id}.`,
  nudge: `The nudge of ${id}.`,
  situation: `you work on ${id}`,
  triggers: [{ pathContains: [`${id}.css`] }],
})

const REGISTRY: TargetRegistry = {
  general: { description: "The rules that hold everywhere." },
  skills: Object.fromEntries(Object.keys(SIZES).map((id) => [id, skill(id)])),
  targets: {},
  domains: { web: { ...rulesOf("domains/web"), skills: Object.keys(SIZES) } },
}

const PLAYBOOK: TestPlaybook = {
  registry: REGISTRY,
  ruleFolders: ["domains/web"],
  skillFolders: Object.fromEntries(Object.keys(SIZES).map((id) => [id, "domains/web"])),
  bodies: Object.fromEntries(Object.entries(SIZES).map(([id, size]) => [id, bodyOf(id, size)])),
}

const inSession = (run: (session: FocusedSession) => Promise<void>) => runSession(PLAYBOOK, undefined, run)

const edit = (session: FocusedSession, file: string) =>
  session.hookMessage("PostToolUse", { tool_name: "Edit", tool_input: { file_path: `/work/${file}` }, tool_response: "ok" })

/** The skills whose whole text a message holds. */
const wholeSkills = (message: string) => Object.keys(SIZES).filter((id) => message.includes(`The last line of ${id}.`))

/** Go on working until a message brings no whole skill any more, and return what every message brought. */
async function arrivals(session: FocusedSession): Promise<string[][]> {
  const brought: string[][] = []
  for (let call = 0; call < 12; call++) {
    const message = await edit(session, "notes.txt")
    assert.ok(message.length <= LONGEST_MESSAGE, `a message of ${message.length} characters is not shown`)
    if (wholeSkills(message).length === 0) return brought
    brought.push(wholeSkills(message))
  }
  return assert.fail("the skills never stop arriving")
}

for (const id of ["layout", "type"] as const) {
  test(`a skill of ${SIZES[id]} characters arrives in full at the tool call that shows its situation`, () =>
    inSession(async (session) => {
      await session.focusOn("domain:web")
      await edit(session, "notes.txt")
      const message = await edit(session, `${id}.css`)
      assert.deepEqual(wholeSkills(message), [id])
      assert.ok(message.length <= LONGEST_MESSAGE)
      assert.deepEqual(wholeSkills(await edit(session, `${id}.css`)), [])
    }))
}

test("the skills that a focus names arrive one after the other, each of them once and in full", () =>
  inSession(async (session) => {
    await session.focusOn("skill:layout", "skill:colours", "skill:motion", "skill:type")
    const brought = await arrivals(session)
    assert.ok(brought.length > 1, "one message cannot hold them all")
    assert.deepEqual(brought.flat().sort(), ["colours", "layout", "motion", "type"])
  }))

test("a skill that waits for its message does not arrive any more once the focus drops it", () =>
  inSession(async (session) => {
    await session.focusOn("skill:layout", "skill:colours", "skill:motion")
    const first = wholeSkills(await edit(session, "notes.txt"))
    assert.equal(first.length, 1)
    await session.focusOn(...first.map((id) => `skill:${id}`))
    assert.deepEqual(await arrivals(session), [])
  }))

test("a skill that still waits for its message at a compaction arrives after it, like the ones the context lost", () =>
  inSession(async (session) => {
    await session.focusOn("skill:layout", "skill:colours", "skill:motion")
    assert.equal(wholeSkills(await edit(session, "notes.txt")).length, 1)
    // What is said before a compaction goes into the summary: no skill may arrive there.
    assert.deepEqual(wholeSkills(await session.hookMessage("PreCompact", { trigger: "auto" })), [])
    const after = wholeSkills(await session.hookMessage("SessionStart", { source: "compact" }))
    const later = (await arrivals(session)).flat()
    assert.deepEqual([...after, ...later].sort(), ["colours", "layout", "motion"])
  }))

test("after a compaction every skill of the session arrives again, once and in full", () =>
  inSession(async (session) => {
    await session.focusOn("skill:layout", "skill:colours", "skill:type")
    assert.deepEqual((await arrivals(session)).flat().sort(), ["colours", "layout", "type"])

    await session.hookMessage("PreCompact", { trigger: "auto" })
    const after = wholeSkills(await session.hookMessage("SessionStart", { source: "compact" }))
    const later = (await arrivals(session)).flat()
    assert.deepEqual([...after, ...later].sort(), ["colours", "layout", "type"])
  }))

test("a skill that no message can hold arrives as its brief and names the file of its full text", () =>
  inSession(async (session) => {
    await session.focusOn("domain:web")
    await edit(session, "notes.txt")
    const message = await edit(session, "catalogue.css")
    assert.deepEqual(wholeSkills(message), [])
    assert.match(message, /The brief of catalogue\./)
    assert.match(message, /playbook\/domains\/web\/skills\/catalogue\/SKILL\.md/)
  }))
