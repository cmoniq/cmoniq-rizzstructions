import { createLogger, currentContext, type LogFields, type Logger, type LoggerOptions } from "@cmoniq/cmoniq-logging"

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

/**
 * Runs one log write against a logger without eagerly creating archives on startup or
 * pinning a warm hook daemon's process-wide logger to a single session archive.
 *
 * - Explicit `logger` or `logDir`: writes through that target directly.
 * - Active `cmon_session` context (SRQ-CLG-015): opens the session's shared archive for this
 *   write and closes immediately so parallel sessions in one daemon never mix archives.
 * - Existing process logger (`optionalLogger()`): reuses it when no session override applies.
 * - Standalone fallback (e.g. failure outside a session): creates and closes a run archive.
 */
export function withScopedLogger<T>(
  options: { readonly logger?: Logger; readonly logDir?: string; readonly env?: NodeJS.ProcessEnv },
  write: (logger: Logger) => T,
): T {
  if (options.logger) return write(options.logger)
  const sessionKey = currentContext().cmon_session
  if (!options.logDir && !sessionKey && current) return write(current)
  const scoped = createRizzstructionsLogger({
    console: false,
    ...(options.logDir ? { logDir: options.logDir } : {}),
    ...(options.env ? { env: options.env } : {}),
  })
  try {
    return write(scoped)
  } finally {
    scoped.close(0)
  }
}

/**
 * Minimal logging handle for hook tools (`project-handbooks`) that defers file creation until
 * an entry is actually logged and routes session-scoped entries into the active `cmon_session`
 * archive instead of creating one timestamped archive per hook process.
 */
export interface ScopedStepLogger {
  info(message: string, fields?: LogFields): void
  warn(message: string, fields?: LogFields): void
  error(message: string | Error, fields?: LogFields): void
}

export function createScopedStepLogger(options: {
  readonly logDir?: string
  readonly env?: NodeJS.ProcessEnv
}): ScopedStepLogger {
  let explicitDirLogger: Logger | undefined
  const run = (fn: (logger: Logger) => void): void => {
    if (options.logDir) {
      explicitDirLogger ??= createRizzstructionsLogger({
        logDir: options.logDir,
        ...(options.env ? { env: options.env } : {}),
      })
      fn(explicitDirLogger)
      return
    }
    withScopedLogger({ env: options.env }, fn)
  }
  return {
    info: (message, fields) => run((logger) => logger.info(message, fields)),
    warn: (message, fields) => run((logger) => logger.warn(message, fields)),
    error: (message, fields) => run((logger) => logger.error(message, fields)),
  }
}
