import type { IncomingMessage, ServerResponse } from "node:http"
import type { ServiceAnswer, ServiceHandoffReport } from "./protocol.js"
import { readBody } from "./read-body.js"
import { openRequestOutcome, type RequestOutcome } from "./request-outcome.js"
import type { ServiceSessions } from "./sessions.js"

/** Callbacks shared by `POST /handoff` and the rest of the service HTTP handler. */
export interface HandoffPostDeps {
  readonly sessions: ServiceSessions
  readonly isHandoffReport: (value: unknown) => value is ServiceHandoffReport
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

/** Handles `POST /handoff`, reconciling per-event IDE handoff outcomes idempotently. */
export async function handleHandoffPostRequest(
  request: IncomingMessage,
  response: ServerResponse,
  deps: HandoffPostDeps,
): Promise<void> {
  using outcome = openRequestOutcome("POST", "/handoff")
  try {
    const raw = await readBody(request)
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      deps.refuse(outcome, response, 400, "bad-request", "the body of the request is not JSON")
      return
    }
    if (!deps.isHandoffReport(body)) {
      deps.refuse(
        outcome,
        response,
        400,
        "bad-request",
        "a handoff report needs the program, the session, the eventId and a positive integer epoch.\n" +
          "The way out: send program, session, eventId, epoch and observable action statuses in the body of the request.",
      )
      return
    }
    const handoffAnswer = await deps.withSessionContext(body.program, body.session, () =>
      deps.sessions.commitHandoff(body),
    )
    deps.withSessionContext(body.program, body.session, () => {
      deps.answer(outcome, response, 200, handoffAnswer)
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    outcome.set({ status: 400 })
    outcome.end("failed", {
      level: "ERROR",
      message: `ERROR: ${message}`,
      ...(error instanceof Error ? { err: error } : {}),
    })
    deps.send(response, 400, { ok: false, error: { kind: "bad-request", message } })
  }
}
