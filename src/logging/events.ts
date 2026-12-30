/**
 * The names of the steps of rizzstructions.
 *
 * The family names a step `<program>.<subject>.<outcome>`; the names below are the steps a
 * person or a monitor has to find again in the archive of a run. The outcome lines carry
 * their own name — the library writes `<program>.<subject>.<outcome>` — so the names here
 * are the steps that are not outcome lines.
 */

/** The refusal of the command line: a word that rizzstructions does not know. */
export const CLI_REFUSED = "rizzstructions.cli.refused"

/** The failure of the command line: something broke that was not expected. */
export const CLI_FAILED = "rizzstructions.cli.failed"

/** The install of rizzstructions on the machine. */
export const LIFECYCLE_INIT = "rizzstructions.init.done"

/** The check of the installation of rizzstructions. */
export const LIFECYCLE_DOCTOR = "rizzstructions.doctor.done"

/** The update of rizzstructions on the machine. */
export const LIFECYCLE_UPDATE = "rizzstructions.update.done"

/** The removal of rizzstructions from the machine. */
export const LIFECYCLE_UNINSTALL = "rizzstructions.uninstall.done"

/** The catalogue of the starter packs. */
export const LIFECYCLE_PACKS = "rizzstructions.packs.done"

/** The adoption of the skills of a tool: rizzstructions takes them over. */
export const TOOLS_ADOPTED = "rizzstructions.tools.adopted"

/** The unadoption of the skills of a tool: the tool writes them itself again. */
export const TOOLS_UNADOPTED = "rizzstructions.tools.unadopted"

/** The list of the compiled rizzplays of the governed tools. */
export const RIZZPLAYS_LISTED = "rizzstructions.rizzplays.listed"

/** The rizzplay of a tool that was shown. */
export const RIZZPLAYS_SHOWN = "rizzstructions.rizzplays.shown"

/** The start of the service of the machine. */
export const SERVICE_STARTED = "rizzstructions.service.started"

/** A used text could not be added to the collection of used texts. */
export const USED_TEXT_NOT_KEPT = "rizzstructions.used_text.not_kept"

/** Git could not read the last commits of a project. */
export const COMMITS_NOT_READ = "rizzstructions.commits.not_read"

/** The end of the service of the machine. */
export const SERVICE_STOPPED = "rizzstructions.service.stopped"

/** The start of a run of the command line: what the run was asked to do. */
export const RUN_STARTED = "rizzstructions.run.started"

/** The subject of the outcome line of a session event — the library writes the outcome. */
export const EVENT_SUBJECT = "event"

/** The subject of the outcome line of a request of the service — the library writes the outcome. */
export const REQUEST_SUBJECT = "request"

/** The subject of the outcome line of a call of the service — the library writes the outcome. */
export const CALL_SUBJECT = "call"

/** The subject of the outcome line of a client that asks the service — the outcome is written. */
export const ASK_SUBJECT = "ask"
