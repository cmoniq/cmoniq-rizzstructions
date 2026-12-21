import { readFileSync } from "node:fs"
import { outputForMatching } from "./core/matched-output.js"
import { CLI_REFUSED } from "./logging/events.js"
import { reportWarning } from "./logging/output.js"

/**
 * The facts of the JSON payload that a host pipes into the hook command.
 *
 * A payload that is not JSON is no reason to block a tool call: the facts are empty, the
 * evaluation finds nothing, and the exit code stays `0`.
 */

/** The facts a JSON hook payload carries on stdin. */
export interface StdinHookFacts {
  readonly tool?: string
  readonly path?: string
  readonly command?: string
  readonly output?: string
  readonly prompt?: string
  readonly cwd?: string
}

const STDIN_TOOL_KEYS = ["tool_name", "toolName", "tool", "name"] as const
const STDIN_PATH_KEYS = [
  "TargetFile",
  "targetFile",
  "target_file",
  "AbsolutePath",
  "absolutePath",
  "FilePath",
  "filePath",
  "file_path",
  "path",
] as const
const STDIN_COMMAND_KEYS = ["CommandLine", "commandLine", "command", "Command"] as const
const STDIN_OUTPUT_KEYS = ["result", "output"] as const
const STDIN_PROMPT_KEYS = ["lastUserInput", "prompt", "text", "user_prompt", "userPrompt", "message"] as const

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

function readStringField(source: Record<string, unknown> | undefined, keys: readonly string[]): string | undefined {
  if (!source) return undefined
  for (const key of keys) {
    const value = source[key]
    if (typeof value === "string" && value.trim()) return value
  }
  return undefined
}

/**
 * The output of the command of a hook payload.
 *
 * The hosts name it differently: Antigravity puts it in `result`, Claude Code in `tool_response`.
 * Only the tail of it is carried - the cap is named in `core/matched-output.ts`.
 */
function readStdinOutput(root: Record<string, unknown>, toolCall: Record<string, unknown> | undefined): string {
  const direct = readStringField(toolCall, ["result"]) ?? readStringField(root, STDIN_OUTPUT_KEYS)
  if (direct !== undefined) return outputForMatching(direct)
  const response = asRecord(root.tool_response)
  const text = readStringField(response, ["stdout", "text", "content"])
  return text ? outputForMatching(text) : ""
}

/**
 * The facts of the JSON payload piped into the hook command.
 *
 * The payload names the tool, the path, the command, the output of the command, the prompt and
 * the working directory of the session - in the spelling of the host that sent it.
 */
export function readStdinFacts(): StdinHookFacts {
  let raw = ""
  try {
    if (process.stdin.isTTY) return {}
    raw = readFileSync(0, "utf8")
  } catch {
    return {}
  }
  if (!raw.trim()) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    // The run goes on anyway: the facts are empty and the evaluation finds nothing. The
    // verdict is a warning, because the exit code of the run stays 0.
    reportWarning(
      "WARNING: the hook payload is not JSON — no conditional instruction was evaluated.\n" +
        `  The payload was: ${raw.slice(0, 200)}\n` +
        "  The way out: send the payload of the hook as JSON on the standard input.",
      CLI_REFUSED,
      error instanceof Error ? { err: error } : {},
    )
    return {}
  }
  const root = asRecord(parsed)
  if (!root) return {}
  const toolCall = asRecord(root.toolCall)
  const args = asRecord(toolCall?.args) ?? asRecord(root.tool_input)
  const workspacePaths = Array.isArray(root.workspacePaths) ? root.workspacePaths : []
  const tool = readStringField(toolCall, ["name"]) ?? readStringField(root, STDIN_TOOL_KEYS)
  const path = readStringField(args, STDIN_PATH_KEYS) ?? readStringField(root, STDIN_PATH_KEYS)
  const command = readStringField(args, STDIN_COMMAND_KEYS) ?? readStringField(root, STDIN_COMMAND_KEYS)
  const output = readStdinOutput(root, toolCall)
  const prompt = readStringField(root, STDIN_PROMPT_KEYS)
  const cwd =
    readStringField(args, ["Cwd", "cwd"]) ??
    readStringField(root, ["cwd"]) ??
    (typeof workspacePaths[0] === "string" ? workspacePaths[0] : undefined)
  return {
    ...(tool ? { tool } : {}),
    ...(path ? { path } : {}),
    ...(command ? { command } : {}),
    ...(output ? { output } : {}),
    ...(prompt ? { prompt } : {}),
    ...(cwd ? { cwd } : {}),
  }
}
