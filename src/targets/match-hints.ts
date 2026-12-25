/**
 * The hints of the playbook: the names that select a project handbook, a usage manual or a craft
 * domain when the words, the files or the calls of a session answer to them.
 *
 * A hint is a list of names. What is no name selects nothing, so that it stops no instruction and a
 * text is not split into its letters; the session and the validation name the hint.
 */
import type { TargetRegistry } from "./types.js"

/** The hints that every place may name. */
const HINTS = ["repos", "paths", "hosts", "keywords"] as const

/** The hints that only a tool call answers to: tool calls select usage manuals, and nothing else. */
const CALL_HINTS = ["commands", "mcpServers"] as const

/** One place of the playbook that may hold hints. */
interface HintPlace {
  /** The place as a refusal names it. */
  readonly name: string
  readonly match: unknown
  readonly ofManual?: boolean
}

/** A hint that cannot be used as it stands: its place, and what is wrong with it. */
export interface WrongHint {
  readonly id: string
  readonly cause: string
}

/** Whether a value is a name: a text that is not empty. */
function isName(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== ""
}

/** The names of a hint; a hint that is not a list has none. */
export function namesOfHint(hint: unknown): readonly string[] {
  return Array.isArray(hint) ? hint.filter(isName) : []
}

/** Every hint of the playbook that cannot be used as it stands. */
export function wrongHintsOf(registry: TargetRegistry | undefined): WrongHint[] {
  return placesOf(registry).flatMap(({ name, match, ofManual }) => {
    if (match === undefined) return []
    if (!match || typeof match !== "object" || Array.isArray(match)) {
      return [{ id: name, cause: `The match of ${name} must be an object.` }]
    }
    const hints = match as Record<string, unknown>
    return [...HINTS, ...CALL_HINTS].flatMap((hint) => {
      const cause = hints[hint] === undefined ? undefined : refusalOfHint(hint, hints[hint], name, ofManual)
      return cause ? [{ id: `${name}: ${hint}`, cause }] : []
    })
  })
}

function placesOf(registry: TargetRegistry | undefined): HintPlace[] {
  const handbooks = Object.entries(registry?.targets ?? {}).flatMap(([id, spec]): HintPlace[] => {
    const handbook = `the project handbook "${id}"`
    return [
      { name: handbook, match: spec?.match },
      { name: `the develop scope of ${handbook}`, match: spec?.scopes?.develop?.match },
      { name: `the use scope of ${handbook}`, match: spec?.scopes?.use?.match, ofManual: true },
    ]
  })
  const domains = Object.entries(registry?.domains ?? {}).map(([id, spec]) => ({ name: `the domain "${id}"`, match: spec?.match }))
  return [...handbooks, ...domains]
}

function refusalOfHint(hint: string, value: unknown, place: string, ofManual = false): string | undefined {
  if (!ofManual && (CALL_HINTS as readonly string[]).includes(hint)) {
    return (
      `Only the use scope of a project may name commands or mcpServers in its match, because tool calls select usage manuals. ` +
      `The match of ${place} names ${hint}. The way out: move them to scopes.use.match.`
    )
  }
  if (Array.isArray(value) && value.every(isName)) return undefined
  return `The ${hint} in the match of ${place} must be a list of names, for example "${hint}": ["name"].`
}
