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
import { inspectProjectDirectory, type ProjectInspection } from "./inspect.js"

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
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`
}

function buildTemplates(info: ProjectInspection): OnboardTemplates {
  const { projectId, projectDir, signals, suggestedMatch, playbook } = info
  const rulesRelPath = `targets/${projectId}/AGENTS.md`
  const rulesAbsPath = join(playbook.configDir, rulesRelPath)
  const focusedTestPlaceholder = "the project's focused single-file or single-package test command"
  const triggerPath = signals.sourceDirs[0] ? `${signals.sourceDirs[0]}/` : suggestedMatch.paths[0] ?? projectDir
  const skillId = `${projectId}-workflow`

  const rulesMarkdown = [
    `# ${projectId} — Project Handbook`,
    "",
    signals.description ? signals.description : `Architecture and verification rules for ${projectId}.`,
    "",
    ...listProjectRules(info),
    "## Structure",
    signals.topLevelDirs.length > 0
      ? `- Top-level directories: ${signals.topLevelDirs.join(", ")}`
      : `- Project root: ${projectDir}`,
    signals.manifests.length > 0 ? `- Manifests: ${signals.manifests.join(", ")}` : "- Manifests: none detected",
    "",
    "## Architecture Gotchas",
    "- Document non-obvious invariants verified by reading the actual files (for example codegen, build-transform/mangling configs and which files actually hold maps, generated artifacts, build post-processing checks, runtime/package splits such as browser vs. server bundles, shared extension hooks/plugin lifecycles, or workspace dependency constraints) that source edits must keep in sync.",
    "- State explicitly whether tests import raw source (`src/`) or compiled build output (`lib/` / `dist/`), and whether a build step must run before tests so edits are never tested against stale artifacts.",
    "",
    "## Code Idioms & Conventions",
    "- Document non-obvious code-level idioms from the core entry points and addons (intentional shortcuts/hacks, hook-chaining patterns, style/type/lint boundaries, and compatibility shims) so reviewers and editors do not treat deliberate repository idioms as bugs.",
    "- Keep changes minimal and scoped to the task; verify behavior with focused tests after edits.",
    "",
    "## Verification",
    signals.testCommands.length > 0
      ? signals.testCommands.map((cmd) => `- ${cmd}`).join("\n")
      : "- Document the focused build, typecheck, and test commands before editing.",
    "- Document the exact single-file or single-test filter command (for example `--grep`, `-k`, or a direct test path) and any runtime requirements (for example Node/Python version flags) verified against the actual workspace.",
    "",
  ].join("\n")

  const skillDocument: Record<string, unknown> = {
    description: `Focused architecture and verification workflow for ${projectId}.`,
    situation: `you edit files under ${triggerPath}`,
    content: [
      `# ${projectId} Workflow`,
      "",
      `1. Inspect relevant files under ${signals.sourceDirs.join(", ") || projectDir} before editing.`,
      `2. Run focused single-file or single-package verification (${focusedTestPlaceholder}) after code edits.`,
      "3. Report exact commands run and observed test results.",
      "",
    ].join("\n"),
    brief: `Inspect ${projectId} boundaries first, keep edits minimal, and run ${focusedTestPlaceholder} after edits.`,
    nudge: `${projectId}: verify edits with ${focusedTestPlaceholder}.`,
    priority: "normal",
    triggers: [{ pathContains: [triggerPath] }],
  }

  const targetDocument: Record<string, unknown> = {
    description: signals.description ?? `Project handbook for ${projectId} (${projectDir}).`,
    colour: "info",
    rules: rulesRelPath,
    rulesBrief: `Follow ${projectId} architecture boundaries and verify every change with ${focusedTestPlaceholder}.`,
    rulesNudge: `${projectId}: run ${focusedTestPlaceholder} before finishing.`,
    match: {
      paths: [...suggestedMatch.paths],
      ...(suggestedMatch.repos.length > 0 ? { repos: [...suggestedMatch.repos] } : {}),
      ...(suggestedMatch.keywords.length > 0 ? { keywords: [...suggestedMatch.keywords] } : {}),
    },
    skills: [skillId],
    conditionalInstructions: [
      {
        id: `${projectId}-post-edit-verify`,
        label: `Verify ${projectId} edits with focused tests`,
        on: "tool.after",
        priority: "normal",
        trigger: {
          when: {
            tools: [...ONBOARD_WRITE_TOOLS],
            pathContains: [triggerPath],
          },
          followUpAction: `Run ${focusedTestPlaceholder} and confirm it passes.`,
        },
        until: "turn-end",
        forms: {
          full: `You edited code in ${projectId}. Run ${focusedTestPlaceholder} (never an unfiltered whole-repo test or build loop) and report observed results.`,
          brief: `Run ${focusedTestPlaceholder} after editing ${projectId} files.`,
          nudge: `Verify ${projectId}: ${focusedTestPlaceholder}.`,
        },
      },
    ],
  }

  return { rulesRelPath, rulesAbsPath, rulesMarkdown, skillId, skillDocument, targetDocument }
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
  const probePath = info.signals.sampleFilePath ?? join(info.projectDir, "src", "index.ts")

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
  }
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
    "## 1. Detected Project Signals",
    `- **Project directory:** \`${report.projectDir}\``,
    `- **Suggested handbook id:** \`${report.projectId}\``,
    `- **Git context:** ${gitSummary}`,
    `- **Languages:** ${report.signals.languages.length > 0 ? report.signals.languages.join(", ") : "none detected"}`,
    `- **Manifests:** ${report.signals.manifests.length > 0 ? report.signals.manifests.join(", ") : "none detected"}`,
    `- **Existing docs/conventions:** ${report.signals.docs.length > 0 ? report.signals.docs.join(", ") : "none detected"}`,
    `- **Top-level directories:** ${report.signals.topLevelDirs.length > 0 ? report.signals.topLevelDirs.join(", ") : "none"}`,
    `- **Detected verification commands:** ${report.signals.testCommands.length > 0 ? report.signals.testCommands.join("; ") : "none detected — inspect build/test tooling"}`,
    `- **Playbook config dir:** \`${report.configDir}\` (targets.json=${report.playbook.targetsJsonExists ? "present" : "missing"}, registered=${report.playbook.targetAlreadyRegistered ? "yes" : "no"})`,
    "",
    "## 2. Authoring Rules",
    "- Do **not** modify any project source or test files while onboarding.",
    "- Follow the engineering rules of the project before anything else, and keep the ones that bind an agent in `rulesBrief` and `rulesNudge` too. Distill only concrete code, test, AI-policy, and PR rules from contribution guides — omit social/community triage prose and never keep remarks that discourage running local verification.",
    "- Inspect the detected manifests, docs, config scripts, and core source/addon entry points before writing — **read the actual contents** of every config or cross-package file you describe rather than inferring schema or sync rules from filenames alone. Always cite full repository-root-relative paths that exist on disk (for example `packages/<pkg>/src/...`, never unprefixed `lib/...` or unbuilt `dist/` outputs, and never wrap bare extension pairs like `.ts/.tsx` in backticks as if they were file paths).",
    "- Capture **Architecture Gotchas** and **Code Idioms** — non-obvious invariants actually present in this repository (such as codegen, property-mangling or build-transform configs, generated artifacts, post-build file-list/export checks, runtime/package splits, shared extension-hook chaining patterns, intentional idioms/hacks in core source, compatibility version shims, and lint-vs-format tool boundaries — never mention absent example files) — plus whether tests execute against raw source or compiled output (`lib/`/`dist/`, requiring a build step before tests) and the verified **Single-Test Loop** (exact command to run one test file or filter, plus runtime requirements) in `AGENTS.md` and the project skill.",
    "- Every project handbook rule (`rules` + `rulesBrief` + `rulesNudge`), skill (`content` + `brief` + `nudge`), and conditional instruction (`forms.full`, `forms.brief`, `forms.nudge`) requires **all three prompt forms** (`full`, `brief`, and `nudge`).",
    "- Keep `rulesBrief`, `rulesNudge`, and short skill/instruction forms self-contained imperatives: **never** reference playbook-internal paths such as `targets/<id>/AGENTS.md` or `~/.config/rizzstructions/...` inside them (`rizzstructions` delivers `rules` directly; playbook paths cause agents to hunt for nonexistent files in the repository).",
    "- Conditional instructions schema: `on` must be one (or an array) of `\"prompt\"`, `\"tool.before\"`, `\"tool.after\"`, `\"compaction\"`, `\"turn.ended\"`, or `\"idle\"` (never `\"pre-tool\"` or `\"post-tool\"`); `trigger` must nest match predicates inside `\"when\"` (`tools`, `pathContains`, `commandMatches`, `outputMatches`, `promptMatches`, `requestMatches`) alongside a non-empty `\"followUpAction\"`; `until` is `\"step-end\"`, `\"turn-end\"`, `\"scope-end\"`, or a condition object.",
    "- Give `tool.after` conditional instructions `priority: \"normal\"` and `until: \"turn-end\"`: the first match brings the full form, and a later one the nudge form, at most once per message (never `until: \"step-end\"` on broad edit triggers).",
    "- Keep post-edit verification rules (`tool.after` hooks, `rulesBrief`, `rulesNudge`, and skill short forms) strictly scoped to narrow single-file or single-package tests and single-file linters — **never** instruct agents to run unfiltered whole-monorepo commands (`npm test`, `yarn test`, `npm run build`, `yarn build`, `make test`, `make lint`, or full site builds) inside a post-edit hook or short form. `validate --project-dir` enforces both zero missing cited paths and zero whole-repo post-edit bloat.",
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
