import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { TargetInstructionSpec, TargetRegistry, TargetScopeSpec } from "../targets/types.js"

/**
 * Advisory check that lists every rizz whose `full` form names concrete CLI commands while its
 * `brief` form names none of them.
 *
 * A brief is what agents work from whenever no message can hold `full`; keeping at least one
 * command from `full` in `brief` ensures the agent can execute the normal case without opening
 * the file first. This check is advisory and never blocks saving or loading a valid playbook.
 */

/** One rizz whose brief omits every command named in its full form. */
export interface BriefCommandGap {
  /** Identifier of the reminder, rule, skill, or conditional instruction. */
  readonly id: string
  /** Playbook location (e.g. `general.reminders[0]`, `skills.use-demo`, `targets.demo.rules`). */
  readonly location: string
  /** Concrete command stems extracted from the full form (deduplicated, in encounter order). */
  readonly commands: readonly string[]
}

/** Wrappers stripped before inspecting the actual command binary. */
const COMMAND_WRAPPERS: ReadonlySet<string> = new Set(["env", "sudo", "timeout", "npx", "command"])

/** Shell builtins and generic plumbing commands ignored when checking brief command coverage. */
const IGNORED_BINARIES: ReadonlySet<string> = new Set([
  "cd",
  "echo",
  "export",
  "set",
  "unset",
  "true",
  "false",
  "local",
  "return",
  "exit",
  "if",
  "then",
  "else",
  "elif",
  "fi",
  "for",
  "do",
  "done",
  "while",
  "until",
  "case",
  "esac",
  "printf",
  "read",
  "cat",
  "ls",
  "mkdir",
  "rm",
  "cp",
  "mv",
  "touch",
  "pwd",
  "sleep",
  "grep",
  "rg",
  "sed",
  "awk",
  "head",
  "tail",
  "wc",
  "sort",
  "uniq",
  "tr",
  "cut",
  "find",
  "xargs",
  "jq",
  "test",
  "[",
  "[[",
  "source",
  ".",
])

/** Recognized CLI binaries matched inside inline backtick spans outside fenced shell blocks. */
const INLINE_COMMAND_BINARIES: ReadonlySet<string> = new Set([
  "rattorney",
  "rizzstructions",
  "rizzler",
  "reqcoon",
  "reqoncile",
  "benchhound",
  "quotapus",
  "squirrelevant",
  "taskybara",
  "wotter",
  "readmeerkat",
  "ide-adapter",
  "tracehound",
  "lockodile",
  "redactor",
  "pigeonhold",
  "converseal",
  "npm",
  "node",
  "git",
  "python3",
  "pytest",
  "bash",
  "docker",
  "systemctl",
  "sops",
  "gh",
  "tea",
  "wrangler",
  "kubectl",
])

