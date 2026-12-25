import { DEFAULT_PROMPT_BYTES, DEFAULT_TOOL_BYTES } from "../core/budget.js"
import { stripContextMarks } from "../core/context-marks.js"
import { contextSectionText } from "../core/context-sections.js"
import { sortDeliveries } from "../service/delivery.js"
import type { ServiceDelivery } from "../service/protocol.js"

// Cadence governs how often a rule is due. This limit covers the combined text, including
// anchors and separators, leaving room for the other tools sharing the host hook.
const NOTICE_BYTES = 600
const separator = "\n\n"
const bytes = (text: string) => Buffer.byteLength(text, "utf8")

export interface DeliveryBudgetLimits {
  readonly promptBytes?: number
  readonly toolBytes?: number
  /** When false, omit squirrelevant context-section landmark wrappers before measuring budget. */
  readonly includeContextMarks?: boolean
}

/** The rizz a delivery speaks of, whatever the form it speaks in. */
export function deliveryKey(id: string): string {
  return id.startsWith("skill:") ? id.replace(/:(full|brief|nudge|terraform)$/, "") : id
}

/**
 * The text of a section without the marks that name it.
 *
 * An IDE that cannot carry the marks of a context section receives the section as plain
 * text, so the marks would only clutter what the agent reads.
 */
function plainSectionText(title: string, body: string): string {
  const cleanTitle = title.trim()
  return cleanTitle ? `${cleanTitle}\n${body.trim()}` : body.trim()
}

function alternatives(item: ServiceDelivery, includeMarks: boolean): ServiceDelivery[] {
  const versions = [item]
  if (!item.shorter || item.form === "withdrawal") return versions
  for (const form of ["brief", "nudge"] as const) {
    if (item.form === form) break
    const body = item.shorter[form]
    if (!body?.trim()) continue
    const origin = deliveryKey(item.id)
    const skill = origin !== item.id
    const id = skill ? origin + ":" + form : item.id
    const label = skill ? origin.slice(6) + " (" + form + " skill)" : item.label
    const title = skill ? "SKILL: " + origin.slice(6) + " (" + form + ")" : label.toUpperCase()
    const text = includeMarks ? contextSectionText(origin, title, body) : plainSectionText(title, body)
    if (bytes(text) < bytes(versions.at(-1)!.text)) versions.push({ ...item, id, label, form, text })
  }
  return versions
}

function notice(ids: string[], room: number): string {
  if (!ids.length) return ""
  const prefix = "Omitted (instruction budget): "
  const names: string[] = []
  for (const id of ids) {
    if (bytes(prefix + [...names, id].join(", ") + " +" + ids.length) > room) break
    names.push(id)
  }
  return prefix + names.join(", ") + (names.length < ids.length ? " +" + (ids.length - names.length) : "")
}

export function fitDeliveries(
  items: readonly ServiceDelivery[],
  event: string,
  reports: string,
  limits?: DeliveryBudgetLimits,
) {
  const limit = event.startsWith("tool.")
    ? (limits?.toolBytes ?? DEFAULT_TOOL_BYTES)
    : (limits?.promptBytes ?? DEFAULT_PROMPT_BYTES)
  const includeMarks = limits?.includeContextMarks !== false
  const normalized = includeMarks
    ? items
    : items.map((item) => ({ ...item, text: stripContextMarks(item.text) }))
  const seen = new Set<string>()
  const ordered = sortDeliveries(normalized).filter(item => {
    const key = deliveryKey(item.id)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const join = (list: ServiceDelivery[], ...extra: string[]) =>
    [...list.map(item => item.text), ...extra].filter(Boolean).join(separator)
  const original = join(ordered, reports)
  const omitted: string[] = []
  if (bytes(original) <= limit) return { fresh: ordered, context: original, omitted }

  // First reserve the shortest complete form of each section, then spend remaining
  // space on stronger forms in priority order. Never cut through a mark or a command.
  const report = bytes(reports) <= NOTICE_BYTES ? reports : "Missing instruction reports exceed the hook budget."
  const choices = ordered.map((item) => alternatives(item, includeMarks))
  const selected: ServiceDelivery[][] = []
  let room = limit - bytes(report) - (report ? separator.length : 0) + separator.length
  for (const versions of choices) {
    const size = bytes(versions.at(-1)!.text) + separator.length
    if (size > room) omitted.push(versions[0].id)
    else {
      room -= size
      selected.push(versions)
    }
  }
  // Reserve only the space needed for a notice. A burst that fits as nudges costs none.
  const noticeLimit = Math.floor(limit / 4)
  const summaryOf = () => notice(omitted.map(deliveryKey), noticeLimit)
  while (selected.length && omitted.length && room < bytes(summaryOf()) + separator.length) {
    const last = selected.pop()!
    omitted.unshift(last[0].id)
    room += bytes(last.at(-1)!.text) + separator.length
  }
  const summary = summaryOf()
  if (summary) room -= bytes(summary) + separator.length
  const fresh = selected.map(versions => {
    const min = bytes(versions.at(-1)!.text)
    const best = versions.find(item => bytes(item.text) - min <= room)!
    room -= bytes(best.text) - min
    return best
  })
  return { fresh, omitted, context: join(fresh, report, summary) }
}

/**
 * The terraforms that go along with a message, and the ones that wait for the next one.
 *
 * A host cuts a message that is too long, so the message with its terraforms stays within the
 * limit of a prompt. One terraform always goes along, so that a session whose messages are full
 * takes every rizz out in the end.
 */
export function fitTerraforms<T extends { readonly text: string }>(
  terraforms: readonly T[],
  context: string,
  promptBytes: number = DEFAULT_PROMPT_BYTES,
): { readonly due: readonly T[]; readonly waiting: readonly T[] } {
  let size = bytes(context)
  let count = 0
  for (const { text } of terraforms) {
    size += separator.length + bytes(text)
    if (count > 0 && size > promptBytes) break
    count += 1
  }
  return { due: terraforms.slice(0, count), waiting: terraforms.slice(count) }
}
