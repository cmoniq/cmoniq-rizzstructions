import { createLogger, type Logger, type LoggerOptions } from "@cmoniq/cmoniq-logging"

/** The name of rizzstructions in the archive and in the names of the events. */
const PROGRAM_NAME = "rizzstructions"

/**
 * The helpers of rizzstructions that write for it.
 *
 * The logger names the place that logged; a line that a helper of rizzstructions writes would
 * name the helper instead of the command that caused it.
 */
const OUTPUT_HELPERS = [new URL("./output.js", import.meta.url).href]

/**
 * A logger of rizzstructions: its own archive, one verdict per line on the console.
 *
 * The console carries the verdicts of the refusals, the archive carries the steps of the run.
 * The prefix of the console is off: a refusal of rizzstructions carries its own verdict, and
 * two verdicts on one line tell the reader nothing.
 */
export function createRizzstructionsLogger(options: LoggerOptions = {}): Logger {
  return createLogger({
    name: PROGRAM_NAME,
    consolePrefix: false,
    color: "never",
    consoleLevel: "INFO",
    callerSkipPaths: OUTPUT_HELPERS,
    ...options,
  })
}

let current: Logger | undefined

/** The logger of this run; a run without one gets one. */
export function getLogger(): Logger {
  current ??= createRizzstructionsLogger()
  return current
}

/**
 * The logger of this run, when there is one.
 *
 * A host that mounts rizzstructions brings its own logger or none at all: the adapter of a
 * host has to work in a host that has no logger of its own, and it must not make one.
 */
export function optionalLogger(): Logger | undefined {
  return current
}

/** The logger that the next run uses. */
export function setLogger(logger: Logger | undefined): void {
  current = logger
}

/** Closes the logger of this run with the code the run ended with. */
export function closeLogger(exitCode?: number): void {
  current?.close(exitCode)
  current = undefined
}
