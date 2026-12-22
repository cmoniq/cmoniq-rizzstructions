/**
 * The events the delivery of the project handbooks answers.
 *
 * The prompt and tool calls forward work signals to the persistent rizzstructions service;
 * the context hook renders the change-only status line and any switch announcement.
 */

import { handbookPlainNames } from "./join.js"
import { normalizeTargetScopes } from "./registry.js"
import type { HandbookContext } from "./handbook-context.js"
import type { HandbookDomains } from "./handbook-domains.js"
import type { HandbookIdentification } from "./handbook-identification.js"
import type { HandbookScopes } from "./handbook-scopes.js"
import type { HandbookStatus } from "./handbook-status.js"
import type { ProjectHandbooksEvent } from "./handbook-types.js"

/** What the events need from the delivery. */
export interface HandbookEventDeps {
  /** What the badge and the watcher show. */
  readonly status: HandbookStatus
  /** The usage manuals of the session. */
  readonly scopes: HandbookScopes
  /** The craft domains of the session. */
  readonly domains: HandbookDomains
  /** The identification of the work of the session. */
  readonly identification: HandbookIdentification
}

function firstString(...values: readonly unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return ""
}

function extractToolDetails(event: ProjectHandbooksEvent): { readonly path: string; readonly command: string } {
  const input = event.input as Record<string, unknown> | undefined
  const path = firstString(
    event.path,
    input?.filePath,
    input?.path,
    input?.file_path,
    input?.TargetFile,
    input?.AbsolutePath,
    input?.Path,
  )
  const command = firstString(event.command, input?.command, input?.CommandLine)
  return { path, command }
}

export function createHandbookEvents(ctx: HandbookContext, deps: HandbookEventDeps) {
  const { options, registry, sessions } = ctx
  const { status, scopes, domains, identification } = deps

  const handlePrompt = async (event: ProjectHandbooksEvent): Promise<void> => {
    const current = sessions.state(event.sessionID)
    const text = event.prompt ?? ""
    const hadPriorPrompt = current.lastPrompt.length > 0
    current.lastPrompt = text
    // The first request names the session topic; only later turns enter the rolling recent-work digest.
    if (hadPriorPrompt) {
      current.digest.push(`user: ${text.slice(0, 160)}`)
      if (current.digest.length > 20) current.digest.shift()
    }

    const switchedLine = await identification.resolveForPrompt(event.sessionID, current, text)
    if (switchedLine) current.pendingSwitchLine = switchedLine

    // Overlays (`use` scopes) and craft domains join or fall away for the work at hand.
    await scopes.applyMatchedUseScopes(event.sessionID)
    await domains.applyMatchedDomains(event.sessionID)
  }

  const handleContext = async (event: ProjectHandbooksEvent): Promise<string[]> => {
    const current = sessions.state(event.sessionID)
    const spoken: string[] = []

    if (current.restored) {
      current.restored = false
      await scopes.loadUseScopes(event.sessionID)
      await domains.loadDomains(event.sessionID)
      await status.publishTargetState(event.sessionID, current)
    }

    await scopes.applyMatchedUseScopes(event.sessionID)
    await domains.applyMatchedDomains(event.sessionID)

    if (current.pendingSwitchLine) {
      spoken.push(current.pendingSwitchLine)
      current.pendingSwitchLine = undefined
    }

    const names = handbookPlainNames(current.handbooks)
    const lines = [
      names
        ? `Project handbook loaded: ${names}.`
        : "No project handbook is loaded - only the global rules are in place.",
    ]
    if (current.useTargets.size > 0) {
      const used = [...current.useTargets].map((id) => {
        const spec = registry.targets?.[id]
        const name = spec ? normalizeTargetScopes(spec).use?.name : undefined
        return name ? `${id}/${name}` : id
      })
      lines.push(`Usage manuals: ${used.join(", ")}.`)
    }
    if (current.unmatched) {
      lines.push(
        "No project handbook was identified for this session - only the global rules are in place. Ask the user which project handbook the work belongs to.",
      )
    }
    const base = lines.join(" ")
    if (base !== current.lastStatus) {
      current.lastStatus = base
      spoken.push(base)
    }
    options.publishInjection?.(event.sessionID, "project-handbooks", "loaded", base, current.handbooks.join(","))

    return spoken
  }

  const handleToolBefore = async (event: ProjectHandbooksEvent): Promise<void> => {
    const current = sessions.state(event.sessionID)
    const { path, command } = extractToolDetails(event)
    const detail = command || path
    if (!detail) return

    current.digest.push(`${event.tool}: ${detail.slice(0, 160)}`)
    if (current.digest.length > 20) current.digest.shift()

    if (path) {
      current.recentPaths.push(path)
      if (current.recentPaths.length > 12) current.recentPaths.shift()
    }

    if (!event.tool) return
    const switchedLine = await identification.resolveForTool(event.sessionID, current, {
      tool: event.tool,
      ...(path ? { path } : {}),
      ...(command ? { command } : {}),
    })
    if (switchedLine) current.pendingSwitchLine = switchedLine
  }

  return { handlePrompt, handleContext, handleToolBefore }
}
