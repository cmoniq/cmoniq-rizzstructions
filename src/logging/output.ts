import {
  correlationKeysFromEnv,
  currentContext,
  newTraceId,
  outgoingHeaders,
  sanitizeTraceId,
  withContext,
  type LogFields,
  type Logger,
  type W3cHeaders,
} from "@cmoniq/cmoniq-logging"
import { CLI_FAILED, RUN_STARTED } from "./events.js"
import { closeLogger, getLogger } from "./logger.js"

/**
 * The output of rizzstructions: the result on the standard output, the verdicts on the error
 * output.
 *
 * A step that refuses writes its line once and hands the refusal to the entry point; the
 * entry point answers with an exit code and writes no second line.
 */

/** The result of a command, on the standard output. */
export function printResult(text: string): void {
  getLogger().cprint("INFO", text)
}

/** The refusal of a step: the verdict, the cause and the event of the step. */
export function reportRefusal(message: string, event: string, fields: LogFields = {}): void {
  getLogger().error(message, { event, ...fields })
}

/** A note of a step, without a verdict. */
export function reportNote(message: string, event: string, fields: LogFields = {}): void {
  getLogger().info(message, { event, ...fields })
}

/**
 * A warning of a step: the run goes on anyway.
 *
 * A warning carries the verdict `WARNING:` and is logged at WARN, so that it agrees with the
 * exit code of the run: a run that goes on exits with 0.
 */
export function reportWarning(message: string, event: string, fields: LogFields = {}): void {
  getLogger().warn(message, { event, ...fields })
}

/**
 * The start of a run: what the run was asked to do.
 *
 * The library writes the end of the run when the logger closes; the start is the program's
 * own, so that the archive of a run that goes well tells what the run did — a run that
 * writes nothing else leaves no archive at all.
 */
export function reportRunStart(command: string, fields: LogFields = {}): void {
  getLogger().info(`the run starts: ${command}`, { event: RUN_STARTED, command, ...fields })
}

/**
 * The end of a run: the process ends with the exit code of the run once the whole output is written.
 *
 * A pipe takes only the first part of a long output at once. The rest waits in this process until
 * the reader goes on, and `process.exit` would drop it.
 */
export async function exitAfterOutput(code: number): Promise<void> {
  const errors = await Promise.all([process.stdout, process.stderr].map(waitForWrites))
  // A reader that has left early wants no more output, so the run has not failed.
  const failure = errors.find((error) => error && error.code !== "EPIPE")
  if (failure) reportRefusal(`ERROR: the output could not be written: ${failure.message}`, CLI_FAILED)
  const exitCode = failure ? 1 : code
  // The logger closes with the exit code of the run, so that the end line of the run
  // carries it: a run that ends without an exit code says `exit_code=missing`.
  closeLogger(exitCode)
  process.exit(exitCode)
}

/** Waits for the open writes of a stream and answers with the error that stopped them. */
function waitForWrites(stream: NodeJS.WriteStream): Promise<NodeJS.ErrnoException | null | undefined> {
  // Without a listener, Node ends the process with a stack trace before the answer is read.
  stream.on("error", () => {})
  return new Promise((resolve) => stream.write("", resolve))
}

/**
 * The headers that carry the trace of this run to the service.
 *
 * The trace travels in the `traceparent` and the keys of the session in the `baggage`, so
 * that the lines of the service carry the trace of the caller without requiring the client
 * to open an archive file of its own.
 */
export function traceHeaders(logger: Logger | undefined, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const keys = correlationKeysFromEnv(env)
  const traceId = logger?.traceId ?? currentContext().cmon_trace ?? sanitizeTraceId(env.cmon_trace) ?? newTraceId()
  const headers = withContext({ cmon_trace: traceId, ...keys }, () => outgoingHeaders())
  return definedHeaders(headers)
}

/** The headers of a request without the ones that carry no value. */
export function definedHeaders(headers: W3cHeaders): Record<string, string> {
  const defined: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (typeof value === "string") defined[name] = value
  }
  return defined
}

/**
 * The log of the steps of a delivery.
 *
 * A step that goes well is a note; a step that could not be done is a warning.
 */
export type StepLog = Pick<Logger, "info" | "warn">
