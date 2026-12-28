import { buildToolUiLink, type ToolUiLink } from "@cmoniq/cmoniq-config"
import { RIZZSTRUCTIONS_TOOL_KEY } from "./cockpit-links.js"

/**
 * Build a direct loopback IDE-pane `uiLink` pointing to Rizzstructions Studio
 * (optionally deep-linked to a live context session), or `undefined` when
 * `rizzstructions` has no registered enabled `uiUrl` in `cmoniq-tools.json`.
 */
export function buildRizzstructionsDiagnosticUiLink(
  sessionId?: string,
  env: NodeJS.ProcessEnv = process.env,
): ToolUiLink | undefined {
  const trimmed = sessionId?.trim()
  return buildToolUiLink(
    RIZZSTRUCTIONS_TOOL_KEY,
    trimmed
      ? {
          hash: { session: trimmed },
          label: `Inspect session ${trimmed} in Rizzstructions Studio`,
          moment: "live-context-diagnostic",
        }
      : {
          label: "Open Rizzstructions Studio",
          moment: "live-context-diagnostic",
        },
    { env, embed: "pane" },
  )
}
