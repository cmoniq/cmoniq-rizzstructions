import test from "node:test"
import assert from "node:assert/strict"
import { panelSandbox, type FakeElement } from "./studio-harness.js"

/**
 * The list of the prompts and the detail panel they share with the live view and the timeline.
 *
 * The panel is browser code, so the test runs it in a sandbox with a document that remembers
 * what was written into it and a fetch that answers like the studio. The test reads the lines
 * of the list, the panel that shows the deliveries and the urls the panel asks for.
 */

/** The scopes of a session that works in a project with a handbook. */
const SCOPES = { projectHandbooks: ["handbook"], usageManuals: [], craftDomains: [] }

/** The records of a session: a rule that comes, is injected twice and leaves. */
function recordsOfSession(): Record<string, unknown>[] {
  return [
    {
      seq: 1,
      at: 1700000000000,
      program: "opencode",
      session: "s1",
      step: 1,
      moment: "prompt",
      work: { tool: "bash", command: "ls" },
      scopes: SCOPES,
      activePrompts: [{ id: "precise", scope: "handbook", priority: "high", cadence: "", windowState: "scope" }],
      transitions: [
        { id: "precise", kind: "refreshed", reason: "trigger", followUpAction: "read the file again" },
      ],
      deliveries: [
        { id: "precise", scope: "handbook", form: "full", reason: "trigger", tokens: 42, text: "the full rule" },
      ],
    },
    {
      seq: 2,
      at: 1700000060000,
      program: "opencode",
      session: "s1",
      step: 2,
      moment: "post-tool",
      scopes: SCOPES,
      activePrompts: [{ id: "precise", scope: "handbook", priority: "high", cadence: "", windowState: "scope" }],
      transitions: [{ id: "precise", kind: "deactivated", reason: "until", followUpAction: "read the file again" }],
      deliveries: [
        { id: "precise", scope: "handbook", form: "notice", reason: "withdrawal", tokens: 0, text: "the rule leaves" },
      ],
    },
    {
      seq: 3,
      at: 1700000120000,
      program: "opencode",
      session: "s1",
      step: 3,
      moment: "prompt",
      scopes: SCOPES,
      activePrompts: [{ id: "other", scope: "", priority: "normal", cadence: "", windowState: "scope" }],
      transitions: [],
      deliveries: [{ id: "other", scope: "", form: "nudge", reason: "every-n", tokens: 8, text: "a nudge" }],
    },
  ]
}

/** Put the session into the mix of the sandbox. */
function setSession(run: (script: string) => unknown): void {
  run(`mixSetSession("opencode", "s1", ${JSON.stringify(recordsOfSession())})`)
}

/** A record that arrives while the session is watched: it carries a prompt of its own. */
function freshRecord(): Record<string, unknown> {
  return {
    seq: 4,
    at: 1700000180000,
    program: "opencode",
    session: "s1",
    step: 4,
    moment: "prompt",
    scopes: SCOPES,
    activePrompts: [{ id: "fresh", scope: "", priority: "normal", cadence: "", windowState: "scope" }],
    transitions: [],
    deliveries: [{ id: "fresh", scope: "", form: "nudge", reason: "every-n", tokens: 8, text: "a nudge" }],
  }
}

test("the tab of the mix carries the live view, the list and one detail panel", () => {
  const panel = panelSandbox(recordsOfSession)
  const markup = String(panel.run("renderSessionsTab()"))
  assert.match(markup, /id="mixCanvas"/, "the live view stands in the tab")
  assert.match(markup, /id="mixList"/, "the list of the prompts stands beside it")
  assert.match(markup, /id="mixDetail"/, "the detail panel stands below")
  assert.match(markup, /id="swimlaneCanvas"/, "the timeline stands in the tab")
  assert.doesNotMatch(markup, /id="sessionCanvas"/, "the old circle packing is gone")
  assert.doesNotMatch(markup, /id="swimlaneDetail"/, "the timeline shares the one detail panel")
  assert.equal((markup.match(/class="mix-detail"/g) ?? []).length, 1, "there is one detail panel")
})

test("the list names every prompt with its scope, weight, share and steps", () => {
  const panel = panelSandbox(recordsOfSession)
  setSession(panel.run)
  panel.run("mixBindViews()")

  const lines = panel.element("mixList").children
    .map((item) => item.children[0])
    .filter((button): button is FakeElement => Boolean(button))
  assert.equal(lines.length, 2, "every prompt of the session has a line")
  const first = lines[0]
  assert.ok(first)
  assert.match(first.textContent, /^precise/)
  assert.match(first.textContent, /handbook/, "the line names the scope of the prompt")
  assert.match(first.textContent, /42 tokens/, "the line names the weight of the prompt")
  assert.match(first.textContent, /\d+(\.\d+)?%/, "the line names the share of the weight")
  assert.match(first.textContent, /\d+ steps since the last delivery/)
  assert.equal(first.tagName, "button", "the lines are buttons, so the list is reached with the keyboard")
})

