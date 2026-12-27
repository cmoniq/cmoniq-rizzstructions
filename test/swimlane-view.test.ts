import test from "node:test"
import assert from "node:assert/strict"
import vm from "node:vm"
import { TELEMETRY_VIEW } from "../src/ui/telemetry-palette.js"
import { SWIMLANE_PANEL_VIEW } from "../src/ui/swimlane-panel.js"

/**
 * The historic swimlane timeline of the studio.
 *
 * The view is browser code, so the test runs it in a sandbox: a window, a canvas and a
 * context that remember what was drawn on them. The test feeds the view the records of a
 * session and reads what the browser would see.
 */

/** A marker of the timeline, as the browser holds it. */
interface Marker {
  id: string
  form: string
  reason: string
  tokens: number
  index: number
  seq: number
  x: number
  y: number
  w: number
  h: number
}

/** A lane of the timeline, as the browser holds it. */
interface Lane {
  id: string
  scopeId: string
  kind: string
  handbook: string
  groupKey: string
  groupLabel: string
  segments: { from: number; to: number; open: boolean }[]
  markers: Marker[]
}

/** A scope or per-handbook group of lanes in the timeline. */
interface LaneGroup {
  key: string
  kind: string
  handbook: string
  label: string
  startIndex: number
  count: number
  lanes: Lane[]
}

/** The view of the timeline, as the browser sees it. */
interface Swimlane {
  setRecords(records: unknown[]): void
  draw(): void
  drawOverview(): void
  init(canvas: unknown, tooltip: unknown, onMarker: unknown): void
  initOverview(canvas: unknown): void
  setAxis(axis: string): void
  setWindow(from: number, to: number): void
  resetWindow(): void
  setPlayhead(index: number | null): number | null
  markerAt(x: number, y: number): Marker | null
  describe(marker: Marker): string
  lanes(): Lane[]
  groups(): LaneGroup[]
  markers(): Marker[]
  compactions(): { index: number; at: number }[]
  axis(): string
  windowRange(): { from: number; to: number } | null
  playhead(): number | null
}

/** A canvas that remembers what was drawn on it. */
interface FakeCanvas {
  width: number
  height: number
  clientWidth: number
  clientHeight: number
  style: Record<string, string>
  rects: { x: number; y: number; w: number; h: number; fill: string }[]
  strokes: { x: number; y: number; w: number; h: number }[]
  labels: string[]
  dashes: (number[] | undefined)[]
  lines: { x1: number; y1: number; x2: number; y2: number }[]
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
    height: 320,
    clientWidth: 960,
    clientHeight: 320,
    style: {},
    rects: [],
    strokes: [],
    labels: [],
    dashes: [],
    lines: [],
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
    fillRect: (x: number, y: number, w: number, h: number) => {
      canvas.rects.push({ x, y, w, h, fill: context.fillStyle })
    },
    strokeRect: (x: number, y: number, w: number, h: number) => {
      canvas.strokes.push({ x, y, w, h })
    },
    beginPath: () => {},
    moveTo: (x1: number, y1: number) => {
      canvas.lines.push({ x1, y1, x2: 0, y2: 0 })
    },
    lineTo: (x2: number, y2: number) => {
      const line = canvas.lines[canvas.lines.length - 1]
      if (line) {
        line.x2 = x2
        line.y2 = y2
      }
    },
    stroke: () => {},
    fillText: (text: string) => {
      canvas.labels.push(text)
    },
    setLineDash: (dash: number[] | undefined) => {
      canvas.dashes.push(dash)
    },
  }
  return canvas
}

