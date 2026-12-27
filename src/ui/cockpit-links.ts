import {
  cmoniqToolsPath,
  createCmoniqUiDiscoveryCache,
  setCmoniqToolUi,
  validateToolUiUrl,
  type CmoniqAvailableUisResult,
} from "@cmoniq/cmoniq-config"

/** Tool key of rizzstructions in `~/.config/cmoniq/cmoniq-tools.json`. */
export const RIZZSTRUCTIONS_TOOL_KEY = "rizzstructions"

/** Default loopback port used by `rizzstructions-ui.service`. */
export const DEFAULT_RIZZSTRUCTIONS_UI_PORT = 4174

/** Display label registered for Rizzstructions Studio in `cmoniq-tools.json`. */
export const RIZZSTRUCTIONS_UI_LABEL = "Rizzstructions Studio"

/** Health route registered for Rizzstructions Studio in `cmoniq-tools.json`. */
export const RIZZSTRUCTIONS_UI_HEALTH_PATH = "/healthz"

/** Create a short-TTL live discovery cache probing sibling cockpits in `cmoniq-tools.json`. */
export function createRizzstructionsCockpitDiscovery(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl?: typeof fetch,
): { discover(force?: boolean): Promise<CmoniqAvailableUisResult>; invalidate(): void } {
  return createCmoniqUiDiscoveryCache({
    excludeTool: RIZZSTRUCTIONS_TOOL_KEY,
    env,
    ...(fetchImpl ? { fetchImpl } : {}),
  })
}

/** Register or update `tools.rizzstructions.{uiUrl,uiLabel,uiHealthPath}` in `cmoniq-tools.json`. */
export function registerRizzstructionsUiUrl(
  url: string,
  env: NodeJS.ProcessEnv = process.env,
): { readonly path: string; readonly uiUrl: string } {
  const validated = validateToolUiUrl(url, "rizzstructions uiUrl")
  if (!validated) {
    throw new Error(`REFUSED: invalid rizzstructions uiUrl "${url}".`)
  }
  const path = cmoniqToolsPath(env)
  setCmoniqToolUi(path, RIZZSTRUCTIONS_TOOL_KEY, {
    uiUrl: validated,
    uiLabel: RIZZSTRUCTIONS_UI_LABEL,
    uiHealthPath: RIZZSTRUCTIONS_UI_HEALTH_PATH,
    package: "@cmoniq/cmoniq-rizzstructions",
  })
  return { path, uiUrl: validated }
}
