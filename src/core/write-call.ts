/**
 * The tool calls that write a file.
 *
 * The refusal of a write without a focus holds for every call that changes a file. ide-adapter
 * names the tools that do and judges the commands, so every tool gives the same answer.
 */

import {
  commandWrites,
  isWritingTool,
  shellCommandWrites,
  shellWords,
  takeRedirections,
  unwrapInvocation,
} from "@cmoniq/cmoniq-ide-adapter"

/** Whether the call writes a file or runs a program that may write one. */
export function callWritesFile(tool: string | undefined, command: string | undefined): boolean {
  if (isWritingTool(tool)) return true
  if (!command) return false
  return shellCommandWrites(command, (commands) => commands.every((one) => namesFocus(one) || !commandWrites(one)))
}

/** Whether a command only names the focus: a refusal of `rizzstructions focus` would leave no way out. */
function namesFocus(command: string): boolean {
  const taken = takeRedirections(command)
  if (!taken || taken.targets.some((target) => target !== "/dev/null")) return false
  const invocation = unwrapInvocation(shellWords(taken.command))
  return invocation?.name === "rizzstructions" && invocation.args[0] === "focus"
}
