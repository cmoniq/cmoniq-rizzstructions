/**
 * CLI handler and structured guide builder for `rizzstructions onboard` (`SRQ-RIZ-077`).
 *
 * Strictly read-only: inspects any existing project directory without calling a language model
 * and emits exact playbook write and verification commands for authoring a project handbook,
 * project skills, and conditional instructions with all three prompt forms (`full`, `brief`, `nudge`).
 */
import { existsSync, statSync } from "node:fs"
import { resolve } from "node:path"
import { VALUE_FLAGS } from "../cli-commands.js"
import { readFlag, tokenize } from "../cli-levels.js"
import { defaultConfigDir } from "../config-dir.js"
import { CLI_REFUSED } from "../logging/events.js"
import { printResult, reportRefusal } from "../logging/output.js"
import { printJson } from "../manage/manage-io.js"
import { holdsSourceCode, listAuthoringRules } from "./authoring-rules.js"
import { buildTemplates, listProjectRules, type OnboardTemplates } from "./build-templates.js"
import { runCheckOnboarding } from "./cli-check-onboarding.js"
import { printPossibleProjects } from "./cli-possible-projects.js"
import { SEARCH_DEPTH, SEARCH_DIRECTORIES } from "./detect-languages.js"
import { findPossibleProjects, showsProject } from "./find-possible-projects.js"
import { inspectProjectDirectory, type ProjectInspection } from "./inspect.js"
import { listRuleFiles, readMatchingHandbooks, type RuleFileList } from "./list-rule-files.js"
import { listProcedures } from "./project-procedures.js"
import { renderRuleFiles } from "./render-rule-files.js"
import { shellQuote } from "./shell-quote.js"

const VALID_ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/i
const ONBOARD_USAGE = "rizzstructions onboard [dir] [--id <project-id> | --check] [--config <dir>] [--json]"

/** Exact CLI commands for authoring and verifying the project handbook. */
export interface OnboardCommands {
  readonly skillSet: string
  readonly targetSet: string
  readonly validate: string
  readonly check: string
}

/** JSON report returned by `rizzstructions onboard --json`. */
export interface OnboardReport extends ProjectInspection, RuleFileList {
  readonly command: "onboard"
  readonly configDir: string
  /** The rules for writing the handbook, as the printed guide lists them. */
  readonly authoringRules: readonly string[]
  readonly templates: OnboardTemplates
  readonly commands: OnboardCommands
}

/** The instructions of the guides beyond the binding rules; the guide shows them, the handbook template does not. */
function listOtherInstructions(info: ProjectInspection): string[] {
  return info.signals.contributionGuides.flatMap((guide) =>
    guide.instructions.length > 0
      ? [`Other instructions in \`${guide.path}\`:`, ...guide.instructions.map((instruction) => `- ${instruction}`), ""]
      : [],
  )
}

