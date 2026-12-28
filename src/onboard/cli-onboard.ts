/**
 * CLI handler and structured guide builder for `rizzstructions onboard` (`SRQ-RIZ-077`).
 *
 * Strictly read-only: inspects any existing project directory without calling a language model
 * and emits exact playbook write and verification commands for authoring a project handbook,
 * project skills, and conditional instructions with all three prompt forms (`full`, `brief`, `nudge`).
 */
import { existsSync, statSync } from "node:fs"
import { join, resolve } from "node:path"
import { VALUE_FLAGS } from "../cli-commands.js"
import { readFlag, tokenize } from "../cli-levels.js"
import { defaultConfigDir } from "../config-dir.js"
import { CLI_REFUSED } from "../logging/events.js"
import { printResult, reportRefusal } from "../logging/output.js"
import { printJson } from "../manage/manage-io.js"
import { holdsSourceCode, listAuthoringRules } from "./authoring-rules.js"
import { SEARCH_DEPTH, SEARCH_DIRECTORIES } from "./detect-languages.js"
import { inspectProjectDirectory, type ProjectInspection } from "./inspect.js"
import { listProcedures } from "./project-procedures.js"
import { listProposals, proposeInstructions, type ProposedInstruction } from "./propose-instructions.js"

const VALID_ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/i
const ONBOARD_USAGE = "rizzstructions onboard [dir] [--id <project-id>] [--config <dir>] [--json]"
/** Cross-IDE file-editing tool names matched case-insensitively across Claude Code, OpenCode, Codex, and Antigravity. */
const ONBOARD_WRITE_TOOLS = [
  "edit",
  "write",
  "multiedit",
  "apply_patch",
  "edit_file",
  "write_file",
  "replace_file_content",
  "multi_replace_file_content",
  "write_to_file",
] as const
/** Ready-to-customize playbook templates emitted by `rizzstructions onboard`. */
export interface OnboardTemplates {
  readonly rulesRelPath: string
  readonly rulesAbsPath: string
  readonly rulesMarkdown: string
  readonly skillId: string
  readonly skillDocument: Record<string, unknown>
  readonly targetDocument: Record<string, unknown>
}

/** Exact CLI commands for authoring and verifying the project handbook. */
export interface OnboardCommands {
  readonly skillSet: string
  readonly targetSet: string
  readonly validate: string
  readonly targetsTest: string
}

