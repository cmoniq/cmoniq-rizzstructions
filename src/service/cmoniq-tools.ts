/**
 * The registry of the tools of the machine, read through `@cmoniq/cmoniq-config`.
 *
 * The format of the registry and its reader and writer live in the shared library, so every
 * cmoniq tool reads the same file the same way. rizzstructions uses the registry to know
 * which sibling tools take part in a session and which playbook of its own the user keeps.
 *
 * A registry that cannot be read tells nothing about the tools: a standalone install must
 * never inherit another tool's workflow prompts because of a broken file, so the reader of
 * the entry answers "no tool" instead of failing the session. The registration of the tool
 * itself stays strict — a tool that registers itself must not replace a file it does not
 * understand.
 */
import {
  cmoniqToolsPath as sharedCmoniqToolsPath,
  expandTilde,
  readCmoniqToolEntry as sharedReadCmoniqToolEntry,
  readCmoniqToolsRegistry as sharedReadCmoniqToolsRegistry,
  removeCmoniqToolEntry as sharedRemoveCmoniqToolEntry,
  supervisorCommand,
  upsertCmoniqToolEntry as sharedUpsertCmoniqToolEntry,
  type CmoniqServiceVerb,
  type CmoniqToolEntry,
  type CmoniqToolsRegistry,
} from "@cmoniq/cmoniq-config"

/** The registry of the tools of the machine: the version and the entry of every tool. */
export type { CmoniqToolsRegistry }

/** Resolve the path to `cmoniq-tools.json`. */
export function cmoniqToolsPath(env: NodeJS.ProcessEnv = process.env): string {
  return sharedCmoniqToolsPath(env)
}

/**
 * Read the registry of the tools of the machine.
 *
 * A registry that is not readable JSON is an error and not an empty registry: a tool that
 * registers itself must not replace a file it does not understand.
 */
export function readCmoniqToolsRegistry(env: NodeJS.ProcessEnv = process.env): CmoniqToolsRegistry {
  return sharedReadCmoniqToolsRegistry(cmoniqToolsPath(env))
}

/** Write the entry of one tool into the registry, keeping every other tool as it is. */
export function upsertCmoniqToolEntry(
  toolName: string,
  entry: CmoniqToolEntry,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return sharedUpsertCmoniqToolEntry(cmoniqToolsPath(env), toolName, entry)
}

/** Remove the entry of one tool from the registry, keeping every other tool as it is. */
export function removeCmoniqToolEntry(toolName: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return sharedRemoveCmoniqToolEntry(cmoniqToolsPath(env), toolName)
}

/** Read a single tool entry from `cmoniq-tools.json`, or undefined when the registry says nothing about it. */
export function readCmoniqToolEntry(
  toolName: string,
  env: NodeJS.ProcessEnv = process.env,
): CmoniqToolEntry | undefined {
  try {
    return sharedReadCmoniqToolEntry(cmoniqToolsPath(env), toolName)
  } catch {
    // A registry that cannot be read tells nothing about the tools, and a broken file must
    // not make a standalone install inherit the workflow prompts of another tool.
    return undefined
  }
}

/**
 * The command that asks the supervisor of the service of a tool to act on it (SRQ-RZL-015).
 *
 * Nothing when the tool owns its service, or when the registry cannot be read: a broken file must
 * not keep the service of a session from starting.
 */
export function readSupervisorCommand(
  toolName: string,
  verb: CmoniqServiceVerb,
  env: NodeJS.ProcessEnv = process.env,
): readonly string[] | undefined {
  return supervisorCommand(readCmoniqToolEntry(toolName, env)?.serviceOwner ?? { kind: "tool" }, verb)
}

/** Whether a named tool is registered and enabled in `cmoniq-tools.json`. */
export function isCmoniqToolEnabled(toolName: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const entry = readCmoniqToolEntry(toolName, env)
  if (!entry) return false
  return entry.enabled !== false
}

/** Read the configured `playbook` directory for a tool in `cmoniq-tools.json`. */
export function readCmoniqToolPlaybook(
  toolName: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const entry = readCmoniqToolEntry(toolName, env)
  if (!entry || entry.enabled === false) return undefined
  const raw = typeof entry.playbook === "string" ? entry.playbook.trim() : ""
  if (!raw) return undefined
  return expandTilde(raw)
}
