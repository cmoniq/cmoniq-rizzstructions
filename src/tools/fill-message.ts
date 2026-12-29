import { stripContextMarks } from "../core/context-marks.js"
import { contextSectionText } from "../core/context-sections.js"
import { sortDeliveries } from "../service/delivery.js"
import { renderMissingReports } from "../service/missing.js"
import type { ServiceDelivery, ServiceMissing } from "../service/protocol.js"

/**
 * The message of an event: the prompts it brings, and the ones that wait for the next event.
 *
 * A prompt always comes as a whole. When the message has no room for every due one, the stronger
 * priority goes first and the others wait.
 */

/**
 * The bytes that rizzstructions may take in one message.
 *
 * Claude Code shows a message of a hook up to 10,000 characters and replaces a longer one by a
 * preview. The other tools share the message: at a tool call they take up to 344 characters, at a
 * prompt up to 2,234 (99 % and 95 % of the messages of 20 to 25 December 2026).
 */
export const ROOM_AT_TOOL_CALL = 9_500
export const ROOM_AT_PROMPT = 7_500

/** What is said when the list of the missing instructions is longer than a message. */
const LONG_REPORT = "Too many instructions are missing to name them in a message. Run `rizzstructions doctor`."

const SEPARATOR = "\n\n"
const sizeOf = (text: string) => Buffer.byteLength(text, "utf8") + SEPARATOR.length

/** The room of the message of an event. */
function roomOf(event: string): number {
  // What is said before a compaction goes into the summary, not to the agent.
  if (event === "compaction.before") return 0
  return event.startsWith("tool.") ? ROOM_AT_TOOL_CALL : ROOM_AT_PROMPT
}

/** The rizz a delivery speaks of, whatever the form it speaks in. */
export function deliveryKey(id: string): string {
  return id.startsWith("skill:") ? id.replace(/:(full|brief|nudge|terraform)$/, "") : id
}

/**
 * The prompts that are due: the ones that waited, and the new ones of the event.
 *
 * A prompt takes the place of its earlier wording. Only its nudge form does not: the full form that
 * is still on its way says more. A prompt that left the session waits no longer.
 */
export function collectDue(
  waited: readonly ServiceDelivery[],
  spoken: readonly ServiceDelivery[],
  left: ReadonlySet<string>,
): ServiceDelivery[] {
  const due = new Map<string, ServiceDelivery>()
  for (const item of waited) if (!left.has(deliveryKey(item.id))) due.set(deliveryKey(item.id), item)
  for (const item of spoken) {
    const key = deliveryKey(item.id)
    if (item.form === "nudge" && due.has(key)) continue
    due.set(key, item)
  }
  return [...due.values()]
}

/** The brief form of a prompt that no message can hold, with the file that holds the full one. */
function briefWithFile(item: ServiceDelivery): ServiceDelivery {
  const origin = deliveryKey(item.id)
  const isSkill = origin !== item.id
  const file = item.source ? `The full text is too long for a message. Read it before you go on: ${item.source}` : ""
  const title = isSkill ? `SKILL: ${origin.slice("skill:".length)} (brief)` : item.label.toUpperCase()
  return {
    ...item,
    id: isSkill ? `${origin}:brief` : item.id,
    form: "brief",
    text: contextSectionText(origin, title, [item.brief, file].filter(Boolean).join("\n")),
  }
}

/** The report of a prompt that no message can hold, not even in its brief form. */
function tooLongReport({ id, owner, source }: ServiceDelivery, bytes: number): ServiceMissing {
  const detail =
    `REFUSED: the instruction "${id}" is left out of this session; every other instruction arrives.\n` +
    `  The cause was: its brief form takes ${bytes} bytes, and a message has room for ${ROOM_AT_PROMPT}.\n` +
    `  The way out: ${source ? `read ${source}, and shorten the brief form there` : "shorten the brief form"}`
  return { id, owner, reason: "too-long", detail }
}

/** What a message brings, and what waits for the next one. */
export interface FilledMessage<W> {
  readonly prompts: readonly ServiceDelivery[]
  readonly withdrawals: readonly W[]
  /** The missing instructions that the message names. */
  readonly reports: readonly ServiceMissing[]
  readonly waitingPrompts: readonly ServiceDelivery[]
  readonly waitingWithdrawals: readonly W[]
  /** The prompts and the reports as one text. */
  readonly text: string
}

/** Fill the message of an event with what is due. */
export function fillMessage<W extends { readonly text: string }>(
  event: string,
  due: {
    readonly prompts: readonly ServiceDelivery[]
    readonly withdrawals: readonly W[]
    readonly reports: readonly ServiceMissing[]
  },
  options: {
    /** The prompts that an earlier message had no room for. */
    readonly waited: readonly ServiceDelivery[]
    readonly includeContextMarks: boolean
  },
): FilledMessage<W> {
  let room = roomOf(event)
  const take = (text: string): boolean => {
    if (sizeOf(text) > room) return false
    room -= sizeOf(text)
    return true
  }

  const chosen = sortDeliveries(due.prompts).map((item) => {
    // A host that says nothing at a tool call has the room of a prompt only: there, a prompt that
    // needs more would wait in vain.
    const waitsInVain = !event.startsWith("tool.") && options.waited.includes(item)
    const limit = waitsInVain ? ROOM_AT_PROMPT : ROOM_AT_TOOL_CALL
    const readable = (version: ServiceDelivery) =>
      options.includeContextMarks ? version : { ...version, text: stripContextMarks(version.text) }
    const full = readable(item)
    const prompt = sizeOf(full.text) > limit ? readable(briefWithFile(item)) : full
    return { item, prompt, isTooLong: sizeOf(prompt.text) > limit }
  })

  const tooLong = chosen.filter(({ isTooLong }) => isTooLong)
  const reports = [...due.reports, ...tooLong.map(({ item, prompt }) => tooLongReport(item, sizeOf(prompt.text)))]
  const named = renderMissingReports(reports)
  const reportText = sizeOf(named) > ROOM_AT_PROMPT ? LONG_REPORT : named
  const hasReports = reportText !== "" && take(reportText)

  // One withdrawal has its room before the prompts: a session whose messages are full takes every
  // rizz out in the end.
  const [firstWithdrawal, ...otherWithdrawals] = due.withdrawals
  const withdrawals: W[] = firstWithdrawal && take(firstWithdrawal.text) ? [firstWithdrawal] : []

  const prompts: ServiceDelivery[] = []
  const waitingPrompts: ServiceDelivery[] = []
  for (const { item, prompt, isTooLong } of chosen) {
    if (isTooLong && hasReports) continue
    if (!isTooLong && take(prompt.text)) prompts.push(prompt)
    else waitingPrompts.push(item)
  }
  for (const item of otherWithdrawals) {
    if (withdrawals.length === 0 || !take(item.text)) break
    withdrawals.push(item)
  }
  return {
    prompts,
    withdrawals,
    reports: hasReports ? reports : [],
    waitingPrompts,
    waitingWithdrawals: due.withdrawals.slice(withdrawals.length),
    text: [...prompts.map(({ text }) => text), ...(hasReports ? [reportText] : [])].join(SEPARATOR),
  }
}
