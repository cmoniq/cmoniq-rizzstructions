/**
 * The tool calls that write a file.
 *
 * The refusal of a write without a focus holds for every call that changes a file: the tools
 * that write a file by hand and the commands that change one. The lists are named, so that a
 * reader knows what the rule covers.
 */

/** The tools of the IDEs that write a file. */
export const WRITING_TOOLS: ReadonlySet<string> = new Set([
  "write",
  "edit",
  "patch",
  "multi-edit",
  "multiedit",
  "apply_patch",
  "apply-patch",
  "edit_file",
  "edit-file",
  "write_file",
  "write-file",
  "create_file",
  "create-file",
  "notebook_edit",
  "notebook-edit",
  "str_replace_editor",
  "str-replace-editor",
])

/** The commands that change a file. */
export const WRITING_COMMANDS: ReadonlySet<string> = new Set([
  "rm",
  "rmdir",
  "mv",
  "cp",
  "mkdir",
  "touch",
  "install",
  "chmod",
  "chown",
  "ln",
  "truncate",
  "dd",
  "tee",
  "patch",
  "sed",
])

/** The commands that change the files of a repository. */
export const WRITING_PACKAGE_MANAGERS: ReadonlySet<string> = new Set([
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "pip",
  "pip3",
  "uv",
  "poetry",
  "pipenv",
])

/** The subcommands of git that change the files of a repository. */
export const WRITING_GIT_SUBCOMMANDS: ReadonlySet<string> = new Set([
  "add",
  "apply",
  "checkout",
  "clean",
  "commit",
  "merge",
  "mv",
  "pull",
  "push",
  "rebase",
  "reset",
  "restore",
  "stash",
  "switch",
])

/**
 * Whether the call writes a file.
 *
 * The tool of the call decides when it names a writing tool; the command of the call decides
 * when it names a command that changes a file.
 */
export function callWritesFile(tool: string | undefined, command: string | undefined): boolean {
  if (tool && WRITING_TOOLS.has(tool.trim().toLowerCase())) return true
  if (!command) return false
  for (const part of command.split(/[;&|]+/)) {
    if (writesByCommand(part)) return true
  }
  return false
}

/** Whether the command changes a file. */
function writesByCommand(part: string): boolean {
  const words = part.trim().split(/\s+/).filter((word) => word !== "")
  const first = words.find((word) => !word.includes("=") && !word.startsWith("-")) ?? ""
  const name = first.replace(/^.*\//, "")
  if (!name) return false
  if (WRITING_COMMANDS.has(name)) return true
  if (WRITING_PACKAGE_MANAGERS.has(name)) return true
  if (name === "git") {
    const sub = words.find((word) => !word.startsWith("-") && word !== name && !word.includes("="))
    return sub !== undefined && WRITING_GIT_SUBCOMMANDS.has(sub)
  }
  return false
}
