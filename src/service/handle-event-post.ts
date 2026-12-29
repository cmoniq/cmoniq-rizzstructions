import type { IncomingMessage, ServerResponse } from "node:http"
import type { ServiceAnswer, ServiceEventRequest } from "./protocol.js"
import { readBody } from "./read-body.js"
import { openRequestOutcome, type RequestOutcome } from "./request-outcome.js"
import type { ServiceSessions } from "./sessions.js"

/** Callbacks shared by `POST /event` and the rest of the service HTTP handler. */
export interface EventPostDeps {
  readonly sessions: ServiceSessions
  readonly isEventRequest: (value: unknown) => value is ServiceEventRequest
  readonly withSessionContext: <T>(program: string, session: string, fn: () => T) => T
  readonly send: (response: ServerResponse, status: number, body: ServiceAnswer | Record<string, unknown>) => void
  readonly answer: (
    outcome: RequestOutcome,
    response: ServerResponse,
    status: number,
    body: ServiceAnswer | Record<string, unknown>,
  ) => void
  readonly refuse: (
    outcome: RequestOutcome,
    response: ServerResponse,
    status: number,
    kind: string,
    message: string,
  ) => void
}

/**
 * Handles `POST /event` while emitting exactly one outcome line per request:
 * - Requests with moments emit `rizzstructions.event.answered` carrying both SRQ-RIZ-064 fields
 *   and HTTP (`method`, `route`, `status`) fields, suppressing the duplicate `request.answered` line.
 * - Requests with zero moments, refusals, or errors emit one `rizzstructions.request.*` line.
 */
export async function handleEventPostRequest(
  request: IncomingMessage,
  response: ServerResponse,
  deps: EventPostDeps,
): Promise<void> {
  let outcome: RequestOutcome | undefined
  const requestOutcome = (): RequestOutcome => {
    outcome ??= openRequestOutcome("POST", "/event")
    return outcome
  }
  try {
    const raw = await readBody(request)
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      deps.refuse(requestOutcome(), response, 400, "bad-request", "the body of the request is not JSON")
      return
    }
    if (!deps.isEventRequest(body)) {
      deps.refuse(
        requestOutcome(),
        response,
        400,
        "bad-request",
        "a moment needs the program, the session and the moments that happened.\n" +
          "The way out: send the program, the session and the moments in the body of the request.",
      )
      return
    }
    let written = 0
    const eventAnswer = await deps.withSessionContext(body.program, body.session, () =>
      deps.sessions.evaluate(body, {
        method: "POST",
        route: "/event",
        status: 200,
        onWritten: (count) => {
          written = count
        },
      }),
    )
    if (written > 0) {
      deps.send(response, 200, eventAnswer)
      return
    }
    deps.withSessionContext(body.program, body.session, () => {
      deps.answer(requestOutcome(), response, 200, eventAnswer)
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const failed = requestOutcome()
    failed.set({ status: 400 })
    failed.end("failed", {
      level: "ERROR",
      message: `ERROR: ${message}`,
      ...(error instanceof Error ? { err: error } : {}),
    })
    deps.send(response, 400, { ok: false, error: { kind: "bad-request", message } })
  }
}
