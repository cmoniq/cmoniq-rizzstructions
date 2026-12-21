import vm from "node:vm"
import { SESSIONS_PANEL_VIEW } from "../src/ui/sessions-panel.js"

/**
 * The sandbox the tab of the mix runs in.
 *
 * The tab is browser code, so the tests run it in a sandbox with a document that remembers
 * what was written into it and a fetch that answers like the studio: the steps of a session
 * travel without their text, and only a request that asks for the text gets it.
 */

/** An element of the page that remembers what was written into it. */
export interface FakeElement {
  tagName: string
  textContent: string
  hidden: boolean
  style: Record<string, string>
  value: string
  max: string
  type: string
  className: string
  title: string
  dataset: Record<string, string>
  children: FakeElement[]
  parent: FakeElement | null
  attributes: Record<string, string>
  listeners: Map<string, (event: unknown) => void>
  setAttribute(name: string, value: string): void
  getAttribute(name: string): string | null
  addEventListener(name: string, handler: (event: unknown) => void): void
  appendChild(child: FakeElement): void
  click(): void
}

/** An element of the page that remembers what was written into it. */
export function fakeElement(tagName = "div"): FakeElement {
  const element: FakeElement = {
    tagName,
    textContent: "",
    hidden: true,
    style: {},
    value: "0",
    max: "0",
    type: "",
    className: "",
    title: "",
    dataset: {},
    children: [],
    parent: null,
    attributes: {},
    listeners: new Map(),
    setAttribute: (name, value) => {
      element.attributes[name] = value
    },
    getAttribute: (name) => element.attributes[name] ?? null,
    addEventListener: (name, handler) => {
      element.listeners.set(name, handler)
    },
    appendChild: (child) => {
      element.children.push(child)
      child.parent = element
    },
    click: () => {
      element.listeners.get("click")?.({ target: element })
    },
  }
  // The browser clears the children of an element when its markup is replaced.
  Object.defineProperty(element, "innerHTML", {
    get: () => "",
    set: () => {
      element.children = []
    },
  })
  return element
}

/** The sandbox of the tab: the script of the studio, the urls it asked for, its elements. */
export interface Sandbox {
  run(script: string): unknown
  urls: string[]
  streams: string[]
  element(id: string): FakeElement
}

/** A canvas of the page: the live view and the timeline draw on it. */
function fakeCanvas(): FakeElement {
  const context = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "",
    textBaseline: "",
    arc: () => {},
    beginPath: () => {},
    clearRect: () => {},
    fill: () => {},
    fillRect: () => {},
    fillText: () => {},
    lineTo: () => {},
    moveTo: () => {},
    setLineDash: () => {},
    stroke: () => {},
    strokeRect: () => {},
  }
  const canvas = fakeElement("canvas") as FakeElement & {
    width: number
    height: number
    clientWidth: number
    clientHeight: number
    getContext(): unknown
    getBoundingClientRect(): { left: number; top: number }
  }
  canvas.width = 960
  canvas.height = 420
  canvas.clientWidth = 960
  canvas.clientHeight = 420
  canvas.getContext = () => context
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0 })
  return canvas
}

/** Whether an element of the page is one of the canvases the views draw on. */
function isCanvas(id: string): boolean {
  return id.endsWith("Canvas") || id.endsWith("Overview")
}

/** Run the tab of the mix in a sandbox that answers like the studio. */
export function panelSandbox(records: () => Record<string, unknown>[]): Sandbox {
  const urls: string[] = []
  const streams: string[] = []
  const elements = new Map<string, FakeElement>()
  const document = {
    getElementById: (id: string) => {
      let element = elements.get(id)
      if (!element) {
        element = isCanvas(id) ? fakeCanvas() : fakeElement()
        elements.set(id, element)
      }
      return element
    },
    createElement: (tagName: string) => (tagName === "canvas" ? fakeCanvas() : fakeElement(tagName)),
  }
  /** The stream a browser opens to follow a session: the sandbox remembers its url. */
  class FakeEventSource {
    onopen: (() => void) | null = null
    onmessage: ((event: { data: string }) => void) | null = null
    onerror: (() => void) | null = null
    constructor(readonly url: string) {
      streams.push(url)
    }
    close(): void {
      // The sandbox keeps the url: the test reads which streams the tab opened.
    }
  }
  const sandbox: Record<string, unknown> = {
    window: { addEventListener: () => {} },
    document,
    console,
    EventSource: FakeEventSource,
    fetch: async (url: string) => {
      urls.push(url)
      const all = records()
      if (url.includes("/api/sessions")) {
        const first = all[0] ?? {};
        return {
          json: async () => [
            {
              program: String(first.program ?? "opencode"),
              session: String(first.session ?? "s1"),
              startedAt: Number(first.at ?? 0),
              lastAt: Number(first.at ?? 0),
              steps: all.length,
              totalDeliveries: all.length,
              totalTokens: 0,
              scopes: first.scopes ?? {},
              live: true,
            },
          ],
        }
      }
      const withoutText = all.map((record) => ({
        ...record,
        deliveries: (record.deliveries as Record<string, unknown>[]).map((delivery) => {
          const { text, ...rest } = delivery
          return rest
        }),
      }))
      const payload = url.includes("includeText=true") ? all : withoutText
      return { json: async () => payload }
    },
  }
  const context = vm.createContext(sandbox)
  vm.runInContext(SESSIONS_PANEL_VIEW, context)
  return {
    run: (script: string) => vm.runInContext(script, context),
    urls,
    streams,
    element: (id: string) => document.getElementById(id) as FakeElement,
  }
}