/** The sandbox the view of the timeline runs in. */
function timelineSandbox(): {
  swimlane: Swimlane
  canvas: FakeCanvas
  overview: FakeCanvas
  tooltip: { textContent: string; hidden: boolean; style: Record<string, string> }
  clicked: Marker[]
} {
  const sandbox: Record<string, unknown> = { window: {}, console }
  vm.runInContext(TELEMETRY_VIEW, vm.createContext(sandbox))
  vm.runInContext(SWIMLANE_PANEL_VIEW, vm.createContext(sandbox))
  const canvas = fakeCanvas()
  const overview = fakeCanvas()
  const tooltip = { textContent: "", hidden: true, style: {} as Record<string, string> }
  const clicked: Marker[] = []
  const swimlane = (sandbox.window as { STUDIO_SWIMLANE: Swimlane }).STUDIO_SWIMLANE
  swimlane.init(canvas, tooltip, (marker: Marker) => clicked.push(marker))
  swimlane.initOverview(overview)
  return { swimlane, canvas, overview, tooltip, clicked }
}

/** The scopes of a session that works in a project with a manual and a domain. */
const SCOPES = {
  projectHandbooks: ["handbook"],
  usageManuals: ["manual"],
  craftDomains: ["domain"],
}

/** The records of a session: a prompt that comes, is injected twice and leaves. */
function recordsOfSession(): Record<string, unknown>[] {
  return [
    {
      seq: 1,
      at: 1700000000000,
      program: "opencode",
      session: "s1",
      step: 1,
      moment: "prompt",
      scopes: SCOPES,
      activePrompts: [
        { id: "precise", scope: "handbook", priority: "high", windowState: "scope" },
        { id: "plain", scope: "", priority: "normal", windowState: "scope" },
      ],
      transitions: [],
      deliveries: [{ id: "precise", scope: "handbook", form: "full", reason: "activation", tokens: 120 }],
    },
    {
      seq: 2,
      at: 1700000060000,
      program: "opencode",
      session: "s1",
      step: 2,
      moment: "prompt",
      scopes: SCOPES,
      activePrompts: [
        { id: "precise", scope: "handbook", priority: "high", windowState: "scope" },
        { id: "plain", scope: "", priority: "normal", windowState: "scope" },
      ],
      transitions: [],
      deliveries: [{ id: "plain", scope: "", form: "nudge", reason: "trigger", tokens: 5 }],
    },
    {
      seq: 3,
      at: 1700000120000,
      program: "opencode",
      session: "s1",
      step: 3,
      moment: "compaction",
      scopes: SCOPES,
      activePrompts: [{ id: "plain", scope: "", priority: "normal", windowState: "scope" }],
      transitions: [{ id: "precise", kind: "deactivated", reason: "until" }],
      deliveries: [{ id: "precise", scope: "handbook", form: "notice", reason: "withdrawal", tokens: 0 }],
    },
  ]
}

test("the lanes of the timeline are the prompts of the session, grouped by scope", () => {
  const { swimlane } = timelineSandbox()
  swimlane.setRecords(recordsOfSession())
  const lanes = swimlane.lanes()
  assert.equal(lanes.length, 2)
  assert.equal(lanes[0]?.id, "plain")
  assert.equal(lanes[0]?.kind, "general")
  assert.equal(lanes[1]?.id, "precise")
  assert.equal(lanes[1]?.kind, "projectHandbook")
  assert.equal(swimlane.markers().length, 3)
})

test("the band of a lane is the time its prompt was active", () => {
  const { swimlane } = timelineSandbox()
  swimlane.setRecords(recordsOfSession())
  const lanes = swimlane.lanes()
  const precise = lanes.find((lane) => lane.id === "precise")
  assert.equal(precise?.segments.length, 1)
  assert.equal(precise?.segments[0]?.from, 0)
  assert.equal(precise?.segments[0]?.to, 2)
  assert.equal(precise?.segments[0]?.open, false)
  const plain = lanes.find((lane) => lane.id === "plain")
  assert.equal(plain?.segments[0]?.open, true, "a prompt that stays is still active at the end")
})