/** JSON report returned by `rizzstructions onboard --json`. */
export interface OnboardReport extends ProjectInspection {
  readonly command: "onboard"
  readonly configDir: string
  readonly templates: OnboardTemplates
  readonly commands: OnboardCommands
  /** Proposals for the developer; `onboard` writes none of them. */
  readonly proposedInstructions: readonly ProposedInstruction[]
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`
}

/** The parts of the handbook template that describe source code. */
const RULES_TEMPLATE_FOR_CODE = [
  "## Architecture Gotchas",
  "- Document non-obvious invariants verified by reading the actual files (for example codegen, build-transform/mangling configs and which files actually hold maps, generated artifacts, build post-processing checks, runtime/package splits such as browser vs. server bundles, shared extension hooks/plugin lifecycles, or workspace dependency constraints) that source edits must keep in sync.",
  "- State explicitly whether tests import raw source (`src/`) or compiled build output (`lib/` / `dist/`), and whether a build step must run before tests so edits are never tested against stale artifacts.",
  "",
  "## Code Idioms & Conventions",
  "- Document non-obvious code-level idioms from the core entry points and addons (intentional shortcuts/hacks, hook-chaining patterns, style/type/lint boundaries, and compatibility shims) so reviewers and editors do not treat deliberate repository idioms as bugs.",
  "- Keep changes minimal and scoped to the task; verify behavior with focused tests after edits.",
  "",
] as const
/** What takes their place in a directory without source code. */
const RULES_TEMPLATE_WITHOUT_CODE = [
  "## Conventions",
  "- Document the rules that no single file shows (for example where a new file belongs, how files are named, and what stays untouched).",
  "- Keep changes minimal and scoped to the task.",
  "",
] as const

function buildTemplates(info: ProjectInspection): OnboardTemplates {
  const { projectId, projectDir, signals, suggestedMatch, playbook } = info
  const rulesRelPath = `targets/${projectId}/AGENTS.md`
  const rulesAbsPath = join(playbook.configDir, rulesRelPath)
  const code = holdsSourceCode(info)
  const checkPlaceholder = code
    ? "the project's focused single-file or single-package test command"
    : "the project's own check for a changed file"
  const triggerPath = signals.sourceDirs[0] ? `${signals.sourceDirs[0]}/` : suggestedMatch.paths[0] ?? projectDir
  const skillId = `${projectId}-workflow`

  const rulesMarkdown = [
    `# ${projectId} — Project Handbook`,
    "",
    signals.description ?? (code ? `Architecture and verification rules for ${projectId}.` : `Working rules for ${projectId}.`),
    "",
    ...listProjectRules(info),
    "## Structure",
    signals.topLevelDirs.length > 0
      ? `- Top-level directories: ${signals.topLevelDirs.join(", ")}`
      : `- Project root: ${projectDir}`,
    ...(signals.manifests.length > 0 ? [`- Manifests: ${signals.manifests.join(", ")}`] : []),
    "",
    ...(code ? RULES_TEMPLATE_FOR_CODE : RULES_TEMPLATE_WITHOUT_CODE),
    "## Verification",
    ...signals.testCommands.map((command) => `- ${command}`),
    ...(code
      ? [
          ...(signals.testCommands.length > 0 ? [] : ["- Document the focused build, typecheck, and test commands before editing."]),
          "- Document the exact single-file or single-test filter command (for example `--grep`, `-k`, or a direct test path) and any runtime requirements (for example Node/Python version flags) verified against the actual workspace.",
        ]
      : ["- Document how a changed file is checked here, with the exact command where one exists."]),
    "",
  ].join("\n")

  const skillDocument: Record<string, unknown> = {
    description: code ? `Focused architecture and verification workflow for ${projectId}.` : `Working steps and checks for ${projectId}.`,
    situation: `you edit files under ${triggerPath}`,
    content: [
      `# ${projectId} Workflow`,
      "",
      `1. Inspect relevant files under ${signals.sourceDirs.join(", ") || projectDir} before editing.`,
      code
        ? `2. Run focused single-file or single-package verification (${checkPlaceholder}) after code edits.`
        : `2. Run ${checkPlaceholder} after edits.`,
      code ? "3. Report exact commands run and observed test results." : "3. Report what you checked and what you observed.",
      "",
    ].join("\n"),
    brief: `Inspect ${projectId} boundaries first, keep edits minimal, and run ${checkPlaceholder} after edits.`,
    nudge: `${projectId}: verify edits with ${checkPlaceholder}.`,
    priority: "normal",
    triggers: [{ pathContains: [triggerPath] }],
  }

  const targetDocument: Record<string, unknown> = {
    description: signals.description ?? `Project handbook for ${projectId} (${projectDir}).`,
    colour: "info",
    rules: rulesRelPath,
    rulesBrief: `Follow ${code ? `${projectId} architecture boundaries` : `the rules of ${projectId}`} and verify every change with ${checkPlaceholder}.`,
    rulesNudge: `${projectId}: run ${checkPlaceholder} before finishing.`,
    match: {
      paths: [...suggestedMatch.paths],
      ...(suggestedMatch.repos.length > 0 ? { repos: [...suggestedMatch.repos] } : {}),
      ...(suggestedMatch.keywords.length > 0 ? { keywords: [...suggestedMatch.keywords] } : {}),
    },
    skills: [skillId],
    conditionalInstructions: [
      {
        id: `${projectId}-post-edit-verify`,
        label: code ? `Verify ${projectId} edits with focused tests` : `Check ${projectId} edits`,
        on: "tool.after",
        priority: "normal",
        trigger: {
          when: {
            tools: [...ONBOARD_WRITE_TOOLS],
            pathContains: [triggerPath],
          },
          followUpAction: `Run ${checkPlaceholder} and confirm it passes.`,
        },
        until: "turn-end",
        forms: {
          full: code
            ? `You edited code in ${projectId}. Run ${checkPlaceholder} (never an unfiltered whole-repo test or build loop) and report observed results.`
            : `You edited files in ${projectId}. Run ${checkPlaceholder} and report what you observed.`,
          brief: `Run ${checkPlaceholder} after editing ${projectId} files.`,
          nudge: `Verify ${projectId}: ${checkPlaceholder}.`,
        },
      },
    ],
  }

  return { rulesRelPath, rulesAbsPath, rulesMarkdown, skillId, skillDocument, targetDocument }
}

