import { cmoniqToolsPath, readCmoniqUiUrls } from "@cmoniq/cmoniq-config"
import { randomBytes } from "node:crypto"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { extractAllTargetSignals, readTargetRegistry } from "../targets/registry.js"
import { saveTargetRegistry } from "../targets/save-registry.js"
import type { TargetRegistry } from "../targets/types.js"
import { governedPrompts } from "../rizzplays/governed-prompts.js"
import { createRizzstructionsCockpitDiscovery } from "./cockpit-links.js"
import { readBrandLockupSvg, readBrandMarkSvg, readSiblingBrandLockupSvg } from "./brand-mark.js"
import { handleRizzdecksRoute } from "./rizzdecks-routes.js"
import { renderStudioHtml } from "./page.js"
import { resolveScopes } from "../targets/scopes.js"
import { governedSaveRefusal } from "./governed-save.js"
import { listStudioSkills, writeStudioSkillFiles, type StudioSkillFile } from "./skills.js"
import { previewSessionSkills } from "./skills-preview.js"
import {
  historyDirOf,
  offlineFollow,
  offlineSteps,
  offlineSummaries,
  proxyToService,
  serviceUrlOf,
} from "./session-proxy.js"

export interface StartUiServerOptions {
  readonly configDir: string
  /** Port to listen on (0 = ephemeral free port). */
  readonly port?: number
  /** Loopback host (always defaults to 127.0.0.1). */
  readonly host?: string
  /**
   * The studio shows the rules and changes nothing.
   *
   * The mode is switched on explicitly: a studio that is read-only by accident is a
   * studio nobody can work with, and a studio that is writable by accident is a studio
   * that changes the rules of the agent behind the user's back. In the mode the server
   * refuses every request that changes something, and the page offers no way to change
   * anything.
   */
  readonly viewOnly?: boolean
  /**
   * The environment the studio finds the service of the machine in.
   *
   * The studio reads the injections of the machine through the service; the address of the
   * service and the files of its history are named by the environment. The environment of
   * the process is the one it uses when nobody names another.
   */
  readonly env?: NodeJS.ProcessEnv
  /** The directory the records of the sessions live in, when the studio reads them itself. */
  readonly historyDir?: string
  /** Optional custom fetch used when probing sibling cockpits on `GET /api/cockpits`. */
  readonly probeFetch?: typeof fetch
  /** Optional explicit directories scanned for tool rizzdecks (overrides workspace auto-scan). */
  readonly rizzdeckRoots?: readonly string[]
  /** Optional explicit `cmoniq-brands` directory used when editing verified pairings. */
  readonly brandsDir?: string
}

export interface RunningUiServer {
  readonly url: string
  readonly port: number
  readonly token: string
  readonly closed: Promise<void>
  close(): Promise<void>
}


function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let raw = ""
    req.on("data", (chunk) => {
      raw += chunk.toString("utf8")
      if (raw.length > 2 * 1024 * 1024) reject(new Error("Request body too large"))
    })
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {})
      } catch (err) {
        reject(err)
      }
    })
    req.on("error", reject)
  })
}

function readSiblingCockpits(env: NodeJS.ProcessEnv): Readonly<Record<string, string>> {
  try {
    return readCmoniqUiUrls(cmoniqToolsPath(env))
  } catch {
    return {}
  }
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" })
  res.end(JSON.stringify(payload))
}

/**
 * The requests that change something.
 *
 * Three of them do: the one that writes the registry the agent reads, the one that
 * writes the bodies of the skills, and the one that writes edited rizzdecks. Everything
 * else the studio answers is a computation - it reads and it calculates, and the world
 * stays as it was.
 */
const CHANGING_REQUESTS = new Set(["/api/save", "/api/skill-files", "/api/rizzdecks/save"])

/**
 * Start the loopback-only `rizzstructions ui` local web studio server.
 * Writes edited `targets.json` atomically and touches OpenCode plugins for hot reload.
 */