test("the list is ordered by the weight of the prompts", () => {
  const panel = panelSandbox(recordsOfSession)
  setSession(panel.run)
  panel.run("mixBindViews()")

  const lines = panel.element("mixList").children.map((item) => item.children[0])
  assert.match(String(lines[0]?.textContent), /^precise/, "the heavy prompt stands first")
  assert.match(String(lines[1]?.textContent), /^other/)
})

test("selecting a prompt shows every delivery of it in the one detail panel", () => {
  const panel = panelSandbox(recordsOfSession)
  setSession(panel.run)
  panel.run("mixBindViews()")
  panel.run("mixSelect('precise')")

  const detail = panel.element("mixDetail")
  const deliveries = detail.children.find((child) => child.className === "mix-deliveries")
  assert.ok(deliveries, "the panel lists the deliveries of the prompt")
  const buttons = deliveries.children.map((item) => item.children[0])
  assert.equal(buttons.length, 2, "every delivery of the prompt is listed")
  assert.match(String(buttons[0]?.textContent), /step 1/)
  assert.match(String(buttons[0]?.textContent), /full/)
  assert.match(String(buttons[0]?.textContent), /trigger/)
  assert.match(String(buttons[0]?.textContent), /42 tokens/)
  assert.match(String(buttons[1]?.textContent), /step 2/)
  assert.match(String(buttons[1]?.textContent), /withdrawal/)
})

test("picking a delivery fetches its text, its follow up action and its work", async () => {
  const panel = panelSandbox(recordsOfSession)
  setSession(panel.run)
  panel.run("mixBindViews()")
  panel.run("mixSelect('precise')")

  await panel.run(`mixPickDelivery(${JSON.stringify({
    id: "precise",
    promptId: "precise",
    form: "full",
    reason: "trigger",
    tokens: 42,
    step: 1,
    moment: "prompt",
    seq: 1,
  })})`)

  const asked = panel.urls[panel.urls.length - 1] ?? ""
  assert.ok(asked.includes("includeText=true"), "the text of the delivery is fetched when it is picked")
  assert.ok(asked.includes("after=0"), "only the record of the delivery is fetched again")

  const body = panel
    .element("mixDetail")
    .children.find((child) => child.className === "mix-delivery-body")
  assert.ok(body)
  assert.match(body.textContent, /the full rule/, "the panel shows the text of the delivery")
  assert.match(body.textContent, /follow up: read the file again/, "the panel shows the follow up action")
  assert.match(body.textContent, /tool: bash/, "the panel shows the work of the step")
  assert.match(body.textContent, /command: ls/)
})

test("the steps of the session travel without their text", async () => {
  const panel = panelSandbox(recordsOfSession)
  await panel.run("(async () => { await selectSession('opencode', 's1'); })()")
  const asked = panel.urls[0] ?? ""
  assert.ok(asked.includes("/api/steps"), "the steps are read")
  assert.ok(!asked.includes("includeText=true"), "the text of the instructions is not asked for")
})

test("the timeline and the live view select in the same detail panel", () => {
  const panel = panelSandbox(recordsOfSession)
  setSession(panel.run)
  panel.run("mixBindViews()")
  panel.run("swimlaneOpenMarker({ id: 'precise', promptId: 'precise', seq: 1, form: 'full', reason: 'trigger', tokens: 42 })")

  const detail = panel.element("mixDetail")
  const heading = detail.children.find((child) => child.className === "mix-detail-heading")
  assert.ok(heading)
  assert.match(heading.textContent, /^precise/, "the marker of the timeline selects in the shared panel")
})

test("the tab follows the session again when it is opened anew", async () => {
  const panel = panelSandbox(recordsOfSession)
  panel.run("bindSessionsEvents()")
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(panel.streams.length, 1, "the tab follows the session it shows")
  assert.match(panel.streams[0] ?? "", /follow=true&after=3/, "the stream starts behind the last record")

  // The page draws the tab again whenever it renders, and the stream of a tab belongs to
  // its tab: a tab that is opened anew has to follow its session again.
  panel.run("bindSessionsEvents()")
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(panel.streams.length, 2, "the tab follows the session again when it is opened anew")
  assert.match(panel.streams[1] ?? "", /follow=true&after=3/, "the new stream starts behind the last record")
})

test("the way back from the replay is one click", async () => {
  const panel = panelSandbox(recordsOfSession)
  panel.run("bindSessionsEvents()")
  await new Promise((resolve) => setImmediate(resolve))
  const list = panel.element("mixList")
  assert.equal(list.children.length, 2, "the whole session stands in the list")

  // The developer pulls the replay of the timeline: the live view shows the session as it stood.
  panel.run("mixSetPlayhead(1)")
  assert.equal(list.children.length, 1, "the replay shows the session as it stood")

  // A record that arrives does not change the replay.
  panel.run("mixAppendRecords(" + JSON.stringify([freshRecord()]) + ")")
  assert.equal(list.children.length, 1, "the replay stands still while the session grows")

  // One click leaves the replay, and the session grows again.
  panel.element("swimlaneLive").click()
  assert.equal(list.children.length, 3, "the live view follows the session again")
})
