import test from "node:test"
import assert from "node:assert/strict"
import { panelSandbox, type FakeElement } from "./studio-harness.js"

/**
 * The live context mix under load.
 *
 * A session of many steps is followed live: the stream starts behind the record that is
 * known already, every record arrives once, and a prompt with many deliveries stays
 * reachable behind the window of the list.
 */

/** The scopes of a session that works without a handbook. */
const SCOPES = { projectHandbooks: [], usageManuals: [], craftDomains: [] }

/** A record of a step of a session, with one delivery of a prompt. */
function recordOf(seq: number, deliveryId: string, promptId: string): Record<string, unknown> {
  return {
    seq,
    at: 1700000000000 + seq * 1000,
    program: "opencode",
    session: "s1",
    step: seq,
    moment: "prompt",
    scopes: SCOPES,
    activePrompts: [{ id: promptId, scope: "", priority: "normal", windowState: "scope" }],
    transitions: [],
    deliveries: [{ id: deliveryId, scope: "", form: "full", reason: "trigger", tokens: 10, text: "the rule" }],
  }
}

/** The three records of a session that is watched. */
function recordsOfSession(): Record<string, unknown>[] {
  return [recordOf(1, "d1", "precise"), recordOf(2, "d2", "precise"), recordOf(3, "d3", "precise")]
}

/** Put a stream into the sandbox: the browser of the test holds the streams it opened. */
function installStream(panel: { run(script: string): unknown }): void {
  panel.run(`
    globalThis.STREAMS = [];
    globalThis.EventSource = class {
      constructor(url) { this.url = url; this.closed = false; globalThis.STREAMS.push(this) }
      close() { this.closed = true }
    };
  `)
}

/** Send a record through the stream of the sandbox. */
function send(panel: { run(script: string): unknown }, record: Record<string, unknown>): void {
  panel.run(`globalThis.STREAMS[0].onmessage({ data: ${JSON.stringify(JSON.stringify(record))} })`)
}

/** The buttons of the list of the deliveries of the selected prompt. */
function deliveryButtons(panel: { element(id: string): FakeElement }): FakeElement[] {
  const detail = panel.element("mixDetail")
  const list = detail.children.find((child) => child.className === "mix-deliveries")
  return (list?.children ?? []).map((item) => item.children[0]).filter((button): button is FakeElement => Boolean(button))
}

/** The deliveries of the selected prompt that the list shows. */
function shownDeliveries(panel: { element(id: string): FakeElement }): FakeElement[] {
  return deliveryButtons(panel).filter((button) => button.className.split(" ").includes("mix-delivery"))
}

test("the stream of a session starts behind the record that is known already", async () => {
  const panel = panelSandbox(recordsOfSession)
  installStream(panel)
  await panel.run('(async () => { await selectSession("opencode", "s1") })()')

  const url = String(panel.run("globalThis.STREAMS[0].url"))
  assert.match(url, /follow=true/, "the session is followed with a stream")
  assert.match(url, /after=3/, "the stream starts behind the last record that is known")
})

test("a record that the stream sends twice is taken once", async () => {
  const panel = panelSandbox(recordsOfSession)
  installStream(panel)
  await panel.run('(async () => { await selectSession("opencode", "s1") })()')

  send(panel, recordOf(2, "d2", "precise"))
  assert.equal(panel.run("SESSIONS_PANEL.records.length"), 3, "a record that is known already is not taken again")

  send(panel, recordOf(4, "d4", "precise"))
  assert.equal(panel.run("SESSIONS_PANEL.records.length"), 4, "a new record is taken")

  send(panel, recordOf(4, "d4", "precise"))
  assert.equal(panel.run("SESSIONS_PANEL.records.length"), 4, "the same record twice is taken once")
  assert.equal(panel.run("SESSIONS_PANEL.lastSeq"), 4, "the last record of the session is known")
})

test("the stream of a session is closed when the tab is left", async () => {
  const panel = panelSandbox(recordsOfSession)
  installStream(panel)
  await panel.run('(async () => { await selectSession("opencode", "s1") })()')

  panel.run("window.STUDIO_SESSIONS.close()")
  assert.equal(panel.run("globalThis.STREAMS[0].closed"), true, "the stream of a tab nobody reads is closed")
})

test("a prompt with many deliveries shows a window of them", () => {
  const records: Record<string, unknown>[] = []
  for (let index = 1; index <= 60; index += 1) {
    records.push(recordOf(index, `skill:precise:${index}`, "skill:precise"))
  }
  const panel = panelSandbox(() => records)
  panel.run(`mixSetSession("opencode", "s1", ${JSON.stringify(records)})`)
  panel.run("mixBindViews()")
  panel.run("mixSelect('skill:precise')")

  assert.equal(shownDeliveries(panel).length, 50, "the list of the deliveries is a window")
  const more = deliveryButtons(panel).find((button) => button.className.split(" ").includes("mix-deliveries-more"))
  assert.ok(more, "the list asks for the deliveries that are not shown")
  assert.match(more.textContent, /10 remaining/, "the list says how many deliveries are left")

  more.click()
  assert.equal(shownDeliveries(panel).length, 60, "the deliveries that are left are reachable")
})

test("a delivery behind the window is brought into it when the timeline picks it", async () => {
  const records: Record<string, unknown>[] = []
  for (let index = 1; index <= 60; index += 1) {
    records.push(recordOf(index, `skill:precise:${index}`, "skill:precise"))
  }
  const panel = panelSandbox(() => records)
  panel.run(`mixSetSession("opencode", "s1", ${JSON.stringify(records)})`)
  panel.run("mixBindViews()")
  panel.run("mixSelect('skill:precise')")
  assert.equal(shownDeliveries(panel).length, 50, "the delivery is behind the window")

  await panel.run(
    `swimlaneOpenMarker(${JSON.stringify({
      id: "skill:precise:60",
      promptId: "skill:precise",
      seq: 60,
      form: "full",
      reason: "trigger",
      tokens: 10,
    })})`,
  )

  const shown = shownDeliveries(panel)
  assert.equal(shown.length, 60, "the picked delivery is shown")
  assert.equal(shown[59]?.dataset.delivery, "skill:precise:60", "the picked delivery is the one that was picked")
})
