/**
 * The templates that `rizzstructions onboard` prints: the project handbook, its skill and its
 * conditional instruction (`SRQ-RIZ-077`).
 *
 * What only the author can find out stands in the templates as a placeholder. Every placeholder comes
 * from the list below, so that the check of the onboarding knows each one that is left (`SRQ-RIZ-096`).
 */
import { join, relative } from "node:path"
import { holdsSourceCode } from "./authoring-rules.js"
import type { ContributionGuide } from "./contribution-guides.js"
import type { ProjectInspection } from "./inspect.js"

/** The fixed beginning of every placeholder; examples and explanations may follow it. */
export const PLACEHOLDERS = {
  invariants: "Document non-obvious invariants verified by reading the actual files",
  testedOutput: "State explicitly whether tests import raw source",
  idioms: "Document non-obvious code-level idioms",
  unwrittenRules: "Document the rules that no single file shows",
  testCommands: "Document the focused build, typecheck, and test commands",
  singleTest: "Document the exact single-file or single-test filter command",
  fileCheck: "Document how a changed file is checked here",
  testCommand: "the project's focused single-file or single-package test command",
  ownCheck: "the project's own check for a changed file",
} as const

/** The file of the example where the directory holds none yet. */
const EXAMPLE_FILE = "README.md"
/** How many rule files the handbook names; in a large repository the others lie next to the work they hold for. */
const NAMED_RULE_FILES = 5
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

/** The binding rules of one contribution guide, with the number of the ones that the scan left out. */
function listRulesOf({ path, bindingRules, omittedRules }: ContributionGuide): string[] {
  if (bindingRules.length === 0) return ["- no binding rule recognised"]
  return [...bindingRules.map((rule) => `- ${rule}`), ...(omittedRules > 0 ? [`- and ${omittedRules} more in \`${path}\``] : [])]
}

/** The rules of the project's own contribution guides; empty when the project has no guide. */
export function listProjectRules(info: ProjectInspection): string[] {
  const guides = info.signals.contributionGuides
  if (guides.length === 0) return []
  return [
    "## Rules of the project",
    ...guides.flatMap((guide) => [
      `Read \`${guide.path}\` in full; its sentences that read as binding:`,
      ...listRulesOf(guide),
      "",
    ]),
  ]
}

/** The parts of the handbook template that describe source code. */
const RULES_TEMPLATE_FOR_CODE = [
  "## Architecture Gotchas",
  `- ${PLACEHOLDERS.invariants} (for example codegen, build-transform/mangling configs and which files actually hold maps, generated artifacts, build post-processing checks, runtime/package splits such as browser vs. server bundles, shared extension hooks/plugin lifecycles, or workspace dependency constraints) that source edits must keep in sync.`,
  `- ${PLACEHOLDERS.testedOutput} (\`src/\`) or compiled build output (\`lib/\` / \`dist/\`), and whether a build step must run before tests so edits are never tested against stale artifacts.`,
  "",
  "## Code Idioms & Conventions",
  `- ${PLACEHOLDERS.idioms} from the core entry points and addons (intentional shortcuts/hacks, hook-chaining patterns, style/type/lint boundaries, and compatibility shims) so reviewers and editors do not treat deliberate repository idioms as bugs.`,
  "- Keep changes minimal and scoped to the task; verify behavior with focused tests after edits.",
  "",
] as const
/** What takes their place in a directory without source code. */
const RULES_TEMPLATE_WITHOUT_CODE = [
  "## Conventions",
  `- ${PLACEHOLDERS.unwrittenRules} (for example where a new file belongs, how files are named, and what stays untouched).`,
  "- Keep changes minimal and scoped to the task.",
  "",
] as const

/** Where the project states its rules: the files keep them, and the handbook does not repeat them. */
function nameRuleFiles(ruleFiles: readonly string[]): string[] {
  if (ruleFiles.length === 0) return []
  const named = ruleFiles.slice(0, NAMED_RULE_FILES).map((file) => `\`${file}\``).join(", ")
  const more = ruleFiles.length > NAMED_RULE_FILES ? ` and ${ruleFiles.length - NAMED_RULE_FILES} more` : ""
  return [
    "## Rules of the project",
    `- Rule files: ${named}${more}. Before the first change, read every one that holds for the folder you work in.`,
    "",
  ]
}

/** The entries that show how a rule goes into the handbook; `targets set` refuses them until they are filled in. */
function buildRuleEntries([file]: readonly string[]): Record<string, unknown> {
  if (file === undefined) return {}
  return {
    ruleFiles: [
      { file, quote: "<a rule of this file, word for word>", path: "<the file or folder in which an agent can break it>" },
      { file, quote: "<another rule of this file, word for word>", command: "<the command with which an agent can break it>" },
    ],
  }
}

/** The rules file of the handbook. */
function buildRulesMarkdown(info: ProjectInspection, ruleFiles: readonly string[]): string {
  const { projectId, projectDir, signals } = info
  const code = holdsSourceCode(info)
  return [
    `# ${projectId} — Project Handbook`,
    "",
    signals.description ?? (code ? `Architecture and verification rules for ${projectId}.` : `Working rules for ${projectId}.`),
    "",
    ...nameRuleFiles(ruleFiles),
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
          ...(signals.testCommands.length > 0 ? [] : [`- ${PLACEHOLDERS.testCommands} before editing.`]),
          `- ${PLACEHOLDERS.singleTest} (for example \`--grep\`, \`-k\`, or a direct test path) and any runtime requirements (for example Node/Python version flags) verified against the actual workspace.`,
        ]
      : [`- ${PLACEHOLDERS.fileCheck}, with the exact command where one exists.`]),
    "",
  ].join("\n")
}

/** Builds the handbook, the skill and the conditional instruction that the author completes. */
export function buildTemplates(info: ProjectInspection, ruleFiles: readonly string[]): OnboardTemplates {
  const { projectId, projectDir, signals, suggestedMatch, playbook } = info
  const rulesRelPath = `targets/${projectId}/AGENTS.md`
  const rulesAbsPath = join(playbook.configDir, rulesRelPath)
  const code = holdsSourceCode(info)
  const checkPlaceholder = code ? PLACEHOLDERS.testCommand : PLACEHOLDERS.ownCheck
  const sourceDir = signals.sourceDirs[0]
  const triggerPath = sourceDir ? `${sourceDir}/` : suggestedMatch.paths[0] ?? projectDir
  const sample = signals.sampleFilePath ? relative(projectDir, signals.sampleFilePath) : undefined
  const examplePath = sample && (!sourceDir || sample.startsWith(sourceDir)) ? sample : join(sourceDir ?? "", EXAMPLE_FILE)
  const skillId = `${projectId}-workflow`

  const rulesMarkdown = buildRulesMarkdown(info, ruleFiles)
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
    ...buildRuleEntries(ruleFiles),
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
        example: { path: examplePath },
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
