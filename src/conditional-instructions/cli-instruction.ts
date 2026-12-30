import { matchDomainScopes, matchUseScopes, scoreDeterministicTargets } from "../classifier/identify.js"
import { findProjectRoot } from "../core/find-project-root.js"
import { detectMachineEnv } from "../core/machine-env.js"
import {
  matchesEnvFilter,
  matchesPromptTrigger,
  priorityRank,
  type PromptCondition,
  type PromptFacts,
  type PromptFormKind,
  type PromptPriority,
  type PromptUntil,
} from "../core/prompt.js"
import {
  extractAllTargetSignals,
  extractDomainSignals,
  extractUseScopeSignals,
  normalizeDomain,
  normalizeTargetScopes,
  readTargetRegistry,
} from "../targets/registry.js"
import { promptText } from "../targets/conditional-instructions.js"
import type { TargetInstructionSpec, TargetInstructionTrigger, TargetRegistry } from "../targets/types.js"

/** The host event a conditional instruction evaluation is made for. */
export type CliInstructionEvent = "pre-tool" | "post-tool" | "prompt"

/**
 * The tool names of the hosts that are not OpenCode, mapped to the OpenCode name.
 *
 * The conditional instructions in `targets.json` name the OpenCode tools (`edit`, `write`, `bash`), so a host
 * that calls its tools something else has to be translated before a conditional instruction is matched —
 * otherwise every conditional instruction with a `when.tools` filter stays silent in that host.
 */
const TOOL_ALIASES: Readonly<Record<string, string>> = {
  // OpenCode — the identity, so that both sides of a comparison are canonical.
  edit: "edit",
  write: "write",
  read: "read",
  bash: "bash",
  glob: "glob",
  grep: "grep",
  list: "list",
  patch: "patch",
  webfetch: "webfetch",
  websearch: "websearch",
  task: "task",
  question: "question",
  // Antigravity — the tool names of the official documentation.
  view_file: "read",
  read_file: "read",
  write_to_file: "write",
  write_file: "write",
  replace_file_content: "edit",
  multi_replace_file_content: "edit",
  edit_file: "edit",
  replace_file: "edit",
  list_dir: "list",
  list_directory: "list",
  find_by_name: "glob",
  grep_search: "grep",
  search_web: "websearch",
  read_url_content: "webfetch",
  web_fetch: "webfetch",
  run_command: "bash",
  run_terminal_cmd: "bash",
  invoke_subagent: "task",
  // Claude Code — `Edit`, `Write`, `Read`, `Bash`, `Glob`, `Grep`, `WebFetch` and
  // `WebSearch` are the OpenCode names once the case is folded; these are the others.
  multiedit: "edit",
  notebookedit: "edit",
  agent: "task",
  // Codex — the names of the hooks of Codex 0.177.4. Its shell tool is the `Bash` of Claude Code
  // once the case is folded; the patch of Codex changes the files it touches, so it is the `edit`
  // of OpenCode, and its question of the user is the `question`.
  apply_patch: "edit",
  request_user_input_async: "question",
}

/** The OpenCode name of a tool, whatever the host calls it. */
export function canonicalToolName(tool: string): string {
  const key = tool.trim().toLowerCase()
  return TOOL_ALIASES[key] ?? key
}

/**
 * The rizzstructions events of a host event.
 *
 * Every host event speaks the context as well: the context is the moment before the model call,
 * and every host event is one.
 */
const RIZZSTRUCTIONS_EVENTS: Readonly<Record<CliInstructionEvent, readonly string[]>> = {
  "pre-tool": ["tool.before"],
  "post-tool": ["tool.after"],
  prompt: ["prompt"],
}

/**
 * The path of a host, in the one form a conditional instruction can be matched against.
 *
 * Antigravity on Windows hands over a UNC path (`\\wsl.localhost\Ubuntu\home\...`) and a
 * conditional instruction that names `05_documentation/docs/` has to match it — so the separators are
 * normalized before the comparison, and the case is folded the way the plugin folds it.
 */
export function normalizeInstructionPath(path: string): string {
  return path.replace(/\\/g, "/").toLowerCase()
}

