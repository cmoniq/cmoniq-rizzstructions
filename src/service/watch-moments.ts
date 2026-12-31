import type { ServiceMomentRecord } from "./protocol.js"

/**
 * Streams live session moments from `GET /moments?follow=true` over Server-Sent Events.
 *
 * Keeps one long-lived connection open instead of polling on a timer, pushing new moments
 * immediately as the service records them and returning the latest cursor when the stream ends.
 */
export async function streamServiceMoments(input: {
  readonly url: string
  readonly program: string
  readonly after: number
  readonly headers: Record<string, string>
  readonly signal?: AbortSignal
  readonly onMoment: (moment: ServiceMomentRecord, cursor: number) => void | Promise<void>
}): Promise<number> {
  const query = `program=${encodeURIComponent(input.program)}&after=${encodeURIComponent(String(input.after))}&follow=true`
  // connection: outside — the service of rizzstructions itself
  const response = await fetch(`${input.url}/moments?${query}`, {
    method: "GET",
    headers: { accept: "text/event-stream", ...input.headers },
    ...(input.signal ? { signal: input.signal } : {}),
  })
  if (!response.ok || !response.body) return input.after

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let cursor = input.after
  let buffer = ""
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const frames = buffer.split("\n\n")
      buffer = frames.pop() ?? ""
      for (const frame of frames) {
        const dataLine = frame.split("\n").find((line) => line.startsWith("data:"))
        if (!dataLine) continue
        const payload = JSON.parse(dataLine.slice("data:".length).trim()) as {
          readonly moment?: ServiceMomentRecord
          readonly cursor?: number
        }
        if (typeof payload.cursor === "number") cursor = payload.cursor
        if (payload.moment) await input.onMoment(payload.moment, cursor)
      }
    }
  } finally {
    reader.releaseLock()
  }
  return cursor
}