const BINARY_WORD = /^[a-z][a-z0-9._-]{1,}$/
const SUBCOMMAND_WORD = /^[a-z][a-z0-9_-]*$/
const SHELL_FENCE_OPEN = /^```(?:bash|sh|shell|zsh)\b/i

/** Extract a normalized command stem (`<bin>` or `<bin> <subcmd>`) from one shell command segment. */
function stemOfSegment(segment: string): string | undefined {
  const words = segment
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0)
  let index = 0
  // Skip leading env assignments (e.g. `FOO=1`) and wrappers (`env`, `sudo`, `npx`).
  while (index < words.length) {
    const word = words[index]
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) {
      index += 1
      continue
    }
    if (COMMAND_WRAPPERS.has(word)) {
      index += 1
      // Skip wrapper flags and timeout duration argument.
      while (index < words.length && words[index].startsWith("-")) index += 1
      if (word === "timeout" && index < words.length && /^\d/.test(words[index])) index += 1
      continue
    }
    break
  }
  const binary = words[index]
  if (!binary || !BINARY_WORD.test(binary) || IGNORED_BINARIES.has(binary)) return undefined

  // Look past simple global flags (e.g. `git -C dir status` or `npm --prefix dir run`) for subcommand.
  let next = index + 1
  if (words[next] && SUBCOMMAND_WORD.test(words[next])) {
    return `${binary} ${words[next]}`
  }
  return binary
}

/** Add a stem once, preserving encounter order. */
function addStem(out: string[], stem: string | undefined): void {
  if (!stem || out.includes(stem)) return
  out.push(stem)
}

/** Extract concrete CLI command stems from a rizz's full markdown text. */
export function extractCommandsFromFullText(fullText: string): string[] {
  const stems: string[] = []
  const lines = fullText.split("\n")
  let inFence = false
  let isShellFence = false

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (trimmed.startsWith("```")) {
      if (!inFence) {
        inFence = true
        isShellFence = SHELL_FENCE_OPEN.test(trimmed)
      } else {
        inFence = false
        isShellFence = false
      }
      continue
    }
    if (inFence) {
      if (!isShellFence || !trimmed || trimmed.startsWith("#")) continue
      const withoutComment = trimmed.replace(/\s+#.*$/, "")
      for (const segment of withoutComment.split(/\s*(?:&&|\|\||;|\|)\s*/)) {
        addStem(stems, stemOfSegment(segment))
      }
      continue
    }
    // Inline backtick spans outside fenced blocks: only match recognized CLI tools with arguments.
    const inlineMatches = rawLine.matchAll(/`([^`\n]+)`/g)
    for (const match of inlineMatches) {
      const inner = match[1].trim()
      const parts = inner.split(/\s+/)
      if (parts.length < 2) continue
      if (!INLINE_COMMAND_BINARIES.has(parts[0])) continue
      addStem(stems, stemOfSegment(inner))
    }
  }
  return stems
}

/** Whether `brief` mentions at least one of the extracted command stems. */
function briefMentionsAnyCommand(brief: string, commands: readonly string[]): boolean {
  const lower = brief.toLowerCase()
  for (const command of commands) {
    const parts = command.toLowerCase().split(" ")
    if (parts.length === 2) {
      const [bin, sub] = parts
      if (lower.includes(`${bin} ${sub}`)) return true
      // Also accept flag-interposed invocation such as `rattorney --json land` or `npm ... test`.
      const binPattern = new RegExp(`\\b${escapeRegExp(bin)}\\b`)
      const subPattern = new RegExp(`\\b${escapeRegExp(sub)}\\b`)
      if (binPattern.test(lower) && subPattern.test(lower)) return true
    } else if (parts.length === 1) {
      const binPattern = new RegExp(`\\b${escapeRegExp(parts[0])}\\b`)
      if (binPattern.test(lower)) return true
    }
  }
  return false
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function readIfExists(path: string): string | undefined {
  if (!existsSync(path)) return undefined
  try {
    return readFileSync(path, "utf8")
  } catch {
    return undefined
  }
}

function resolveSkillBody(configDir: string, skillId: string, ownerPaths: readonly string[]): string | undefined {
  for (const base of ownerPaths) {
    const content = readIfExists(join(configDir, base, "skills", skillId, "SKILL.md"))
    if (content !== undefined) return content
  }
  return readIfExists(join(configDir, "general", "skills", skillId, "SKILL.md"))
}

function checkPair(
  gaps: BriefCommandGap[],
  id: string,
  location: string,
  fullText: string | undefined,
  briefText: string | undefined,
): void {
  if (!fullText || !briefText) return
  const commands = extractCommandsFromFullText(fullText)
  if (commands.length === 0) return
  if (!briefMentionsAnyCommand(briefText, commands)) {
    gaps.push({ id, location, commands })
  }
}

function checkInstructions(
  gaps: BriefCommandGap[],
  list: readonly TargetInstructionSpec[] | undefined,
  prefix: string,
): void {
  if (!list) return
  list.forEach((item, index) => {
    if (item.enabled === false) return
    checkPair(gaps, item.id, `${prefix}[${index}]`, item.forms?.full, item.forms?.brief)
  })
}

function checkScopeRules(
  gaps: BriefCommandGap[],
  configDir: string | undefined,
  id: string,
  location: string,
  scope: TargetScopeSpec | undefined,
): void {
  if (!scope) return
  if (configDir && scope.rules) {
    checkPair(gaps, id, `${location}.rules`, readIfExists(join(configDir, scope.rules)), scope.rulesBrief)
  }
  checkInstructions(gaps, scope.conditionalInstructions, `${location}.conditionalInstructions`)
}

/**
 * List every rizz in a playbook whose `full` form names concrete CLI commands while its `brief`
 * names none of them.
 */
export function findBriefsMissingCommands(
  registry: TargetRegistry,
  options: { readonly configDir?: string } = {},
): BriefCommandGap[] {
  const gaps: BriefCommandGap[] = []
  const configDir = options.configDir

  // General reminders and conditional instructions
  const reminders = registry.general?.reminders ?? []
  reminders.forEach((reminder, index) => {
    if (reminder.enabled === false) return
    checkPair(gaps, reminder.id, `general.reminders[${index}]`, reminder.forms?.full, reminder.forms?.brief)
  })
  checkInstructions(gaps, registry.general?.conditionalInstructions, "general.conditionalInstructions")

  // Track which skill IDs live under which domain/target folders so we can resolve SKILL.md bodies.
  const skillOwners = new Map<string, string[]>()
  const noteSkill = (skillId: string, ownerPath: string): void => {
    const existing = skillOwners.get(skillId) ?? []
    if (!existing.includes(ownerPath)) existing.push(ownerPath)
    skillOwners.set(skillId, existing)
  }

  for (const [domainId, domain] of Object.entries(registry.domains ?? {})) {
    if (configDir && domain.rules) {
      checkPair(
        gaps,
        `domain:${domainId}`,
        `domains.${domainId}.rules`,
        readIfExists(join(configDir, domain.rules)),
        domain.rulesBrief,
      )
    }
    checkInstructions(gaps, domain.conditionalInstructions, `domains.${domainId}.conditionalInstructions`)
    for (const skillId of domain.skills ?? []) noteSkill(skillId, join("domains", domainId))
  }

  for (const [targetId, target] of Object.entries(registry.targets ?? {})) {
    if (configDir && target.rules) {
      checkPair(
        gaps,
        `target:${targetId}`,
        `targets.${targetId}.rules`,
        readIfExists(join(configDir, target.rules)),
        target.rulesBrief,
      )
    }
    checkInstructions(gaps, target.conditionalInstructions, `targets.${targetId}.conditionalInstructions`)
    for (const skillId of target.skills ?? []) noteSkill(skillId, join("targets", targetId))
    checkScopeRules(gaps, configDir, `target:${targetId}`, `targets.${targetId}.scopes.develop`, target.scopes?.develop)
    for (const skillId of target.scopes?.develop?.skills ?? []) noteSkill(skillId, join("targets", targetId))
    checkScopeRules(gaps, configDir, `use:${targetId}`, `targets.${targetId}.scopes.use`, target.scopes?.use)
    for (const skillId of target.scopes?.use?.skills ?? []) noteSkill(skillId, join("targets", targetId))
  }

  if (configDir && registry.skills) {
    for (const [skillId, entry] of Object.entries(registry.skills)) {
      const body = resolveSkillBody(configDir, skillId, skillOwners.get(skillId) ?? [])
      checkPair(gaps, `skill:${skillId}`, `skills.${skillId}`, body, entry.brief)
    }
  }

  return gaps
}
