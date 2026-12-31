import test from "node:test"
import assert from "node:assert/strict"
import vm from "node:vm"
import { MIX_LIVE_VIEW } from "../src/ui/mix-live-view.js"

/**
 * The live view of the mix: one circle per prompt of the session.
 *
 * The view is browser code, so the test runs it in a sandbox: a canvas that remembers what was
 * drawn on it. The test reads the circles of the mix — how many, how big, where — and the
 * names of the scopes that stand above their columns.
 */

/** A circle of the mix, as the browser holds it. */
interface Circle {
  prompt: { id: string; kind: string; weight: number }
  radius: number
  x: number
  y: number
}

/** The view of the mix, as the browser sees it. */
interface Mix {
  place(): Circle[]
  circleAt(x: number, y: number): Circle | null
  draw(): void
  init(canvas: unknown): void
}

/** A canvas that remembers what was drawn on it. */
interface FakeCanvas {
  width: number
  height: number
  clientWidth: number
  clientHeight: number
  labels: string[]
  circles: { x: number; y: number; radius: number; fill: string }[]
  strokes: number
  listeners: Map<string, (event: { clientX: number; clientY: number }) => void>
  getContext(): unknown
  addEventListener(name: string, handler: (event: { clientX: number; clientY: number }) => void): void
  getBoundingClientRect(): { left: number; top: number }
  fire(name: string, event: { clientX: number; clientY: number }): void
}

/** A canvas that remembers the drawing of the view. */
function fakeCanvas(): FakeCanvas {
  const canvas: FakeCanvas = {
    width: 960,
    height: 420,
    clientWidth: 960,
    clientHeight: 420,
    labels: [],
    circles: [],
    strokes: 0,
    listeners: new Map(),
    getContext: () => context,
    addEventListener: (name, handler) => {
      canvas.listeners.set(name, handler)
    },
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    fire: (name, event) => {
      canvas.listeners.get(name)?.(event)
    },
  }
  const context = {
    canvas,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "",
    textBaseline: "",
    clearRect: () => {},
    beginPath: () => {},
    arc: (x: number, y: number, radius: number) => {
      canvas.circles.push({ x, y, radius, fill: context.fillStyle })
    },
    fill: () => {},
    stroke: () => {
      canvas.strokes += 1
    },
    fillText: (text: string) => {
      canvas.labels.push(text)
    },
  }
  return canvas
}

/** The sandbox the live view of the mix runs in. */
function mixSandbox(): { mix: Mix; canvas: FakeCanvas; run(script: string): void } {
  const sandbox: Record<string, unknown> = { window: {}, console }
  const context = vm.createContext(sandbox)
  vm.runInContext(MIX_LIVE_VIEW, context)
  const canvas = fakeCanvas()
  const mix = (sandbox.window as { STUDIO_MIX: Mix }).STUDIO_MIX
  mix.init(canvas)
  return { mix, canvas, run: (script: string) => vm.runInContext(script, context) }
}

/** The scopes of a session that works in a project with a manual and a domain. */
const SCOPES = {
  projectHandbooks: ["handbook"],
  usageManuals: ["manual"],
  craftDomains: ["domain"],
}

/** A record of a session: the deliveries it carried. */
function recordOf(step: number, deliveries: Record<string, unknown>[]): Record<string, unknown> {
  return {
    seq: step,
    at: 1700000000000 + step * 60000,
    program: "opencode",
    session: "s1",
    step,
    moment: "prompt",
    scopes: SCOPES,
    activePrompts: [],
    transitions: [],
    deliveries,
  }
}

/** Put a session into the mix of the sandbox. */
function setSession(run: (script: string) => void, records: Record<string, unknown>[]): void {
  run(`mixSetSession("opencode", "s1", ${JSON.stringify(records)})`)
}

test("the mix draws one circle per prompt, for all its forms (WF-RIZ-04)", () => {
  const { mix, run } = mixSandbox()
  setSession(run, [
    recordOf(1, [
      { id: "skill:playwright-cli:full", scope: "handbook", form: "full", reason: "trigger", tokens: 100 },
    ]),
    recordOf(2, [
      { id: "skill:playwright-cli:brief", scope: "handbook", form: "brief", reason: "trigger", tokens: 40 },
    ]),
    recordOf(3, [{ id: "reminder:precise", scope: "", form: "nudge", reason: "trigger", tokens: 5 }]),
  ])

  const circles = mix.place()
  assert.equal(circles.length, 2, "the forms of one prompt are one circle")
  const skill = circles.find((circle) => circle.prompt.id === "skill:playwright-cli")
  assert.ok(skill, "the skill keeps the id of its prompt")
  assert.equal(skill.prompt.weight, 140, "the weight is the tokens of all its deliveries")
})