/** The moment at which a conditional instruction may speak. */
export interface InstructionMoment {
  /** The host event. */
  readonly event: CliInstructionEvent
  /** The name of the tool, in the spelling of the host. */
  readonly tool?: string
  /** The path the tool touches. */
  readonly path?: string
  /** The command the tool runs. */
  readonly command?: string
  /** The lines that the tool call added to the files of its git repository. */
  readonly addedLines?: readonly string[]
  /** The root of the project in which the tool runs. */
  readonly projectDir?: string
  /** What the command printed; the empty text when it printed nothing. */
  readonly output?: string
  /** The prompt of the user. */
  readonly prompt?: string
}

/** What the host tells the evaluator about the moment the conditional instruction is asked for. */
export interface CliInstructionInput extends InstructionMoment {
  /** The repository the work belongs to. */
  readonly repo?: string
  /** The directory the work happens in — the host tells it as the workspace of the session. */
  readonly cwd?: string
  /** The directory that holds `targets.json`. */
  readonly configDir: string
  /**
   * The project handbook the program published for its session.
   *
   * A program that decides the project handbook itself (OpenCode identifies it with a model)
   * publishes it; the published handbook stands for the one the examples of the work would name.
   */
  readonly target?: string
  /** The usage manuals the program published for its session. */
  readonly useTargets?: readonly string[]
  /** The craft domains the program published for its session. */
  readonly domains?: readonly string[]
}

/** One conditional instruction that applies to the moment the evaluator was asked about. */
export interface CliInstructionMatch {
  /** The id of the conditional instruction, as the registry declares it. */
  readonly id: string
  /** The scope that carries the conditional instruction: `general`, `target:<id>`, `target:<id>:use` or `domain:<id>`. */
  readonly scope: string
  /** The label of the conditional instruction. */
  readonly label: string
  /** The priority of the conditional instruction — the stronger, the closer to the model. */
  readonly priority: PromptPriority
  /** The form the conditional instruction speaks in. */
  readonly form: PromptFormKind
  /** The text the conditional instruction speaks. */
  readonly text: string
  /** The end of the activation window of the conditional instruction. */
  readonly until?: PromptUntil
}

/** One conditional instruction that is a candidate for the moment, with the scope that carries it. */
interface Candidate {
  readonly scope: string
  readonly spec: TargetInstructionSpec
}

/**
 * Does the conditional instruction speak at this host event?
 *
 * A host whose hook after a tool call cannot inject anything hands the tool call over to the
 * model call that follows it: the conditional instruction of that tool call speaks there.
 */
function isEligibleForEvent(spec: TargetInstructionSpec, event: CliInstructionEvent, facts: PromptFacts): boolean {
  const declared = Array.isArray(spec.on) ? spec.on : [spec.on]
  if (RIZZSTRUCTIONS_EVENTS[event].some((name) => declared.includes(name))) return true
  if (event !== "prompt") return false
  if (!declared.includes("tool.after")) return false
  return Boolean(facts.tool || facts.path || facts.command || facts.output)
}

/**
 * The trigger of a conditional instruction with its tool names in the OpenCode spelling.
 *
 * The predicate of the plugin compares the tool of the moment with the tools the conditional instruction
 * names; both sides have to be canonical, or a conditional instruction that names `edit_file` would never
 * match a host that calls its tool `edit`.
 */
function canonicalizeTrigger(trigger: TargetInstructionTrigger): TargetInstructionTrigger {
  const canonicalize = (condition: PromptCondition): PromptCondition =>
    condition.tools ? { ...condition, tools: condition.tools.map(canonicalToolName) } : condition
  return {
    ...trigger,
    when: canonicalize(trigger.when),
    ...(trigger.any ? { any: trigger.any.map(canonicalize) } : {}),
  }
}

/** The facts of the moment, as the conditions of a prompt read them. */
function factsOf(input: InstructionMoment): PromptFacts {
  return {
    tool: input.tool ? canonicalToolName(input.tool) : undefined,
    path: input.path ? normalizeInstructionPath(input.path) : undefined,
    command: input.command ?? "",
    ...(input.addedLines ? { addedLines: input.addedLines } : {}),
    ...(input.projectDir ? { projectDir: input.projectDir } : {}),
    output: input.output ?? "",
    prompt: input.prompt ?? "",
    env: detectMachineEnv(),
  }
}

/**
 * The conditional instructions that could speak at this moment: the general layer, the project
 * handbook, the usage manuals, and the craft domains that cross the projects.
 */
