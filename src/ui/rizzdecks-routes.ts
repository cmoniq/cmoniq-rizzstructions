/**
 * HTTP route handlers for the Rizzdecks workbench endpoints in `rizzstructions studio`.
 *
 * Kept separate from `server.ts` so the server stays lean and below the line budget while
 * preserving the existing `GET /api/rizzdecks` report shape (`SRQ-RIZ-081`, `SRQ-RIZ-082`).
 */
import type { ServerResponse } from "node:http"
import { buildRizzdeckReport } from "../rizzplays/rizzdeck-report.js"
import { countDeliveries } from "../service/delivery-counts.js"
import {
  listStudioRizzdecks,
  previewStudioRizzdeck,
  saveStudioRizzdeck,
  type RizzdeckDiscoveryOptions,
  type RizzdeckDraftPayload,
} from "./rizzdecks-store.js"

export interface RizzdecksRouteContext {
  readonly discovery: RizzdeckDiscoveryOptions
  readonly historyDir: string
  readonly viewOnly: boolean
  readonly sendJson: (res: ServerResponse, status: number, payload: unknown) => void
  readonly readJsonBody: () => Promise<unknown>
}

/** Handle `GET /api/rizzdecks`, `POST /api/rizzdecks/preview`, and `POST /api/rizzdecks/save`. */
export async function handleRizzdecksRoute(
  method: string,
  urlPath: string,
  res: ServerResponse,
  ctx: RizzdecksRouteContext,
): Promise<boolean> {
  if (method === "GET" && urlPath === "/api/rizzdecks") {
    try {
      const tools = buildRizzdeckReport(ctx.discovery.env, await countDeliveries(ctx.historyDir))
      const decks = listStudioRizzdecks(ctx.discovery)
      ctx.sendJson(res, 200, { tools, decks, viewOnly: ctx.viewOnly })
    } catch (err) {
      ctx.sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (method === "POST" && urlPath === "/api/rizzdecks/preview") {
    try {
      const body = (await ctx.readJsonBody()) as RizzdeckDraftPayload
      const result = previewStudioRizzdeck(ctx.discovery, body)
      ctx.sendJson(res, result.ok ? 200 : 400, result)
    } catch (err) {
      ctx.sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (method === "POST" && urlPath === "/api/rizzdecks/save") {
    try {
      const body = (await ctx.readJsonBody()) as { decks?: readonly RizzdeckDraftPayload[] } & Partial<RizzdeckDraftPayload>
      const items: readonly RizzdeckDraftPayload[] = Array.isArray(body.decks)
        ? body.decks
        : body.id
          ? [body as RizzdeckDraftPayload]
          : []
      if (!items.length) {
        ctx.sendJson(res, 400, { ok: false, error: "Provide at least one rizzdeck payload to save." })
        return true
      }
      const results = items.map((item) => saveStudioRizzdeck(ctx.discovery, item))
      const failed = results.find((r) => !r.ok)
      if (failed) {
        ctx.sendJson(res, 400, { ok: false, error: failed.error, results })
        return true
      }
      ctx.sendJson(res, 200, { ok: true, results })
    } catch (err) {
      ctx.sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  return false
}
