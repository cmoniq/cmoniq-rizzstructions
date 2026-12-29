import type { ServerResponse } from "node:http"
import { corsHeaders } from "./history-routes.js"
import type { ServiceSessions } from "./sessions.js"

/**
 * Serves `GET /moments?follow=true` as an SSE stream and registers a teardown callback so
 * `service.close()` terminates open streams promptly without hanging.
 */
export function openMomentStream(input: {
  readonly response: ServerResponse
  readonly sessions: ServiceSessions
  readonly program: string
  readonly after: number
  readonly activeStreams: Set<() => void>
}): void {
  const { response, sessions, program, activeStreams } = input
  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
    ...corsHeaders(),
  })
  response.flushHeaders()

  let sentCursor = Math.max(0, input.after)
  const write = (moment: unknown, cursor: number): void => {
    if (cursor <= sentCursor || response.writableEnded || response.destroyed) return
    sentCursor = cursor
    response.write(`id: ${cursor}\ndata: ${JSON.stringify({ moment, cursor })}\n\n`)
  }

  const existing = sessions.momentsOf(program, sentCursor)
  const startCursor = existing.cursor - existing.moments.length
  for (let i = 0; i < existing.moments.length; i += 1) {
    write(existing.moments[i], startCursor + i + 1)
  }

  let closedStream = false
  const unsubscribe = sessions.subscribeMoments(program, (moment, cursor) => write(moment, cursor))
  const stop = (): void => {
    if (closedStream) return
    closedStream = true
    activeStreams.delete(stop)
    unsubscribe()
    if (!response.writableEnded) response.end()
  }
  activeStreams.add(stop)
  response.on("close", stop)
  response.on("error", stop)
}