test("the area of a circle weighs the weight of its prompt", () => {
  const { mix, run } = mixSandbox()
  setSession(run, [
    recordOf(1, [{ id: "light", scope: "", form: "full", reason: "trigger", tokens: 100 }]),
    recordOf(2, [{ id: "heavy", scope: "", form: "full", reason: "trigger", tokens: 400 }]),
  ])

  const circles = mix.place()
  const light = circles.find((circle) => circle.prompt.id === "light")
  const heavy = circles.find((circle) => circle.prompt.id === "heavy")
  assert.ok(light && heavy)
  const area = (circle: Circle) => circle.radius * circle.radius
  assert.ok(
    Math.abs(area(heavy) / area(light) - 4) < 0.01,
    "four times the weight is four times the area",
  )
})

test("a delivery lifts the circle of its prompt to the top edge", () => {
  const { mix, run } = mixSandbox()
  setSession(run, [
    recordOf(1, [{ id: "fresh", scope: "", form: "full", reason: "trigger", tokens: 100 }]),
  ])

  const fresh = mix.place().find((circle) => circle.prompt.id === "fresh")
  assert.ok(fresh)
  const top = 34 + fresh.radius
  assert.ok(Math.abs(fresh.y - top) < 0.01, "a circle that was just delivered stands at the top edge")
})

test("every step without a delivery lowers the circle by a thirtieth of the view", () => {
  const { mix, run } = mixSandbox()
  const records = [recordOf(1, [{ id: "old", scope: "", form: "full", reason: "trigger", tokens: 100 }])]
  for (let step = 2; step <= 16; step++) records.push(recordOf(step, []))
  setSession(run, records)

  const old = mix.place().find((circle) => circle.prompt.id === "old")
  assert.ok(old)
  const span = 420 - 34
  const expected = 34 + old.radius + (15 / 30) * span
  assert.ok(Math.abs(old.y - expected) < 0.01, "fifteen steps lower the circle by half the view")
})

test("a circle rests at the bottom edge after thirty steps", () => {
  const { mix, run } = mixSandbox()
  const records = [recordOf(1, [{ id: "old", scope: "", form: "full", reason: "trigger", tokens: 100 }])]
  for (let step = 2; step <= 40; step++) records.push(recordOf(step, []))
  setSession(run, records)

  const old = mix.place().find((circle) => circle.prompt.id === "old")
  assert.ok(old)
  assert.ok(Math.abs(old.y - (420 - old.radius)) < 0.01, "the circle rests at the bottom edge")
})

test("every circle stands in the column of its scope", () => {
  const { mix, run } = mixSandbox()
  setSession(run, [
    recordOf(1, [{ id: "general", scope: "", form: "full", reason: "trigger", tokens: 100 }]),
    recordOf(2, [{ id: "handbook", scope: "handbook", form: "full", reason: "trigger", tokens: 100 }]),
    recordOf(3, [{ id: "manual", scope: "manual", form: "full", reason: "trigger", tokens: 100 }]),
    recordOf(4, [{ id: "domain", scope: "domain", form: "full", reason: "trigger", tokens: 100 }]),
  ])

  const circles = mix.place()
  const columnOf = (id: string) => {
    const circle = circles.find((entry) => entry.prompt.id === id)
    assert.ok(circle, `${id} has a circle`)
    return circle
  }
  const quarter = 960 / 4
  assert.ok(columnOf("general").x < quarter, "the general reminders stand in the first column")
  assert.ok(columnOf("handbook").x > quarter && columnOf("handbook").x < quarter * 2)
  assert.ok(columnOf("manual").x > quarter * 2 && columnOf("manual").x < quarter * 3)
  assert.ok(columnOf("domain").x > quarter * 3)
})

test("the scopes are named above their columns", () => {
  const { canvas, run } = mixSandbox()
  setSession(run, [recordOf(1, [{ id: "general", scope: "", form: "full", reason: "trigger", tokens: 100 }])])
  canvas.labels.length = 0
  run("window.STUDIO_MIX.draw()")
  assert.ok(canvas.labels.includes("General reminders"), "the name of the scope stands in the header")
})
