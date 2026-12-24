import { readAbilityCatalogWithProfiles, runFocusWork } from "@cmoniq/cmoniq-ide-adapter"
import { isCmoniqToolEnabled } from "../service/cmoniq-tools.js"

/**
 * The implementation behind the tool that names the work of a session.
 *
 * The CLI and the MCP server of rizzstructions both call this one function: the CLI is the
 * implementation behind the tool, and the MCP server is the surface the agent calls. One
 * implementation, two faces - a focus that is set through one face is the focus of the session.
 */

/** What the caller of the focus names. */
export interface FocusRequest {
  /** The session the focus belongs to. */
  readonly session: string
  /** Optional named focus profile from the ability catalog. */
  readonly profile?: string
  /** The abilities the work of the session needs. */
  readonly abilities?: readonly string[]
  /** Explicit opt-out for trivial edits needing no optional craft domain or skill. */
  readonly none?: boolean
  /** The ids of the requests the work serves now. */
  readonly requests?: readonly string[]
}

/** The answer of the focus. */
export interface FocusAnswer {
  /** Whether the focus was set. */
  readonly ok: boolean
  /** What the caller reads. */
  readonly text: string
}

/**
 * Set the focus of the session.
 *
 * The names are checked against the catalog of the machine: a name that does not exist is
 * refused, and the answer names the abilities that do exist.
 */
export function setFocusOfSession(
  request: FocusRequest,
  env: NodeJS.ProcessEnv = process.env,
): FocusAnswer {
  if (isCmoniqToolEnabled("rattorney", env)) {
    // rattorney serves the focus through its own MCP server: exactly one host owns it.
    return {
      ok: false,
      text:
        "rattorney is registered on this machine: it serves the focus through its own MCP server. " +
        "The CLI of rizzstructions refuses to set the focus while rattorney is there.",
    }
  }
  const catalog = readAbilityCatalogWithProfiles(env)
  const outcome = runFocusWork(
    {
      ...(request.profile !== undefined ? { profile: request.profile } : {}),
      ...(request.abilities !== undefined ? { abilities: request.abilities } : {}),
      ...(request.none !== undefined ? { none: request.none } : {}),
      requests: request.requests,
    },
    {
      session: request.session,
      env,
      ...(catalog ? { validAbilities: catalog.abilities, focusProfiles: catalog.focusProfiles } : {}),
    },
  )
  return { ok: outcome.ok, text: outcome.text }
}
