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
const DEFAULT_POST_EDIT_CADENCE_STEPS = 20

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
  const primaryTestCmd = signals.testCommands[0] ?? "the project's focused test command"
  const triggerPath = signals.sourceDirs[0] ? `${signals.sourceDirs[0]}/` : suggestedMatch.paths[0] ?? projectDir
  const skillId = `${projectId}-workflow`

  const rulesMarkdown = [
    `# ${projectId} — Project Handbook`,
    "",
    signals.description ? signals.description : `Architecture and verification rules for ${projectId}.`,
    "",
    "## Structure",
    signals.topLevelDirs.length > 0
      ? `- Top-level directories: ${signals.topLevelDirs.join(", ")}`
      : `- Project root: ${projectDir}`,
    signals.manifests.length > 0 ? `- Manifests: ${signals.manifests.join(", ")}` : "- Manifests: none detected",
    "",
    "## Architecture Gotchas",
    "- Document non-obvious invariants (for example codegen, property-mangling maps, generated artifacts, or lifecycle hooks) that source edits must keep in sync.",
    "",
    "## Verification",
    signals.testCommands.length > 0
      ? signals.testCommands.map((cmd) => `- ${cmd}`).join("\n")
      : "- Document the focused build, typecheck, and test commands before editing.",
    "- Document the exact single-file or single-test filter command (for example `--grep`, `-k`, or a direct test path) and any runtime requirements.",
    "",
    "## Conventions",
    "- Keep changes minimal and scoped to the task; verify behavior with focused tests after edits.",
    "",
  ].join("\n")

  const skillDocument: Record<string, unknown> = {
    description: `Focused architecture and verification workflow for ${projectId}.`,
    content: [
      `# ${projectId} Workflow`,
      "",
      `1. Inspect relevant files under ${signals.sourceDirs.join(", ") || projectDir} before editing.`,
      `2. Run focused verification (${primaryTestCmd}) after code edits.`,
      "3. Report exact commands run and observed test results.",
      "",
    ].join("\n"),
    brief: `Inspect ${projectId} boundaries first, keep edits minimal, and run ${primaryTestCmd} after edits.`,
    nudge: `${projectId}: verify edits with ${primaryTestCmd}.`,
    priority: "normal",
    triggers: [{ pathContains: [triggerPath] }],
  }

  const targetDocument: Record<string, unknown> = {
    description: signals.description ?? `Project handbook for ${projectId} (${projectDir}).`,
    colour: "info",
    rules: rulesRelPath,
    rulesBrief: `Follow ${projectId} architecture boundaries and verify every change with ${primaryTestCmd}.`,
    rulesNudge: `${projectId}: run ${primaryTestCmd} before finishing.`,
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
        cadence: { kind: "every-n", n: DEFAULT_POST_EDIT_CADENCE_STEPS },
        trigger: {
          when: {
            tools: ["Edit", "Write"],
            pathContains: [triggerPath],
          },
          followUpAction: `Run focused verification (${primaryTestCmd}) and confirm it passes.`,
        },
        until: "turn-end",
        forms: {
          full: `You edited code in ${projectId}. Run focused single-file or single-package verification (${primaryTestCmd}) and report observed results.`,
          brief: `Run focused ${primaryTestCmd} after editing ${projectId} files.`,
          nudge: `Verify ${projectId}: ${primaryTestCmd}.`,
        },
      },
    ],
  }

  return { rulesRelPath, rulesAbsPath, rulesMarkdown, skillId, skillDocument, targetDocument }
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
    validate: `rizzstructions validate --config ${cfgArg} --json`,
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
    "- Inspect the detected manifests, docs, and source/test layout first so every rule is grounded in real files and commands.",
    "- Capture **Architecture Gotchas** (non-obvious invariants such as codegen, property-mangling maps like `mangle.json`, generated files, or runtime hooks) and the **Single-Test Loop** (exact command to run one test file or filter, plus runtime requirements) in `AGENTS.md` and the project skill.",
    "- Every project handbook rule (`rules` + `rulesBrief` + `rulesNudge`), skill (`content` + `brief` + `nudge`), and conditional instruction (`forms.full`, `forms.brief`, `forms.nudge`) requires **all three prompt forms** (`full`, `brief`, and `nudge`).",
    "- Keep `rulesBrief`, `rulesNudge`, and short skill/instruction forms self-contained imperatives: **never** reference playbook-internal paths such as `targets/<id>/AGENTS.md` or `~/.config/rizzstructions/...` inside them (`rizzstructions` delivers `rules` directly; playbook paths cause agents to hunt for nonexistent files in the repository).",
    "- Conditional instructions schema: `on` must be one (or an array) of `\"prompt\"`, `\"tool.before\"`, `\"tool.after\"`, `\"compaction\"`, `\"turn.ended\"`, or `\"idle\"` (never `\"pre-tool\"` or `\"post-tool\"`); `trigger` must nest match predicates inside `\"when\"` (`tools`, `pathContains`, `commandMatches`, `outputMatches`, `promptMatches`, `requestMatches`) alongside a non-empty `\"followUpAction\"`; `until` is `\"step-end\"`, `\"turn-end\"`, `\"scope-end\"`, or a condition object.",
    `- Pace \`tool.after\` conditional instructions with \`priority: "normal"\`, \`until: "turn-end"\`, and \`cadence: { "kind": "every-n", "n": ${DEFAULT_POST_EDIT_CADENCE_STEPS} }\` (never \`until: "step-end"\` on broad edit triggers, which would re-fire on every consecutive edit).`,
    "- Keep post-edit verification rules scoped to narrow single-file or single-package tests and single-file linters — never instruct agents to run whole-monorepo test suites, full `make lint`, or full site builds inside a single-task edit-verify loop.",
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
