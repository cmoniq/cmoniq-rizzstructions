/**
 * The report of the rizzdecks: when every rizz of the rizzplay store comes, how often it came
 * and which other Cmoniq tools it concerns.
 */
import type { Rizzplay } from "@cmoniq/cmoniq-rizzler"
import type { PromptForms } from "../core/prompt.js"
import { readCmoniqToolsRegistry } from "../service/cmoniq-tools.js"
import type { DeliveryCount } from "../service/delivery-counts.js"
import { listRizzplayFiles, readStoredRizzplay } from "./store.js"
import { pairingsOf, type ToolPairing } from "./tool-pairings.js"
import { VERIFIED_PAIRINGS } from "./verified-pairings.js"

/** The content of a rizz on the surfaces that share it. The settings are the ones of the rizzplay. */
export interface RizzVariant {
  readonly surfaces: string[]
  readonly events?: unknown
  /** The skill comes in every session, without a trigger. */
  readonly always?: true
  readonly trigger?: unknown
  readonly conditions?: unknown
  readonly followUpAction?: string
  readonly until?: unknown
  readonly priority: string
  readonly priorityWhen?: unknown
  readonly forms: PromptForms
}

/** One rizz of a rizzplay. */
export interface ReportedRizz {
  /** The id of the rizz as the histories name it. */
  readonly id: string
  readonly kind: "skill" | "reminder" | "instruction"
  readonly title: string
  readonly variants: RizzVariant[]
  readonly deliveries: number
  readonly lastDeliveredAt: number | null
  /** The other tools that the trigger or the conditions name. */
  readonly reactsTo: readonly string[]
  /** The other tools that only the prompts name. */
  readonly mentions: readonly string[]
}

/** One Cmoniq tool: its rizzes, and the rizzes of other tools that concern it. */
export interface ReportedTool {
  readonly tool: string
  readonly rizzes: readonly ReportedRizz[]
  readonly reactedToBy: readonly string[]
  readonly mentionedBy: readonly string[]
  readonly pairings: readonly ToolPairing[]
}

type StoredRizz = Rizzplay["skills"][number] | Rizzplay["conditionalInstructions"][number]

/** The content of a rizz, with the follow-up action apart from the trigger that carries it. */
function variantOf(rizz: StoredRizz, surface: string): RizzVariant {
  const { followUpAction, ...window } = ("trigger" in rizz && rizz.trigger ? rizz.trigger : {}) as Record<string, unknown>
  const trigger = "trigger" in rizz && rizz.trigger ? window : rizz.triggers?.length ? rizz.triggers : undefined
  return {
    surfaces: [surface],
    ...("on" in rizz && rizz.on !== undefined ? { events: rizz.on } : {}),
    ...("always" in rizz && rizz.always ? { always: true as const } : {}),
    ...(trigger !== undefined ? { trigger } : {}),
    ...("when" in rizz && rizz.when !== undefined ? { conditions: rizz.when } : {}),
    ...(typeof followUpAction === "string" ? { followUpAction } : {}),
    ...("until" in rizz && rizz.until !== undefined ? { until: rizz.until } : {}),
    priority: rizz.priority,
    ...(rizz.priorityWhen !== undefined ? { priorityWhen: rizz.priorityWhen } : {}),
    forms: rizz.forms,
  }
}

/** Add the content of a surface: surfaces with the same content share one variant. */
function addVariant(variants: RizzVariant[], variant: RizzVariant): void {
  const contentOf = ({ surfaces: _surfaces, ...content }: RizzVariant): string => JSON.stringify(content)
  const same = variants.find((known) => contentOf(known) === contentOf(variant))
  if (same) same.surfaces.push(...variant.surfaces)
  else variants.push(variant)
}

/** The strings that a value of a rizzplay holds, keys included: a condition can name a tool as a key. */
function stringsOf(value: unknown): string[] {
  if (typeof value === "string") return [value]
  if (Array.isArray(value)) return value.flatMap(stringsOf)
  if (value === null || typeof value !== "object") return []
  return Object.entries(value).flatMap(([key, entry]) => [key, ...stringsOf(entry)])
}

/** The tools that a text names as a whole word; the escapes of a pattern (`\bquotapus`) are no part of a name. */
function toolsNamedIn(value: unknown, tools: readonly string[]): string[] {
  const text = stringsOf(value).join("\n").replace(/\\[a-zA-Z]/g, " ")
  return tools.filter((tool) => {
    const name = tool.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    return new RegExp(`(?<![\\w/-])${name}(?![\\w-])`).test(text)
  })
}

/** The rizzes of every tool of the store, with one variant per content. */
function collectRizzes(env: NodeJS.ProcessEnv): Map<string, Map<string, Pick<ReportedRizz, "id" | "kind" | "title" | "variants">>> {
  const byTool = new Map<string, Map<string, Pick<ReportedRizz, "id" | "kind" | "title" | "variants">>>()
  for (const path of listRizzplayFiles(env)) {
    const stored = readStoredRizzplay(path)
    if (!stored) continue
    const rizzes = byTool.get(stored.tool) ?? new Map()
    byTool.set(stored.tool, rizzes)
    const kinds = [
      ["skill", stored.rizzplay.skills],
      ["reminder", stored.rizzplay.reminders],
      ["instruction", stored.rizzplay.conditionalInstructions],
    ] as const
    for (const [kind, entries] of kinds) {
      for (const rizz of entries) {
        const id = `rizzplay:${stored.tool}:${kind}:${rizz.id}`
        const known = rizzes.get(id) ?? { id, kind, title: rizz.title, variants: [] }
        addVariant(known.variants, variantOf(rizz, stored.surface))
        rizzes.set(id, known)
      }
    }
  }
  return byTool
}

/** Build the report of every tool with a rizzplay and of every tool of the registry. */
export function buildRizzdeckReport(env: NodeJS.ProcessEnv, deliveries: ReadonlyMap<string, DeliveryCount>): ReportedTool[] {
  const registered = Object.keys(readCmoniqToolsRegistry(env).tools).sort()
  const collected = collectRizzes(env)
  const rizzesOf = new Map<string, ReportedRizz[]>()
  for (const [tool, rizzes] of collected) {
    const others = registered.filter((name) => name !== tool)
    rizzesOf.set(tool, [...rizzes.values()].sort((a, b) => a.id.localeCompare(b.id)).map((rizz) => {
      const reactsTo = toolsNamedIn(rizz.variants.map(({ events, trigger, conditions }) => [events, trigger, conditions]), others)
      const named = toolsNamedIn(rizz.variants.map(({ forms, followUpAction }) => [Object.values(forms), followUpAction]), others)
      const delivered = deliveries.get(rizz.id)
      return {
        ...rizz,
        deliveries: delivered?.count ?? 0,
        lastDeliveredAt: delivered?.lastAt ?? null,
        reactsTo,
        mentions: named.filter((name) => !reactsTo.includes(name)),
      }
    }))
  }
  const all = [...rizzesOf.values()].flat()
  return [...new Set([...rizzesOf.keys(), ...registered])].sort().map((tool) => ({
    tool,
    rizzes: rizzesOf.get(tool) ?? [],
    reactedToBy: all.filter(({ reactsTo }) => reactsTo.includes(tool)).map(({ id }) => id),
    mentionedBy: all.filter(({ mentions }) => mentions.includes(tool)).map(({ id }) => id),
    pairings: pairingsOf(tool, VERIFIED_PAIRINGS),
  }))
}