export async function startRizzstructionsUiServer(options: StartUiServerOptions): Promise<RunningUiServer> {
  const host = options.host ?? "127.0.0.1"
  const port = options.port ?? 0
  const csrfNonce = randomBytes(24).toString("hex")
  const targetsPath = join(options.configDir, "targets.json")
  const viewOnly = options.viewOnly === true
  const env = options.env ?? process.env
  const historyDir = options.historyDir ?? historyDirOf({ env })
  const cockpitDiscovery = createRizzstructionsCockpitDiscovery(env, options.probeFetch)
  const rizzdeckDiscovery = {
    configDir: options.configDir,
    env,
    ...(options.rizzdeckRoots !== undefined ? { rizzdeckRoots: options.rizzdeckRoots } : {}),
    ...(options.brandsDir !== undefined ? { brandsDir: options.brandsDir } : {}),
  }

  const server = createServer(async (req, res) => {
    const method = req.method ?? "GET"
    const urlPath = (req.url ?? "/").split("?")[0]

    // The health of the studio answers without reading the registry: a probe of a
    // container must not depend on the file it edits.
    if (method === "GET" && urlPath === "/healthz") {
      sendJson(res, 200, { ok: true, service: "rizzstructions" })
      return
    }

    if (method === "GET" && urlPath === "/api/cockpits") {
      const query = new URL(req.url ?? "/api/cockpits", "http://127.0.0.1").searchParams
      const forceRefresh = query.get("refresh") === "1"
      const live = await cockpitDiscovery.discover(forceRefresh)
      sendJson(res, 200, {
        available: live.available,
        checkedAt: live.checkedAt,
        cockpits: readSiblingCockpits(env),
      })
      return
    }

    if (method === "GET" && urlPath === "/rizzstructions.svg") {
      res.writeHead(200, { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "no-store" })
      res.end(readBrandMarkSvg())
      return
    }

    if (method === "GET" && (urlPath === "/lockup-dark.svg" || urlPath === "/lockup-light.svg")) {
      const theme = urlPath === "/lockup-light.svg" ? "light" : "dark"
      res.writeHead(200, { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "no-store" })
      res.end(readBrandLockupSvg(theme))
      return
    }

    const brandLockupMatch =
      method === "GET" ? /^\/brands\/lockup-([a-z0-9-]+)-(dark|light)\.svg$/.exec(urlPath) : null
    if (brandLockupMatch) {
      const svg = readSiblingBrandLockupSvg(brandLockupMatch[1]!, brandLockupMatch[2] as "dark" | "light")
      if (svg) {
        res.writeHead(200, { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "no-store" })
        res.end(svg)
        return
      }
      sendJson(res, 404, { error: "Brand lockup not found" })
      return
    }

    // The browser asks for the icon of the page on its own. An answer without content
    // keeps the console of the studio free of an error that the page never caused.
    if (method === "GET" && urlPath === "/favicon.ico") {
      res.writeHead(204)
      res.end()
      return
    }

    if (method === "GET" && urlPath === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" })
      // The view-only studio shows the editing tabs as plain text, and the server renders
      // that text: the page of this mode holds no control at all.
      const query = new URL(req.url ?? "/", "http://127.0.0.1").searchParams
      const embedPane = query.get("embed") === "pane"
      const registry = viewOnly ? readTargetRegistry(options.configDir) ?? {} : undefined
      const skills = viewOnly ? listStudioSkills(options.configDir, registry ?? {}) : undefined
      const cockpits = readSiblingCockpits(env)
      res.end(renderStudioHtml(csrfNonce, targetsPath, { viewOnly, registry, skills, cockpits, embedPane }))
      return
    }

    if (method === "GET" && urlPath === "/api/state") {
      const registry = readTargetRegistry(options.configDir) ?? { general: { alwaysSkills: [], reminders: [] }, targets: {} }
      const signalsMap = extractAllTargetSignals(registry, options.configDir)
      const signals: Record<string, unknown> = {}
      for (const [id, sig] of signalsMap) signals[id] = sig
      // The prompts of the rizzplays belong to the tools that govern them: the studio shows
      // them with their badge and writes none of them.
      const governed = governedPrompts(env).map((prompt) => ({
        id: prompt.id,
        tool: prompt.tool,
        kind: prompt.kind,
        label: prompt.label,
        forms: prompt.forms,
      }))
      sendJson(res, 200, { configPath: targetsPath, registry, signals, viewOnly, governed })
      return
    }

    if (method === "GET" && urlPath === "/api/skills") {
      const registry = readTargetRegistry(options.configDir) ?? { general: { alwaysSkills: [], reminders: [] }, targets: {} }
      sendJson(res, 200, { skills: listStudioSkills(options.configDir, registry) })
      return
    }

    if (method === "GET" && urlPath === "/api/rizzdecks") {
      await handleRizzdecksRoute(method, urlPath, res, {
        discovery: rizzdeckDiscovery,
        historyDir,
        viewOnly,
        sendJson,
        readJsonBody: () => readJsonBody(req),
      })
      return
    }

    // The telemetry of the machine: the sessions and their steps. The studio is a window to
    // the service of the machine; when that service is not running, the records it left on
    // the disk answer instead — a view of a session that is gone must not go dark.
    if (method === "GET" && (urlPath === "/api/sessions" || urlPath === "/api/steps")) {
      const service = serviceUrlOf(env)
      if (service) {
        const proxied = await proxyToService(new URL(req.url ?? urlPath, service), req, res)
        if (proxied) return
      }
      const query = new URL(req.url ?? "/", "http://localhost").searchParams
      const after = Number(query.get("after") ?? "0")
      if (urlPath === "/api/sessions") {
        sendJson(res, 200, offlineSummaries({ env, historyDir }))
        return
      }
      const stepQuery = {
        ...(query.get("program") ? { program: query.get("program") as string } : {}),
        ...(query.get("session") ? { session: query.get("session") as string } : {}),
        ...(Number.isFinite(after) ? { after } : {}),
        includeText: query.get("includeText") === "true",
      }
      // A browser that follows a session speaks the stream of events; the answer of the
      // studio has to speak it too, or the browser refuses the answer.
      if (query.get("follow") === "true") {
        offlineFollow(stepQuery, res, { env, historyDir })
        return
      }
      sendJson(res, 200, offlineSteps(stepQuery, { env, historyDir }))
      return
    }

    // All mutating / compute POST endpoints require the per-launch CSRF token.
    if (method === "POST") {
      // The view-only studio refuses every request that changes something. The
      // refusal does not wait for the token: a request that changes something is
      // refused whatever it carries, and the studio keeps the rules it shows.
      if (viewOnly && CHANGING_REQUESTS.has(urlPath)) {
        sendJson(res, 403, { ok: false, error: "The studio is in view-only mode: it changes nothing." })
        return
      }

      if (req.headers["x-csrf-token"] !== csrfNonce) {
        sendJson(res, 403, { ok: false, error: "Invalid CSRF token." })
        return
      }

      if (urlPath === "/api/test-target") {
        try {
          const body = (await readJsonBody(req)) as { registry?: TargetRegistry; text?: string; paths?: string[]; repo?: string }
          const registry = body.registry ?? readTargetRegistry(options.configDir) ?? {}
          const scopes = resolveScopes(registry, options.configDir, {
            text: body.text ?? "",
            paths: body.paths ?? [],
            repo: body.repo,
          })
          sendJson(res, 200, {
            handbooks: scopes.handbooks,
            competitors: scopes.competitors,
            useTargets: scopes.useTargets,
            domains: scopes.domains,
            scores: scopes.scores,
          })
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) })
        }
        return
      }

      if (urlPath === "/api/skills/preview") {
        try {
          const body = (await readJsonBody(req)) as { registry?: TargetRegistry; text?: string; paths?: string[]; repo?: string }
          const registry = body.registry ?? readTargetRegistry(options.configDir) ?? {}
          const preview = previewSessionSkills(options.configDir, registry, {
            text: body.text ?? "",
            paths: body.paths ?? [],
            repo: body.repo,
          })
          sendJson(res, 200, preview)
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) })
        }
        return
      }

      if (urlPath === "/api/skill-files") {
        try {
          const body = (await readJsonBody(req)) as { files?: StudioSkillFile[] }
          if (!Array.isArray(body.files)) {
            sendJson(res, 400, { ok: false, error: "files must be an array." })
            return
          }
          const result = writeStudioSkillFiles(options.configDir, body.files)
          sendJson(res, 200, { ok: true, ...result })
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
        }
        return
      }

      if (urlPath === "/api/rizzdecks/preview" || urlPath === "/api/rizzdecks/save") {
        await handleRizzdecksRoute(method, urlPath, res, {
          discovery: rizzdeckDiscovery,
          historyDir,
          viewOnly,
          sendJson,
          readJsonBody: () => readJsonBody(req),
        })
        return
      }

      if (urlPath === "/api/save") {
        try {
          const body = (await readJsonBody(req)) as { registry?: unknown; governed?: unknown }
          // The prompts of a rizzplay belong to the tools that govern them: a save that
          // writes one of them is refused, and the refusal names the tool that owns it.
          const refusal = governedSaveRefusal(body, env)
          if (refusal) {
            sendJson(res, 400, { ok: false, error: refusal })
            return
          }
          const saved = saveTargetRegistry(options.configDir, body.registry)
          sendJson(res, saved.ok ? 200 : 400, saved)
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
        }
        return
      }
    }

    sendJson(res, 404, { ok: false, error: "Not found" })
  })

  const closed = new Promise<void>((resolve) => {
    server.once("close", () => resolve())
  })

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, host, () => resolve())
  })

  const addr = server.address() as AddressInfo
  const url = `http://${host}:${addr.port}`

  return {
    url,
    port: addr.port,
    token: csrfNonce,
    closed,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        // The streams of the sessions are endless by design: a browser that holds one would
        // keep the studio alive forever, so the studio ends the connections itself.
        server.closeAllConnections()
      }),
  }
}
