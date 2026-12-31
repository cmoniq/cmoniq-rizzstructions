/**
 * The client of the model access of the machine.
 *
 * The call goes to the gateway - squirrelevant - which forwards it to quotapus. The
 * gateway holds the context of every call and the key of the subscription stays with
 * quotapus: a tool names itself in the request (a label, not a secret) and names the
 * purpose of the call; quotapus decides which model answers and adds the key.
 *
 * The rules of this binding:
 *
 * - no key is read, sent or logged here: the request carries no authorization header
 * - every failure is one answer: the reason names what went wrong, so that the caller
 *   can fail open and say why
 * - the address of the gateway is not written into this project: the harness names it
 *   in the environment - without it the service asks for nothing and the deterministic
 *   layers decide. There is no second address: a call that goes around the gateway
 *   would carry a context that the gateway never saw
 */

import { connectTo } from "@cmoniq/cmoniq-logging"

/** The name that rizzstructions gives itself in a call to quotapus: a label, not a secret. */
export const RIZZSTRUCTIONS_TOOL = "rizzstructions"

/** Default model requested by rizzstructions for session scope identification. */
export const DEFAULT_CLASSIFY_MODEL = "minimax-m3.1-flash"

/** The route of quotapus that answers a request of a model. */
const COMPLETIONS_ROUTE = "/v1/chat/completions"

/** The seconds a call to quotapus may take before it is given up. */
const DEFAULT_TIMEOUT_SECONDS = 120

/** What quotapus answered: the text of the answer, or the reason why there is none. */
export type QuotapusAnswer = { ok: true; content: string } | { ok: false; reason: string }

/** What a call to the model access needs. */
export interface AskQuotapusOptions {
  /** The address of the gateway that forwards the call to quotapus. */
  endpoint: string
  /** The name of the caller tool: a label, not a secret. */
  tool: string
  /** The allowed model requested directly from quotapus (SRQ-QTP-001). */
  model: string
  /** The question of the caller. */
  prompt: string
  /** The seconds the call may take. */
  timeoutSeconds?: number
  /** The fetch of the caller, for a test that does not want a server. */
  fetchImpl?: typeof fetch
}

/**
 * The address of the model access of the machine, or undefined when nothing names it.
 *
 * The wiring of the host names the address first, the environment second. The
 * environment is the way of the harness: it names the gateway, and every call of the
 * machine goes through it.
 */
export function modelEndpointOf(
  options: { modelEndpoint?: string } = {},
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const named = options.modelEndpoint?.trim() || env.SQUIRRELEVANT_ENDPOINT?.trim()
  if (!named) return undefined
  return named.replace(/\/+$/, "")
}

/**
 * The body of an answer of quotapus, when it is JSON.
 *
 * A body that is not JSON is no answer: the caller gets the reason of a broken answer
 * instead of an exception.
 */
async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return undefined
  }
}

/**
 * The text of the answer of quotapus, when the answer follows the protocol.
 *
 * The protocol is the one of OpenAI: the text is in the first choice. An answer that
 * carries no text is no answer, and the reason names the broken protocol.
 */
function readAnswer(body: unknown): QuotapusAnswer {
  const content = (body as { choices?: Array<{ message?: { content?: unknown } }> } | undefined)?.choices?.[0]
    ?.message?.content
  if (typeof content !== "string" || !content.trim()) {
    return { ok: false, reason: "the answer of quotapus follows no protocol" }
  }
  return { ok: true, content }
}

/**
 * The reason of a failure of quotapus, in the words of the caller.
 *
 * The kinds are the ones of quotapus: a reached limit, a provider that cannot be
 * reached, a refused key, an answer that follows no protocol and a refused request.
 * The time of the reset is named when quotapus names it.
 */
function reasonOfFailure(body: unknown): string {
  const failure = (body as { error?: { kind?: unknown; resetAt?: unknown } } | undefined)?.error
  const kind = typeof failure?.kind === "string" ? failure.kind : ""
  switch (kind) {
    case "limit_reached": {
      const resetAt = typeof failure?.resetAt === "string" ? failure.resetAt : ""
      return resetAt
        ? `the subscription limit is reached (it resets at ${resetAt})`
        : "the subscription limit is reached"
    }
    case "upstream_unreachable":
      return "quotapus cannot reach the model provider"
    case "upstream_refused":
      return "the model provider refused the key of quotapus"
    case "bad_upstream_answer":
      return "the answer of the model provider follows no protocol"
    case "refused":
      return "quotapus refused the request"
    default:
      return kind ? `quotapus answered with ${kind}` : "quotapus answered with an unknown failure"
  }
}

/**
 * Ask the model access of the machine for an answer, and name the reason when there is none.
 *
 * Every failure of quotapus and every failure of the way to it become one answer with a
 * reason: the caller fails open and logs the reason, so that the reason of a missing
 * answer is never a mystery.
 */
export async function askQuotapus(options: AskQuotapusOptions): Promise<QuotapusAnswer> {
  const timeoutSeconds = options.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS
  const doFetch = options.fetchImpl ?? fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutSeconds * 1000)
  try {
    connectTo(options.endpoint, "http", ["squirrelevant", "quotapus"])
    const response = await doFetch(`${options.endpoint.replace(/\/+$/, "")}${COMPLETIONS_ROUTE}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        caller: options.tool,
        model: options.model,
        messages: [{ role: "user", content: options.prompt }],
        temperature: 0,
      }),
      signal: controller.signal,
    })
    const body = await readJson(response)
    if (response.ok) return readAnswer(body)
    return { ok: false, reason: reasonOfFailure(body) }
  } catch (err) {
    if (controller.signal.aborted) {
      return {
        ok: false,
        reason: `the call to the model gateway took longer than ${timeoutSeconds} seconds`,
      }
    }
    return { ok: false, reason: "the model gateway cannot be reached" }
  } finally {
    clearTimeout(timer)
  }
}
