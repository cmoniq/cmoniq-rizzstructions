/**
 * Reads the written procedures of a project - commit hooks, CI workflows and release pages - by
 * their text alone and without a language model (`SRQ-RIZ-088`).
 */
import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { opensAsImperative, splitSentences } from "./instruction-sentences.js"
import { readShellCommands } from "./read-shell-commands.js"

const HOOK_FOLDERS = [".husky", ".githooks"] as const
const HOOK_NAME = /^[a-z]+(?:-[a-z]+)+$/
const HOOK_CONFIG_NAME = /^(?:\.pre-commit-config\.yaml|lefthook\.yml)$/
const WORKFLOW_FOLDERS = [".github/workflows", ".forgejo/workflows"] as const
const WORKFLOW_NAME = /\.ya?ml$/
const RELEASE_FOLDERS = ["", "docs", ".github", "docs/contributing"] as const
/** Also tells a release page apart from the other pages in `docs/contributing`. */
export const RELEASE_NAME = /^releas(?:e|es|ing)(?:[-_ ](?:process|guide|checklist|steps|procedure))?\.(?:md|mdx|rst|adoc|txt)$/i
const NUMBERED_ITEM = /^\s*\d+[.)]\s+/

/** One file with the commands it runs, in their order and without repeats. */
export interface CommandSource {
  /** Path from the project directory, so a file above a nested project starts with `../`. */
  readonly path: string
  readonly commands: readonly string[]
}

/** One release page with its steps. */
export interface ReleasePage {
  readonly path: string
  readonly steps: readonly string[]
}

/** The written procedures of a project. */
export interface ProjectProcedures {
  readonly commitHooks: readonly CommandSource[]
  readonly ciWorkflows: readonly CommandSource[]
  readonly releasePages: readonly ReleasePage[]
}

function listFiles(dir: string, name: RegExp): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && name.test(entry.name))
      .map((entry) => join(dir, entry.name))
      .sort()
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return []
    throw error
  }
}

/** The values under the key `key` of a YAML file: `run: cmd` and the block form `run: |`. */
function readYamlValues(yaml: string, key: string): string[] {
  const keyLine = new RegExp(`^(\\s*(?:- )?)${key}:\\s*(.*)$`)
  const lines = yaml.split(/\r?\n/)
  const values: string[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const match = keyLine.exec(lines[i]!)
    if (!match) continue
    const [, indent, value] = match as unknown as [string, string, string]
    if (!/^[|>]/.test(value)) {
      values.push(value.trim().replace(/^(["'])(.*)\1$/, "$2"))
      continue
    }
    const block: string[] = []
    while (i + 1 < lines.length && (lines[i + 1]!.trim() === "" || lines[i + 1]!.search(/\S/) > indent.length)) {
      i += 1
      block.push(lines[i]!)
    }
    values.push(block.join("\n"))
  }
  return values
}

/** The commands that the steps of a workflow or of a hook configuration run. */
function readRunCommands(yaml: string): string[] {
  return [...new Set(readYamlValues(yaml, "run").flatMap(readShellCommands))]
}

/** The ids of pre-commit hooks are names and no scripts, so a hook with the id `test` stays in the list. */
function readHookConfig(yaml: string): string[] {
  return [...new Set([...readYamlValues(yaml, "id"), ...readRunCommands(yaml)])]
}

function readReleaseSteps(page: string): string[] {
  const blocks = page.split(/\r?\n(?=\s*(?:[-*+]|\d+[.)])\s)|\r?\n\s*\r?\n/)
  const numbered = blocks.filter((block) => NUMBERED_ITEM.test(block))
  return numbered.length > 0
    ? numbered.map((block) => block.replace(NUMBERED_ITEM, "").replace(/\s+/g, " ").trim())
    : splitSentences(page).filter(opensAsImperative)
}

/** Reads the procedures of the project and, for a nested project, those of its repository. */
export function readProjectProcedures(projectDir: string, repoRoot: string | null): ProjectProcedures {
  const roots = [...new Set([projectDir, repoRoot ?? projectDir])]
  const toPath = (file: string): string => relative(projectDir, file).replace(/\\/g, "/")
  const readCommands = (files: readonly string[], read: (text: string) => string[]): CommandSource[] =>
    files
      .map((file) => ({ path: toPath(file), commands: read(readFileSync(file, "utf8")) }))
      .filter((source) => source.commands.length > 0)
  const listIn = (folders: readonly string[], name: RegExp): string[] =>
    roots.flatMap((root) => folders.flatMap((folder) => listFiles(join(root, folder), name)))
  return {
    commitHooks: [
      ...readCommands(listIn(HOOK_FOLDERS, HOOK_NAME), readShellCommands),
      ...readCommands(listIn([""], HOOK_CONFIG_NAME), readHookConfig),
    ],
    ciWorkflows: readCommands(listIn(WORKFLOW_FOLDERS, WORKFLOW_NAME), readRunCommands),
    releasePages: listIn(RELEASE_FOLDERS, RELEASE_NAME)
      .map((file) => ({ path: toPath(file), steps: readReleaseSteps(readFileSync(file, "utf8")) }))
      .filter((page) => page.steps.length > 0),
  }
}

/** The procedures as Markdown; empty when the project has none. */
export function listProcedures(procedures: ProjectProcedures): string[] {
  const section = (title: string, path: string, items: readonly string[]): string[] => [
    `${title} \`${path}\`:`,
    ...items.map((item) => `- ${item}`),
    "",
  ]
  const quote = (commands: readonly string[]): string[] => commands.map((command) => `\`${command}\``)
  const lines = [
    ...procedures.commitHooks.flatMap((hook) => section("Commit hook", hook.path, quote(hook.commands))),
    ...procedures.ciWorkflows.flatMap((flow) => section("CI workflow", flow.path, quote(flow.commands))),
    ...procedures.releasePages.flatMap((page) => section("Release steps in", page.path, page.steps)),
  ]
  return lines.length > 0 ? ["## Procedures of the project", ...lines] : []
}