/** Builds the complete structured onboarding report for a project directory. */
export function buildOnboardReport(
  projectDir: string,
  options: { readonly id?: string; readonly configDir: string },
): OnboardReport {
  const info = inspectProjectDirectory(projectDir, options)
  const rules = listRuleFiles(info.projectDir, readMatchingHandbooks(info.projectDir, info.playbook.configDir))
  const templates = buildTemplates(info, rules.ruleFiles.map(({ file }) => file))
  const cfgArg = shellQuote(info.playbook.configDir)
  const dirArg = shellQuote(info.projectDir)

  const commands: OnboardCommands = {
    skillSet: `rizzstructions skill set ${templates.skillId} --config ${cfgArg} --stdin <<'JSON'\n${JSON.stringify(templates.skillDocument, null, 2)}\nJSON`,
    targetSet: `rizzstructions targets set ${info.projectId} --config ${cfgArg} --stdin <<'JSON'\n${JSON.stringify(templates.targetDocument, null, 2)}\nJSON`,
    validate: `rizzstructions validate --config ${cfgArg} --project-dir ${dirArg} --json`,
    check: `rizzstructions onboard ${dirArg} --check --config ${cfgArg}`,
  }

  return {
    command: "onboard",
    configDir: info.playbook.configDir,
    authoringRules: listAuthoringRules(info, rules.ruleFiles.length > 0),
    ...info,
    ...rules,
    templates,
    commands,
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

/**
 * The step in which the agent chooses the rules that a project already has (`SRQ-RIZ-097`).
 *
 * Which rule matters where takes judgement, so the guide says how to judge and the check compares
 * what a program can compare. Only git can tell which lines an agent wrote, so the guide offers a
 * text as the place of a rule only in a git repository (`SRQ-RIZ-100`).
 */
function renderRuleStep(report: OnboardReport): string[] {
  const { isGitRepo } = report.git
  const places = isGitRepo ? "a command, a path or a text" : "a command or a path"
  const broken = isGitRepo ? "with one command, in one file or folder, or with one text that it writes" : "with one command or in one file or folder"
  return [
    `### Step 3c — Choose the rules that belong to ${places}`,
    "The project states its rules in these files:",
    ...renderRuleFiles(report),
    "",
    `Read each of these files in full. For every rule that an agent can break ${broken}, add an entry to \`ruleFiles\` in step 3d. The rule then reaches an agent exactly there. Give every section of a rule file an answer: one or more quotes, or a reason.`,
    "- `file` and `quote`: copy the rule word for word; `onboard --check` compares it with the file. `targets set` completes a quote that begins or ends inside a sentence or a table row.",
    "- `path` (a folder ends with `/`) or `command`: the place where the mistake would happen, not the command that the rule recommends. For \"Never edit the generated client, run `make client`\", the place is the path of the generated client.",
    ...(isGitRepo
      ? ["- A rule about what an agent writes gets the field `text`: characters that stand in every forbidden line and in no allowed one. A text that is forbidden only in one folder gets the folder as `path` instead."]
      : []),
    "- A rule with several places gets one entry for each of them. A place can hold several rules.",
    "- Leave out the rules that have no such place, such as naming or style. Their file keeps them.",
    "- Leave out self-referential command tautologies that only tell the caller to run the command itself without a constraint, flag, or caveat, and include the preceding sentence in `quote` whenever the rule depends on it for context.",
    `- For a section without such a rule, add \`{ "file": "<the file>", "section": "<the heading>", "reason": "<why none of its rules belongs to ${places}>" }\`. A file without a heading needs no \`section\`.`,
    "- One reason with a folder as `file` and without `section` holds for every rule file in the folder, such as a folder of templates.",
    `- Once every section has its answer, \`onboard --check\` asks about each file and folder that the rule files name${isGitRepo ? ", and about commands such as `git push`," : ""} when no rule shows up there. Read the sections that it names again. Then add the rule, or \`{ "path": "<the file or folder>", "reason": "<why no rule belongs there>" }\`${isGitRepo ? '; for a command, write `"command"` in place of `"path"`' : ""}.`,
    ...(isGitRepo
      ? ["- A rule belongs to one step of the work, such as running a command or writing a text. `onboard --check` asks for that step when the rule would have shown up at many of the last commits. Give the rule the `command`, the `path` or the `text` of the step, or keep its place and add `\"reason\": \"<why every change there needs the rule>\"`."]
      : []),
    "",
    "These are the rules of the project itself, so take them over without asking the developer.",
    "",
  ]
}

/** What to offer the developer for a rule at a command that cannot be undone: the text alone may come too late. */
const PERMISSION_PROMPT = [
  "If a rule guards a command that cannot be undone, such as a push, a release or the deletion of data, offer the developer a permission prompt for it, because in Claude Code the text arrives together with the result of the command:",
  "- Add `{ \"kind\": \"command\", \"resource\": \"<command>*\", \"effect\": \"ask\" }` to `entries` in `~/.config/cmoniq/agent-settings.json` and show the output of `rizzstructions ide settings plan`.",
  "- Run `rizzstructions ide settings approve` only after the developer agrees. The prompt then holds for every project on this computer.",
]

/** Renders the human/agent-readable structured Markdown onboarding guide. */
export function renderOnboardGuide(report: OnboardReport): string {
  const gitSummary = !report.git.isGitRepo
    ? "non-git directory (path matcher only)"
    : report.git.isNestedProject
      ? `nested project in git repo "${report.git.repoName}" at "${report.git.relativePathFromRepoRoot}"`
      : `git repository root "${report.git.repoName}"`

  const hasRuleFiles = report.ruleFiles.length > 0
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
    `- **Rule files:** ${report.ruleFiles.length > 0 ? `${report.ruleFiles.length} (step 3c)` : "none"}`,
    `- **Top-level directories:** ${report.signals.topLevelDirs.length > 0 ? report.signals.topLevelDirs.join(", ") : "none"}`,
    `- **Playbook config dir:** \`${report.configDir}\` (targets.json=${report.playbook.targetsJsonExists ? "present" : "missing"}, registered=${report.playbook.targetAlreadyRegistered ? "yes" : "no"})`,
    "",
    "## 2. Authoring Rules",
    ...report.authoringRules.map((rule) => `- ${rule}`),
    "",
    "## 3. Exact Playbook Write Commands",
    "",
    ...(report.playbook.targetAlreadyRegistered
      ? [
          `**Stop: the playbook already holds a handbook \`${report.projectId}\`. The commands below replace it as a whole, with its rules and its skill.**`,
          `- If it belongs to this project, leave them out: run \`${report.commands.check}\` and correct only what it lists.`,
          `- If it belongs to another project, choose another id: \`rizzstructions onboard ${shellQuote(report.projectDir)} --id <project-id>\`.`,
          "",
        ]
      : []),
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
    ...(hasRuleFiles ? renderRuleStep(report) : []),
    `### Step ${hasRuleFiles ? "3d" : "3c"} — Register the project handbook and conditional instructions`,
    "```bash",
    report.commands.targetSet,
    "```",
    "",
    "## 4. Exact Verification Commands (run both before finishing)",
    "```bash",
    report.commands.validate,
    report.commands.check,
    "```",
    `- \`validate --json\` must return \`"ok": true\`.`,
    "- `onboard --check` must end with exit code 0. It lists every step that is still open, with the cause and the next command.",
    ...(hasRuleFiles ? ["", ...PERMISSION_PROMPT] : []),
  ]
  return lines.join("\n")
}

function refuse(reason: string): number {
  reportRefusal(`REFUSED: ${reason}\n  Usage: ${ONBOARD_USAGE}`, CLI_REFUSED)
  return 2
}

/** Runs `rizzstructions onboard`: the guide of a directory, its check, or the possible projects below it. */
export async function runOnboardCommand(args: readonly string[]): Promise<number> {
  const tokens = tokenize(args, VALUE_FLAGS)
  const positional = tokens.filter((t) => t.kind === "word").map((t) => t.text)
  if (positional.length > 1) {
    return refuse(`onboard accepts at most one project directory, got ${positional.length}: ${positional.join(", ")}.`)
  }
  const lacksValue = (flag: string): boolean => {
    const index = args.indexOf(flag)
    return index >= 0 && (index + 1 >= args.length || args[index + 1]!.startsWith("-"))
  }
  if (lacksValue("--id")) return refuse("--id requires a project handbook id.")
  if (lacksValue("--config")) return refuse("--config requires a directory path.")

  const explicitId = readFlag(args, "--id")
  if (explicitId !== undefined && !VALID_ID_PATTERN.test(explicitId)) {
    return refuse(`invalid project handbook id "${explicitId}" (must match ${VALID_ID_PATTERN.source}).`)
  }
  const checks = args.includes("--check")
  if (checks && explicitId !== undefined) {
    return refuse(`--check reads the handbooks that match the directory; leave out --id ${explicitId}.`)
  }

  const rawDir = positional[0] ?? process.cwd()
  const targetDir = resolve(rawDir)
  if (!existsSync(targetDir)) {
    return refuse(`project directory does not exist: ${rawDir}\n  Resolved path: ${targetDir}`)
  }
  if (!statSync(targetDir).isDirectory()) {
    return refuse(`target path is not a directory: ${rawDir}\n  Resolved path: ${targetDir}`)
  }

  const asJson = args.includes("--json")
  const givenConfig = readFlag(args, "--config")
  const configDir = givenConfig ? resolve(givenConfig) : defaultConfigDir()
  const configFlag = givenConfig ? ` --config ${shellQuote(configDir)}` : ""
  if (checks) return runCheckOnboarding({ projectDir: targetDir, configDir, configFlag }, asJson)
  if (explicitId === undefined && !showsProject(targetDir)) {
    const paths = findPossibleProjects(targetDir)
    if (paths.length > 0) {
      const rules = listRuleFiles(targetDir, readMatchingHandbooks(targetDir, configDir))
      printPossibleProjects(targetDir, paths, rules, configFlag, asJson)
      return 0
    }
  }

  const report = buildOnboardReport(targetDir, {
    ...(explicitId ? { id: explicitId } : {}),
    configDir,
  })
  if (asJson) printJson(report)
  else printResult(renderOnboardGuide(report))
  return 0
}
