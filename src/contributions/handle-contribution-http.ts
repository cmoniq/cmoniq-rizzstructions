/**
 * HTTP route handlers for generic contributions on `POST /state` and `GET /state` (`SRQ-RIZ-109`).
 *
 * Kept separate from `server.ts` so the service router stays small and focused, and every refusal
 * carries the exact structured `{ reason, field, hint }` contract.
 */
import type { ServerResponse } from "node:http"
import type { RequestOutcome } from "../service/request-outcome.js"
import type { ServiceSessions } from "../service/sessions.js"
import type { ContributionValidationFailure } from "./contribution-types.js"

export interface ContributionHttpDeps {
  readonly sessions: ServiceSessions
  readonly withSessionContext: <T>(program: string, session: string, fn: () => T) => T
  readonly send: (response: ServerResponse, status: number, body: Record<string, unknown>) => void
  readonly answer: (
    outcome: RequestOutcome,
    response: ServerResponse,
    status: number,
    body: Record<string, unknown>,
  ) => void
}

function refuseContribution(
  deps: ContributionHttpDeps,
  outcome: RequestOutcome,
  response: ServerResponse,
  failure: ContributionValidationFailure,
): void {
  const actual = failure.actual !== undefined ? ` (actual: ${JSON.stringify(failure.actual)})` : ""
  const message = `${failure.reason} at ${failure.field}${actual}. ${failure.hint}`
  outcome.set({ status: 400 })
  outcome.end("refused", { level: "ERROR", message: `REFUSED: ${message}` })
  deps.send(response, 400, {
    ok: false,
    error: {
      kind: "bad-request",
      reason: failure.reason,
      field: failure.field,
      hint: failure.hint,
      ...(failure.actual !== undefined ? { actual: failure.actual } : {}),
      message,
    },
  })
}

/** Handle `POST /state` when the request body carries a `contribute` envelope. */
export function handleContributionPostRequest(
  body: unknown,
  outcome: RequestOutcome,
  response: ServerResponse,
  deps: ContributionHttpDeps,
): void {
  const result = deps.sessions.publishContribution(body)
  if (!result.ok) {
    refuseContribution(deps, outcome, response, result.failure)
    return
  }
  const req = body as { program?: string; session?: string }
  if (typeof req.program === "string" && typeof req.session === "string" && req.program && req.session) {
    deps.withSessionContext(req.program, req.session, () =>
      deps.answer(outcome, response, 200, { ok: true, status: result.status }),
    )
    return
  }
  deps.answer(outcome, response, 200, { ok: true, status: result.status })
}

/** Handle `GET /state?...&contribution=<owner>/<id>` for session or machine scope. */
export function handleContributionGetRequest(
  query: URLSearchParams,
  outcome: RequestOutcome,
  response: ServerResponse,
  deps: ContributionHttpDeps,
): void {
  const canonicalId = query.get("contribution") ?? ""
  if (!canonicalId || !canonicalId.includes("/")) {
    refuseContribution(deps, outcome, response, {
      reason: "bad-request",
      field: "contribution",
      actual: canonicalId || "<none>",
      hint: "Query contribution with '<owner>/<id>'.",
    })
    return
  }
  if (query.get("scope") === "machine") {
    const status = deps.sessions.contributionStatusOf({ scope: "machine", canonicalId })
    deps.answer(outcome, response, 200, { ok: true, contribution: status })
    return
  }
  const program = query.get("program") ?? ""
  const session = query.get("session") ?? ""
  if (!program || !session) {
    refuseContribution(deps, outcome, response, {
      reason: "bad-request",
      field: !program ? "program" : "session",
      hint: "Query a session contribution with program, session, and contribution=<owner>/<id> (or scope=machine).",
    })
    return
  }
  const status = deps.sessions.contributionStatusOf({ scope: "session", program, session, canonicalId })
  deps.answer(outcome, response, 200, { ok: true, contribution: status })
}