/** The instructions of the guides beyond the binding rules; the guide shows them, the handbook template does not. */
function listOtherInstructions(info: ProjectInspection): string[] {
  return info.signals.contributionGuides.flatMap((guide) =>
    guide.instructions.length > 0
      ? [`Other instructions in \`${guide.path}\`:`, ...guide.instructions.map((instruction) => `- ${instruction}`), ""]
      : [],
  )
}

/** The rules of the project's own contribution guides; empty when the project has no guide. */
function listProjectRules(info: ProjectInspection): string[] {
  const guides = info.signals.contributionGuides
  if (guides.length === 0) return []
  return [
    "## Rules of the project",
    ...guides.flatMap((guide) => [
      `Read \`${guide.path}\` in full; its sentences that read as binding:`,
      ...(guide.bindingRules.length > 0 ? guide.bindingRules.map((rule) => `- ${rule}`) : ["- no binding rule recognised"]),
      ...(guide.omittedRules > 0 ? [`- and ${guide.omittedRules} more in \`${guide.path}\``] : []),
      "",
    ]),
  ]
}

/** Builds the complete structured onboarding report for a project directory. */
export function buildOnboardReport(
  projectDir: string,
  options: { readonly id?: string; readonly configDir: string },
): OnboardReport {
  const info = inspectProjectDirectory(projectDir, options)
  const templates = buildTemplates(info)
  const cfgArg = shellQuote(info.playbook.configDir)
  const probePath = info.signals.sampleFilePath ?? info.projectDir

  const commands: OnboardCommands = {
    skillSet: `rizzstructions skill set ${templates.skillId} --config ${cfgArg} --stdin <<'JSON'\n${JSON.stringify(templates.skillDocument, null, 2)}\nJSON`,
    targetSet: `rizzstructions targets set ${info.projectId} --config ${cfgArg} --stdin <<'JSON'\n${JSON.stringify(templates.targetDocument, null, 2)}\nJSON`,
    validate: `rizzstructions validate --config ${cfgArg} --project-dir ${shellQuote(info.projectDir)} --json`,
    targetsTest: `rizzstructions targets test --path ${shellQuote(probePath)} --config ${cfgArg} --json`,
  }

  return {
    command: "onboard",
    configDir: info.playbook.configDir,
    ...info,
    templates,
    commands,
    proposedInstructions: proposeInstructions(
      info.projectId,
      info.projectDir,
      info.signals.contributionGuides,
      info.signals.procedures,
      ONBOARD_WRITE_TOOLS,
    ),
  }
}

/** Names the code, the manifests and the commands that the scan found, or says where it looked for code. */
function listCodeSignals(info: ProjectInspection): string[] {
  const { languages, manifests, testCommands } = info.signals
  const code = holdsSourceCode(info)
  const line = (label: string, found: readonly string[], separator: string, missing: string): string[] =>
    found.length > 0 || code ? [`- **${label}:** ${found.length > 0 ? found.join(separator) : missing}`] : []
  return [
    code
      ? `- **Languages:** ${languages.join(", ")}`
      : `- **Source code:** none found (searched ${SEARCH_DEPTH} levels down, at most ${SEARCH_DIRECTORIES} directories). If the code lies elsewhere below, run \`rizzstructions onboard <dir>\` on its directory.`,
    ...line("Manifests", manifests, ", ", "none detected"),
    ...line("Detected verification commands", testCommands, "; ", "none detected — inspect build/test tooling"),
  ]
}

