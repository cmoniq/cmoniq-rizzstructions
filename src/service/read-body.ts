import type { IncomingMessage } from "node:http"

/**
 * The body of a request of the service.
 *
 * A request of a program is small: the body is read as text, and a body that is larger than
 * the largest one the service takes stops the request.
 */

/** The largest body the service reads — a request of a program is small. */
const MAX_BODY = 1024 * 1024

/** The body of a request, read as text. */
export function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    request.on("data", (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(new Error("the body of the request is too large"))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
    request.on("error", reject)
  })
}