function collectCandidates(registry: TargetRegistry, input: CliInstructionInput, machineEnv: readonly string[]): Candidate[] {
  const candidates: Candidate[] = []

  for (const spec of registry.general?.conditionalInstructions ?? []) {
    candidates.push({ scope: "general", spec })
  }

  const matchInput = {
    text: input.prompt ?? "",
    // The workspace of the session counts like a touched path — the plugin scores the cwd
    // of the session against the hints of the project handbooks, and so does the CLI.
    paths: [input.path, input.cwd].filter((value): value is string => Boolean(value)),
    repo: input.repo,
  }

  const signals = extractAllTargetSignals(registry, input.configDir)
  // A program that published the project handbook of its session has decided it: the published
  // one speaks, not the one the examples of the work would name.
  const winner = input.target
    ? { target: input.target }
    : scoreDeterministicTargets(matchInput, signals).winner
  if (winner) {
    const spec = registry.targets?.[winner.target]
    if (spec) {
      const develop = normalizeTargetScopes(spec).develop
      if (matchesEnvFilter(develop.env, machineEnv)) {
        for (const instruction of develop.conditionalInstructions) {
          candidates.push({ scope: `target:${winner.target}`, spec: instruction })
        }
      }
    }
  }

  // The usage manuals and the craft domains of a program that published them are the ones of
  // the session; the ones the work matches are the ones of a program that publishes nothing.
  const useIds = input.useTargets ?? matchUseScopes(matchInput, extractUseScopeSignals(registry)).map((match) => match.id)
  for (const id of useIds) {
    const spec = registry.targets?.[id]
    const use = spec ? normalizeTargetScopes(spec).use : undefined
    if (!use || !matchesEnvFilter(use.env, machineEnv)) continue
    for (const instruction of use.conditionalInstructions ?? []) {
      candidates.push({ scope: `target:${id}:use`, spec: instruction })
    }
  }

  const domainIds = input.domains ?? matchDomainScopes(matchInput, extractDomainSignals(registry)).map((match) => match.id)
  for (const id of domainIds) {
    const spec = registry.domains?.[id]
    if (!spec) continue
    const domain = normalizeDomain(spec)
    if (!matchesEnvFilter(domain.env, machineEnv)) continue
    for (const instruction of domain.conditionalInstructions ?? []) {
      candidates.push({ scope: `domain:${id}`, spec: instruction })
    }
  }

  return candidates
}

/**
 * Whether the conditional instruction speaks at this moment.
 *
 * A conditional instruction with a trigger waits for one of its conditions; one without a trigger
 * belongs to its scope and speaks at the beginning of a turn, where every scope-active prompt activates.
 */
export function speaksAt(spec: TargetInstructionSpec, moment: InstructionMoment, facts = factsOf(moment)): boolean {
  if (spec.enabled === false) return false
  if (!matchesEnvFilter(spec.env, facts.env)) return false
  if (!isEligibleForEvent(spec, moment.event, facts)) return false
  if (spec.trigger) return matchesPromptTrigger(canonicalizeTrigger(spec.trigger), facts)
  return moment.event === "prompt"
}

/**
 * The conditional instructions that apply to the moment the host describes.
 *
 * The evaluator is pure: it reads the registry, matches the conditional instructions against the facts of the
 * moment, and answers. It keeps no state and calls no model — a hook may run it on every
 * tool call of a session.
 *
 * The matching is the one of the engine: the same predicate (`matchesPromptTrigger`) answers the
 * question, so a conditional instruction speaks in Antigravity exactly when it speaks in OpenCode.
 */
export function evaluateCliInstructions(input: CliInstructionInput): CliInstructionMatch[] {
  const registry = readTargetRegistry(input.configDir)
  if (!registry) return []

  const projectDir = findProjectRoot(input.cwd, input.path)
  const facts = factsOf({ ...input, ...(projectDir ? { projectDir } : {}) })
  const matches: CliInstructionMatch[] = []
  for (const { scope, spec } of collectCandidates(registry, input, facts.env)) {
    if (!speaksAt(spec, input, facts)) continue
    matches.push({
      id: spec.id,
      scope,
      label: spec.label,
      priority: spec.priority ?? "normal",
      form: "full",
      text: promptText(spec, "full"),
      ...(spec.until ? { until: spec.until } : {}),
    })
  }

  matches.sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || a.id.localeCompare(b.id))

  // One conditional instruction speaks once: the id is the name of the instruction, not of its carrier.
  const seen = new Set<string>()
  return matches.filter((match) => {
    if (seen.has(match.id)) return false
    seen.add(match.id)
    return true
  })
}