/** Renders the human/agent-readable structured Markdown onboarding guide. */
export function renderOnboardGuide(report: OnboardReport): string {
  const gitSummary = !report.git.isGitRepo
    ? "non-git directory (path matcher only)"
    : report.git.isNestedProject
      ? `nested project in git repo "${report.git.repoName}" at "${report.git.relativePathFromRepoRoot}"`
      : `git repository root "${report.git.repoName}"`

  const lines: string[] = [
    `# rizzstructions Project Onboarding Guide — \`${report.projectId}\``,
    "",
    "Strictly read-only scan complete (no project or playbook files were modified).",
    "",
    ...listProjectRules(report),
    ...listOtherInstructions(report),
    ...listProcedures(report.signals.procedures),
    "## 1. Detected Project Signals",
    `- **Project directory:** \`${report.projectDir}\``,
    `- **Suggested handbook id:** \`${report.projectId}\``,
    `- **Git context:** ${gitSummary}`,
    ...listCodeSignals(report),
    `- **Existing docs/conventions:** ${report.signals.docs.length > 0 ? report.signals.docs.join(", ") : "none detected"}`,
    `- **Top-level directories:** ${report.signals.topLevelDirs.length > 0 ? report.signals.topLevelDirs.join(", ") : "none"}`,
    `- **Playbook config dir:** \`${report.configDir}\` (targets.json=${report.playbook.targetsJsonExists ? "present" : "missing"}, registered=${report.playbook.targetAlreadyRegistered ? "yes" : "no"})`,
    "",
    "## 2. Authoring Rules",
    ...listAuthoringRules(report),
    "",
    "## 3. Exact Playbook Write Commands",
    "",
    `### Step 3a — Write project handbook rules at \`${report.templates.rulesAbsPath}\``,
    "```markdown",
    report.templates.rulesMarkdown.trimEnd(),
    "```",
    "",
    "### Step 3b — Register a project skill (`full` body + `brief` + `nudge`)",
    "```bash",
    report.commands.skillSet,
    "```",
    "",
    "### Step 3c — Register the project handbook and conditional instructions",
    "```bash",
    report.commands.targetSet,
    "```",
    "",
    ...listProposals(report.proposedInstructions),
    "## 4. Exact Verification Commands (run both before finishing)",
    "```bash",
    report.commands.validate,
    report.commands.targetsTest,
    "```",
    `- \`validate --json\` must return \`"ok": true\`.`,
    `- \`targets test --json\` must list \`${report.projectId}\` under \`develop\`.`,
  ]
  return lines.join("\n")
}

/** Runs `rizzstructions onboard [dir] [--id <id>] [--config <dir>] [--json]`. */
export async function runOnboardCommand(args: readonly string[]): Promise<number> {
  const tokens = tokenize(args, VALUE_FLAGS)
  const positional = tokens.filter((t) => t.kind === "word").map((t) => t.text)
  if (positional.length > 1) {
    reportRefusal(
      `REFUSED: onboard accepts at most one project directory, got ${positional.length}: ${positional.join(", ")}.\n` +
        `  Usage: ${ONBOARD_USAGE}`,
      CLI_REFUSED,
    )
    return 2
  }

  const idFlagIdx = args.indexOf("--id")
  if (idFlagIdx >= 0 && (idFlagIdx + 1 >= args.length || args[idFlagIdx + 1]!.startsWith("-"))) {
    reportRefusal(`REFUSED: --id requires a project handbook id.\n  Usage: ${ONBOARD_USAGE}`, CLI_REFUSED)
    return 2
  }
  const configFlagIdx = args.indexOf("--config")
  if (configFlagIdx >= 0 && (configFlagIdx + 1 >= args.length || args[configFlagIdx + 1]!.startsWith("-"))) {
    reportRefusal(`REFUSED: --config requires a directory path.\n  Usage: ${ONBOARD_USAGE}`, CLI_REFUSED)
    return 2
  }

  const explicitId = readFlag(args, "--id")
  if (explicitId !== undefined && !VALID_ID_PATTERN.test(explicitId)) {
    reportRefusal(
      `REFUSED: invalid project handbook id "${explicitId}" (must match ${VALID_ID_PATTERN.source}).\n` +
        `  Usage: ${ONBOARD_USAGE}`,
      CLI_REFUSED,
    )
    return 2
  }

  const rawDir = positional[0] ?? process.cwd()
  const targetDir = resolve(rawDir)
  if (!existsSync(targetDir)) {
    reportRefusal(
      `REFUSED: project directory does not exist: ${rawDir}\n` +
        `  Resolved path: ${targetDir}\n` +
        `  Usage: ${ONBOARD_USAGE}`,
      CLI_REFUSED,
    )
    return 2
  }
  let isDir = false
  try {
    isDir = statSync(targetDir).isDirectory()
  } catch {
    isDir = false
  }
  if (!isDir) {
    reportRefusal(
      `REFUSED: target path is not a directory: ${rawDir}\n` +
        `  Resolved path: ${targetDir}\n` +
        `  Usage: ${ONBOARD_USAGE}`,
      CLI_REFUSED,
    )
    return 2
  }

  const configDir = readFlag(args, "--config") ?? defaultConfigDir()
  const report = buildOnboardReport(targetDir, {
    ...(explicitId ? { id: explicitId } : {}),
    configDir,
  })
  if (args.includes("--json")) {
    printJson(report)
    return 0
  }
  printResult(renderOnboardGuide(report))
  return 0
}
