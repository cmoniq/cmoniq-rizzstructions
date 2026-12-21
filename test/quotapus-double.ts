/**
 * The double of quotapus: a server that answers like quotapus, without a model.
 *
 * The tests need a quotapus that answers, that fails and that records what it was
 * asked. The double runs over real HTTP, so a test proves the protocol of the call and
 * not only the shape of a stub.
 *
 * The double never holds a key: it records the header of the authorization when the
 * caller sends one, so that a test can prove that no key is sent.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { after } from "node:test"

/** The doubles that the tests of this file started. */
const started: FakeQuotapus[] = []

/**
 * Stop every double when the file is done.
 *
 * The double holds a port of the loopback interface: a test that leaves it open would
 * keep the process of the file alive. The hook lives here, so that a test file pays no
 * line for the cleanup of the double.
 */
after(async () => {
  for (const fake of started) await fake.stop()
})

/** What a request to the double carried. */
export interface RecordedRequest {
  /** The route of the request. */
  path: string
  /** The caller label of the request. */
  caller?: string
  /** The model requested from quotapus. */
  model?: string
  /** The question of the caller. */
  prompt?: string
  /** The header of the authorization, when the caller sent one. */
  authorization?: string
}

/** The failure the double answers with. */
export interface QuotedFailure {
  /** The kind of the failure, as quotapus names it. */
  kind: string
  /** The message of the failure. */
  message?: string
  /** The time of the reset, when the failure names one. */
  resetAt?: string
}

/** The answer of the double when nothing else is said. */
const DEFAULT_ANSWER = '{"target":"general","confidence":0.9}'

/** The status that a kind of failure carries in the protocol of quotapus. */
function statusOfFailure(kind: string): number {
  if (kind === "limit_reached") return 429
  if (kind === "refused") return 400
  return 502
}

/** A quotapus of the tests: it answers, it fails and it records what it was asked. */
export class FakeQuotapus {
  /** The requests that the double has received. */
  readonly requests: RecordedRequest[] = []

  private readonly server: Server
  private text: string
  private failure?: QuotedFailure

  private constructor(text: string) {
    this.text = text
    this.server = createServer((request, response) => {
      void this.respond(request, response)
    })
  }

  /**
   * Start the double on a free port of the loopback interface.
   *
   * The port is free: the double must not take the port of a quotapus that runs.
   */
  static async start(text: string = DEFAULT_ANSWER): Promise<FakeQuotapus> {
    const fake = new FakeQuotapus(text)
    await new Promise<void>((resolve) => fake.server.listen(0, "127.0.0.1", resolve))
    started.push(fake)
    return fake
  }

  /** The address of the double. */
  get address(): string {
    const address = this.server.address()
    if (!address || typeof address === "string") {
      throw new Error("the double of quotapus does not listen")
    }
    return `http://127.0.0.1:${(address as AddressInfo).port}`
  }

  /** Answer with the given text from now on. */
  answer(text: string): void {
    this.text = text
    this.failure = undefined
  }

  /** Answer with the given failure from now on. */
  fail(failure: QuotedFailure): void {
    this.failure = failure
  }

  /** Stop the double and release its port. */
  async stop(): Promise<void> {
    this.server.closeAllConnections()
    await new Promise<void>((resolve) => this.server.close(() => resolve()))
  }

  /** Record the request and answer it the way quotapus answers. */
  private async respond(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    let body: {
      caller?: string
      tool?: string
      model?: string
      messages?: Array<{ content?: string }>
    } = {}
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"))
    } catch {
      body = {}
    }
    this.requests.push({
      path: request.url ?? "",
      caller: body.caller ?? body.tool,
      model: body.model,
      prompt: body.messages?.[0]?.content,
      authorization: request.headers.authorization,
    })
    if (this.failure) {
      response.writeHead(statusOfFailure(this.failure.kind), { "content-type": "application/json" })
      response.end(
        JSON.stringify({
          error: {
            kind: this.failure.kind,
            message: this.failure.message ?? "the answer of quotapus is a failure",
            ...(this.failure.resetAt ? { resetAt: this.failure.resetAt } : {}),
          },
        }),
      )
      return
    }
    response.writeHead(200, { "content-type": "application/json" })
    response.end(
      JSON.stringify({
        id: "chatcmpl-fake",
        object: "chat.completion",
        choices: [
          { index: 0, message: { role: "assistant", content: this.text }, finish_reason: "stop" },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
      }),
    )
  }
}
