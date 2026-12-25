/**
 * The texts that are new to a session: each one arrives once and in full.
 *
 * The limits of a message keep the reminders short, and most skills are longer than the room that
 * a tool call has under them. A text that arrives is no reminder: the context holds nothing of it
 * yet. It gets the room of a whole message, and a text that does not fit waits for the next one.
 */
import { stripContextMarks } from "../core/context-marks.js"
import { contextSectionText } from "../core/context-sections.js"
import { sortDeliveries } from "../service/delivery.js"
import type { ServiceDelivery } from "../service/protocol.js"
import { deliveryKey } from "./delivery-budget.js"

/**
 * The bytes that all texts of one message may take when a text arrives with it.
 *
 * Claude Code shows a message of a hook up to 10,000 characters and replaces a longer one by a
 * preview. The other tools share the message: at a tool call they take up to 344 characters, at a
 * prompt up to 2,234 (99 % and 95 % of the messages of 20 to 25 December 2026).
 */
const ROOM_AT_TOOL_CALL = 9_500
const ROOM_AT_PROMPT = 7_500

/** The room of the message of an event for the reminders and the texts that arrive with them. */
function roomOf(event: string): number {
  // What is said before a compaction goes into the summary, not to the agent.
  if (event === "compaction.before") return 0
  return event.startsWith("tool.") ? ROOM_AT_TOOL_CALL : ROOM_AT_PROMPT
}

const separator = "\n\n"
const bytes = (text: string) => Buffer.byteLength(text, "utf8")

/** What a session knows about the texts that are new to it. */
export interface ArrivalState {
  /** The texts that the context got since the last compaction. */
  readonly arrived: readonly string[]
  /** The texts that no message had room for yet, the oldest first. */
  readonly arriving: readonly ServiceDelivery[]
}

/** What the deliveries of a step mean for the texts that are new to the session. */
export interface SortedArrivals {
  /** The texts that wait for their message, the oldest first. */
  readonly queue: readonly ServiceDelivery[]
  /** The reminders of the step. */
  readonly reminders: readonly ServiceDelivery[]
  /** The texts that the context still holds. */
  readonly arrived: readonly string[]
}

/**
 * Tell the texts that are new to the session from its reminders.
 *
 * The service announces a text again when it forgot the session, as a restart makes it do. The
 * context did not forget it: a text that came already is not said again. A text that left the
 * session waits no longer, and it is new when it comes back.
 */
export function sortArrivals(
  spoken: readonly ServiceDelivery[],
  left: ReadonlySet<string>,
  state: ArrivalState,
): SortedArrivals {
  const arrived = state.arrived.filter((key) => !left.has(key))
  const queue = state.arriving.filter(({ id }) => !left.has(deliveryKey(id)))
  const queued = new Set(queue.map(({ id }) => deliveryKey(id)))
  for (const delivery of sortDeliveries(spoken.filter(({ arrives }) => arrives))) {
    const key = deliveryKey(delivery.id)
    if (queued.has(key) || arrived.includes(key)) continue
    queued.add(key)
    queue.push(delivery)
  }
  // A shorter form of a text that is on its way would only repeat a part of it.
  const reminders = spoken.filter(({ id, arrives }) => !arrives && !queued.has(deliveryKey(id)))
  return { queue, reminders, arrived }
}

/** The brief form of a text that no message can hold, with the file that holds the full one. */
function briefWithFile(item: ServiceDelivery): ServiceDelivery {
  const origin = deliveryKey(item.id)
  const isSkill = origin !== item.id
  const file = item.source ? `The full text is too long for a message. Read it before you go on: ${item.source}` : ""
  const title = isSkill ? `SKILL: ${origin.slice("skill:".length)} (brief)` : item.label.toUpperCase()
  return {
    ...item,
    id: isSkill ? `${origin}:brief` : item.id,
    form: "brief",
    text: contextSectionText(origin, title, [item.shorter?.brief, file].filter(Boolean).join("\n")),
  }
}

/**
 * The texts that arrive with this message, and the ones that wait for the next one.
 *
 * The reminders of the moment go first, because they speak about the step that is taken now. A
 * text that is too long for every message arrives as its brief. So does one that waited for a
 * tool call in vain: a host that says nothing at a tool call would never bring it.
 */
export function fitArrivals(
  queue: readonly ServiceDelivery[],
  waitedAlready: number,
  reminders: string,
  event: string,
  includeContextMarks: boolean,
): { readonly due: readonly ServiceDelivery[]; readonly waiting: readonly ServiceDelivery[] } {
  const atToolCall = event.startsWith("tool.")
  let room = roomOf(event) - bytes(reminders)
  const due: ServiceDelivery[] = []
  const waiting: ServiceDelivery[] = []
  const sizeOf = (item: ServiceDelivery) => bytes(item.text) + separator.length
  queue.forEach((item, index) => {
    const waitedInVain = !atToolCall && index < waitedAlready && sizeOf(item) > ROOM_AT_PROMPT
    const readable = sizeOf(item) > ROOM_AT_TOOL_CALL || waitedInVain ? briefWithFile(item) : item
    if (sizeOf(readable) > room) {
      waiting.push(item)
      return
    }
    room -= sizeOf(readable)
    due.push(includeContextMarks ? readable : { ...readable, text: stripContextMarks(readable.text) })
  })
  return { due, waiting }
}
