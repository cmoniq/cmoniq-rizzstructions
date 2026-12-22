/**
 * Self-skill delivery for rizzstructions' own bundled rizzdeck via `@cmoniq/cmoniq-rizzler`.
 */
import {
  checkToolSkills,
  createPushFunction,
  installToolSkills,
  removeToolSkills,
  type ToolInstallInput,
  type ToolInstallReport,
  type ToolRemoveReport,
} from "@cmoniq/cmoniq-rizzler"
import { rizzstructionsDeckFolder, TOOL_NAME } from "./tools-registration.js"

/** Exported rizzplay push callback invoked by `refreshRizzplays` for `tools.rizzstructions`. */
export const pushRizzstructionsRizzplay = createPushFunction(TOOL_NAME)

/** Deliver rizzstructions' own bundled skills/rizzplay through rizzler. */
export function installRizzstructionsSkills(
  env: NodeJS.ProcessEnv = process.env,
  ides?: ToolInstallInput["ides"],
): ToolInstallReport | undefined {
  const deckFolder = rizzstructionsDeckFolder()
  if (deckFolder === undefined) return undefined
  return installToolSkills({
    tool: TOOL_NAME,
    deckFolder,
    env,
    ...(ides === undefined ? {} : { ides }),
  })
}

/** Refresh rizzstructions' own skills only when drift is detected (leaves up-to-date files untouched). */
export function syncRizzstructionsSkills(
  env: NodeJS.ProcessEnv = process.env,
): ToolInstallReport | undefined {
  const deckFolder = rizzstructionsDeckFolder()
  if (deckFolder === undefined) return undefined
  const status = checkToolSkills({ tool: TOOL_NAME, deckFolder, env })
  if (status.upToDate) return undefined
  return installToolSkills({ tool: TOOL_NAME, deckFolder, env })
}

/** Remove rizzstructions' own recorded skills and rizzplay through rizzler. */
export function removeRizzstructionsSkills(
  env: NodeJS.ProcessEnv = process.env,
): ToolRemoveReport {
  return removeToolSkills({ tool: TOOL_NAME, env })
}