test("a marker weighs the form of its injection, and a withdrawal is drawn apart", () => {
  const { swimlane, canvas } = timelineSandbox()
  swimlane.setRecords(recordsOfSession())
  const markers = swimlane.markers()
  const full = markers.find((marker) => marker.form === "full")
  const nudge = markers.find((marker) => marker.form === "nudge")
  const withdrawal = markers.find((marker) => marker.reason === "withdrawal")
  assert.ok(full && nudge && withdrawal)
  assert.ok((full?.w ?? 0) > (nudge?.w ?? 0), "a full injection is wider than a nudge")
  assert.equal(withdrawal?.form, "notice")
  // The withdrawal is a frame, not a block of colour.
  assert.equal(canvas.strokes.length, 1)
  assert.ok(canvas.rects.length >= 3, "the bands and the markers are blocks of colour")
})

test("the colours of the timeline are the colours of the scopes", () => {
  const { swimlane, canvas } = timelineSandbox()
  swimlane.setRecords(recordsOfSession())
  const marker = swimlane.markers().find((entry) => entry.id === "precise" && entry.form === "full")
  const block = canvas.rects.find((rect) => rect.w > 0 && rect.fill.includes("152"))
  assert.ok(block, "the project handbook keeps its hue in the timeline")
  assert.ok(marker)
})

test("a compaction is a dashed line over the timeline", () => {
  const { swimlane, canvas } = timelineSandbox()
  swimlane.setRecords(recordsOfSession())
  assert.equal(swimlane.compactions().length, 1)
  assert.ok(canvas.dashes.some((dash) => dash && dash.length > 0), "the compaction line is dashed")
})

test("the axis of the timeline is the wall clock, and the step axis takes the gaps out", () => {
  const { swimlane } = timelineSandbox()
  swimlane.setRecords(recordsOfSession())
  assert.equal(swimlane.axis(), "time")
  const time = swimlane.windowRange()
  assert.equal(time?.from, 1700000000000)
  swimlane.setAxis("step")
  assert.equal(swimlane.axis(), "step")
  assert.equal(swimlane.windowRange()?.to, 3)
})

test("the brush over the overview narrows the window of the timeline", () => {
  const { swimlane, overview } = timelineSandbox()
  swimlane.setRecords(recordsOfSession())
  const full = swimlane.windowRange()
  overview.fire("mousedown", { clientX: 400, clientY: 0 })
  overview.fire("mousemove", { clientX: 700, clientY: 0 })
  overview.fire("mouseup", { clientX: 700, clientY: 0 })
  const narrowed = swimlane.windowRange()
  assert.ok(narrowed && full)
  assert.ok(narrowed.from > full.from)
  assert.ok(narrowed.to < full.to)
  swimlane.resetWindow()
  assert.deepEqual(swimlane.windowRange(), full)
})

test("a click on a marker asks for the injection it stands for", () => {
  const { swimlane, canvas, clicked } = timelineSandbox()
  swimlane.setRecords(recordsOfSession())
  const marker = swimlane.markers().find((entry) => entry.form === "full")
  assert.ok(marker)
  canvas.fire("click", { clientX: marker.x, clientY: marker.y })
  assert.equal(clicked.length, 1)
  assert.equal(clicked[0]?.id, "precise")
  assert.equal(clicked[0]?.seq, 1)
  assert.match(swimlane.describe(marker), /full/)
})

