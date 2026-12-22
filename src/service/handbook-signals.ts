import { existsSync, readFileSync, statSync } from "node:fs"
import { basename, dirname, isAbsolute, join, resolve } from "node:path"
import { scoreDeterministicTargets } from "../classifier/identify.js"
import type {
  ExtractedTargetSignals,
  TargetIdentificationResult,
  TargetRegistry,
  TargetSpec,
} from "../targets/types.js"

/** Tool names that write or edit files (read-only tools never switch project handbooks). */
export const WRITING_TOOL_NAMES = new Set([
  "write",
  "edit",
  "patch",
  "apply_patch",
  "write_file",
  "edit_file",
  "write_to_file",
  "replace_file_content",
  "multi_replace_file_content",
  "notebookedit",
])

/** Tool names that execute shell commands (matched only against explicit host signals). */
export const SHELL_TOOL_NAMES = new Set([
  "bash",
  "shell",
  "run_command",
  "execute_command",
  "terminal",
])

export function isWritingTool(tool: string | undefined): boolean {
  const name = tool?.trim().toLowerCase()
  return Boolean(name && WRITING_TOOL_NAMES.has(name))
}

export function isShellTool(tool: string | undefined): boolean {
  const name = tool?.trim().toLowerCase()
  return Boolean(name && SHELL_TOOL_NAMES.has(name))
}

/** Read the nearest enclosing git repository identity (root depth, basename, and remote URL). */
function nearestGitRepo(startDir: string): { readonly hint: string; readonly depth: number } | undefined {
  let cur = startDir
  for (let i = 0; i < 8; i++) {
    const gitPath = join(cur, ".git")
    if (existsSync(gitPath)) {
      const depth = cur.replace(/\\/g, "/").split("/").filter(Boolean).length
      try {
        const st = statSync(gitPath)
        if (st.isDirectory()) {
          const cfg = join(gitPath, "config")
          const url = existsSync(cfg) ? readFileSync(cfg, "utf8").match(/^\s*url\s*=\s*(.+)$/m)?.[1]?.trim() : undefined
          return { hint: url ? `${basename(cur)} ${url}` : basename(cur), depth }
        }
        if (st.isFile()) {
          const gitdirMatch = readFileSync(gitPath, "utf8").match(/^gitdir:\s*(.+)$/m)
          const gitdir = gitdirMatch ? resolve(cur, gitdirMatch[1].trim()) : undefined
          const cfg = gitdir && existsSync(join(gitdir, "..", "..", "config"))
            ? join(gitdir, "..", "..", "config")
            : gitdir && existsSync(join(gitdir, "config"))
              ? join(gitdir, "config")
              : undefined
          const url = cfg ? readFileSync(cfg, "utf8").match(/^\s*url\s*=\s*(.+)$/m)?.[1]?.trim() : undefined
          return { hint: [basename(cur), gitdir, url].filter(Boolean).join(" "), depth }
        }
      } catch {
        return { hint: basename(cur), depth }
      }
    }
    const parent = dirname(cur)
    if (parent === cur) break
    cur = parent
  }
  return undefined
}

export function nearestGitRepoHint(startDir: string): string | undefined {
  return nearestGitRepo(startDir)?.hint
}

/** Resolve the effective repository hint for a file path, preferring deepest nested git repo or repo segment. */
export function effectiveRepoForPath(
  filePath: string,
  cwd: string | undefined,
  fallbackRepo: string | undefined,
  signals: Map<string, ExtractedTargetSignals>,
): string | undefined {
  const absPath = isAbsolute(filePath) ? filePath : cwd ? resolve(cwd, filePath) : undefined
  let gitRepo: { readonly hint: string; readonly depth: number } | undefined
  if (absPath) {
    let dir = dirname(absPath)
    for (let i = 0; i < 4 && !existsSync(dir); i++) {
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
    if (existsSync(dir)) gitRepo = nearestGitRepo(dir)
  }

  const scanPath = absPath ?? filePath
  const segments = scanPath.replace(/\\/g, "/").split("/").filter(Boolean)
  const dirSegments = segments.length > 1 ? segments.slice(0, -1) : segments
  for (let i = dirSegments.length - 1; i >= 0; i--) {
    const seg = dirSegments[i].toLowerCase()
    for (const sig of signals.values()) {
      if (sig.repos.some((hint) => seg.includes(hint.toLowerCase()))) {
        const segDepth = i + 1
        if (!gitRepo || segDepth > gitRepo.depth) return dirSegments[i]
        return gitRepo.hint
      }
    }
  }
  return gitRepo?.hint ?? fallbackRepo
}

/** Match a shell command strictly against target `hosts` hints (ignoring paths/keywords). */
export function hostOnlyWinner(
  command: string,
  signals: Map<string, ExtractedTargetSignals>,
): TargetIdentificationResult | undefined {
  const hostSignals = new Map<string, ExtractedTargetSignals>()
  for (const [id, sig] of signals) {
    if (sig.hosts.length > 0) hostSignals.set(id, { id, repos: [], paths: [], hosts: sig.hosts, keywords: [] })
  }
  return scoreDeterministicTargets({ text: command }, hostSignals).winner
}

function hasDevelopScope(spec: TargetSpec | undefined): boolean {
  if (!spec) return false
  return Boolean(spec.scopes?.develop || spec.rules || spec.skills?.length || spec.match || spec.conditionalInstructions?.length)
}

/** Resolve a claimed rattorney task's `project` field from contract state against develop targets. */
export function resolveTaskProject(
  contractState: unknown,
  registry: TargetRegistry,
  signals: Map<string, ExtractedTargetSignals>,
  cwdRepo: string | undefined,
): TargetIdentificationResult | undefined {
  if (!contractState || typeof contractState !== "object") return undefined
  const raw = contractState as { taskProject?: unknown; project?: unknown; task?: { project?: unknown } }
  const candidate = [raw.taskProject, raw.project, raw.task?.project].find(
    (v): v is string => typeof v === "string" && v.trim().length > 0,
  )?.trim()
  if (!candidate || !hasDevelopScope(registry.targets?.[candidate])) return undefined
  const declaresRepos = (signals.get(candidate)?.repos.length ?? 0) > 0
  let handbooks: string[] = [candidate]
  if (!declaresRepos && cwdRepo) {
    const repoWinner = scoreDeterministicTargets({ repo: cwdRepo }, signals).winner
    if (repoWinner && !handbooks.includes(repoWinner.target)) handbooks = [repoWinner.target, candidate]
  }
  return {
    target: handbooks[0],
    handbooks,
    layer: "deterministic",
    confidence: 0.95,
    phrase: `${candidate} task`.slice(0, 35).toLowerCase(),
    reason: `active task project (${candidate})`,
  }
}

export function firstNonCwdPath(paths: readonly string[] | undefined, cwd: string | undefined): string | undefined {
  if (!paths?.length) return undefined
  const normCwd = cwd?.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()
  return paths.find((p) => p.trim() && p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() !== normCwd)?.trim()
}