test("TST-RIZ-058: project-handbook lanes are grouped by individual handbook while preserving scope grouping and scope hue", () => {
  const { swimlane, canvas, clicked } = timelineSandbox()
  const scopes = {
    projectHandbooks: ["simon-workbench", "rizzstructions"],
    usageManuals: ["board"],
    craftDomains: ["testing"],
  }
  swimlane.setRecords([
    {
      seq: 1,
      at: 1700000000000,
      program: "opencode",
      session: "multi",
      step: 1,
      moment: "prompt",
      scopes,
      activePrompts: [
        { id: "rule:target:simon-workbench", scope: "target:simon-workbench", priority: "high", windowState: "scope" },
        { id: "reminder:general-1", scope: "", priority: "high", windowState: "scope" },
      ],
      transitions: [],
      deliveries: [
        { id: "rule:target:simon-workbench", scope: "target:simon-workbench", form: "full", reason: "activation", tokens: 60 },
        { id: "reminder:general-1", scope: "", form: "full", reason: "activation", tokens: 20 },
      ],
    },
    {
      seq: 2,
      at: 1700000060000,
      program: "opencode",
      session: "multi",
      step: 2,
      moment: "post-tool",
      scopes,
      activePrompts: [
        { id: "rule:target:rizzstructions", scope: "target:rizzstructions", priority: "high", windowState: "scope" },
        { id: "rule:use:board", scope: "target:board:use", priority: "normal", windowState: "scope" },
        { id: "rule:domain:testing", scope: "domain:testing", priority: "normal", windowState: "scope" },
      ],
      transitions: [],
      deliveries: [
        { id: "rule:target:rizzstructions", scope: "target:rizzstructions", form: "full", reason: "activation", tokens: 50 },
        { id: "rule:use:board", scope: "target:board:use", form: "full", reason: "activation", tokens: 30 },
        { id: "rule:domain:testing", scope: "domain:testing", form: "full", reason: "activation", tokens: 25 },
      ],
    },
    {
      seq: 3,
      at: 1700000120000,
      program: "opencode",
      session: "multi",
      step: 3,
      moment: "post-tool",
      scopes,
      activePrompts: [
        // Arrives AFTER rizzstructions, yet must group with simon-workbench (and bare scope name matches target: prefix).
        { id: "simon-workbench:ci-late", scope: "simon-workbench", priority: "normal", windowState: "triggered" },
        { id: "rizzstructions:ci-follow", scope: "target:rizzstructions", priority: "normal", windowState: "triggered" },
      ],
      transitions: [],
      deliveries: [
        { id: "simon-workbench:ci-late", scope: "simon-workbench", form: "brief", reason: "trigger", tokens: 15 },
        { id: "rizzstructions:ci-follow", scope: "target:rizzstructions", form: "nudge", reason: "trigger", tokens: 8 },
      ],
    },
  ])

  const lanes = Array.from(swimlane.lanes())
  assert.deepEqual(
    lanes.map((lane) => [lane.id, lane.kind, lane.handbook]),
    [
      ["reminder:general-1", "general", ""],
      ["rule:target:simon-workbench", "projectHandbook", "simon-workbench"],
      ["simon-workbench:ci-late", "projectHandbook", "simon-workbench"],
      ["rule:target:rizzstructions", "projectHandbook", "rizzstructions"],
      ["rizzstructions:ci-follow", "projectHandbook", "rizzstructions"],
      ["rule:use:board", "usageManual", ""],
      ["rule:domain:testing", "craftDomain", ""],
    ],
  )

  const groups = Array.from(swimlane.groups())
  assert.deepEqual(
    groups.map((group) => [group.key, group.kind, group.handbook, group.count]),
    [
      ["general", "general", "", 1],
      ["projectHandbook:simon-workbench", "projectHandbook", "simon-workbench", 2],
      ["projectHandbook:rizzstructions", "projectHandbook", "rizzstructions", 2],
      ["usageManual", "usageManual", "", 1],
      ["craftDomain", "craftDomain", "", 1],
    ],
  )

  assert.ok(canvas.labels.some((label) => label.includes("simon-workbench")), `expected simon-workbench group label: ${canvas.labels.join(", ")}`)
  assert.ok(canvas.labels.some((label) => label.includes("rizzstructions")), `expected rizzstructions group label: ${canvas.labels.join(", ")}`)

  const handbookRects = canvas.rects.filter((rect) => rect.fill.includes("hsla(152,"))
  assert.ok(handbookRects.length >= 6, "both handbook groups and their lanes draw in projectHandbook hue 152")

  // Hit-testing remains accurate across group headers
  const lateMarker = swimlane.markers().find((entry) => entry.id === "rizzstructions:ci-follow")
  assert.ok(lateMarker)
  canvas.fire("click", { clientX: lateMarker.x, clientY: lateMarker.y })
  assert.equal(clicked.length, 1)
  assert.equal(clicked[0]?.id, "rizzstructions:ci-follow")
})
