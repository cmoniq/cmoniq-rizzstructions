/**
 * Lists the rule files of a directory with what its project handbook holds for each of them
 * (`SRQ-RIZ-097`).
 */
import { realpathSync } from "node:fs"
import { dirname, join, relative, sep } from "node:path"
import { validateRegistryForSave } from "../targets/registry-validation.js"
import { normalizeTargetScopes, readTargetRegistry } from "../targets/registry.js"
import type { InstructionExample, RuleFileReason, TargetRegistry } from "../targets/types.js"
import { findHandbookIds, findHandbooks, type ProjectHandbook } from "./find-handbooks.js"
import { findRuleFiles } from "./find-rule-files.js"

/** A rule that a project handbook quotes from a file, with the command, the path or the written text at which it arrives. */
export interface TakenRule extends InstructionExample {
  /** The conditional instruction that shows the quote. */
  readonly id: string
  readonly handbook: ProjectHandbook
  /** The path of the file, relative to the folder of the handbook. */
  readonly file: string
  readonly quote: string
  /** Why every change at the place needs the rule. */
  readonly reason?: string
}

/** Why no rule was taken from a section of a rule file, from a rule file without a heading, or from a whole folder. */
export interface ReasonForRuleFile {
  readonly section?: string
  readonly folder?: string
  readonly reason: string
}

/** A rule file with the rules that were taken from it, and the reasons why no rule was taken. */
export interface RuleFile {
  readonly file: string
  readonly rules: readonly Omit<TakenRule, "file" | "handbook">[]
  readonly reasons: readonly ReasonForRuleFile[]
}

/** The rule files of a directory, and the time after which the search stopped when it could not read every folder. */
export interface RuleFileList {
  readonly ruleFiles: readonly RuleFile[]
  /** The rule files in subdirectories with a project handbook of their own, by the id of that handbook. */
  readonly ruleFilesOfOtherHandbooks?: Readonly<Record<string, readonly string[]>>
  readonly ruleFileSearchStoppedAfterMs?: number
}

/** The playbook, and the project handbooks in it that match the directory. */
export interface MatchingHandbooks {
  readonly configDir: string
  readonly registry: TargetRegistry
  readonly found: readonly ProjectHandbook[]
}

/** The project handbooks that match the directory; undefined without a playbook that can be read. */
export function readMatchingHandbooks(projectDir: string, configDir: string): MatchingHandbooks | undefined {
  const registry = readTargetRegistry(configDir)
  if (!registry || !validateRegistryForSave(registry).ok) return undefined
  return { configDir, registry, found: findHandbooks(registry, configDir, projectDir) }
}

/** The rules that the project handbooks quote from files of the project, in the order of the handbooks. */
export function listTakenRules({ registry, found }: MatchingHandbooks): TakenRule[] {
  return found.flatMap((handbook) =>
    normalizeTargetScopes(registry.targets![handbook.id]!).develop.conditionalInstructions.flatMap(({ id, quotedFrom, forms, example, reason }) =>
      quotedFrom ? [{ id, handbook, file: quotedFrom, quote: forms.full, ...(reason !== undefined ? { reason } : {}), ...example }] : [],
    ),
  )
}

/** The path of a file as the handbook names it. */
export function nameIn(handbook: ProjectHandbook, path: string): string {
  return relative(handbook.dir, path).split(sep).join("/")
}

/** What an entry of the handbook says about the file: it names the file itself or a folder above it, and a folder has no section. */
function reasonFor(file: string, { file: named, section, reason }: RuleFileReason): ReasonForRuleFile | undefined {
  const place = named.replace(/\/+$/, "")
  if (file === place) return { ...(section !== undefined ? { section } : {}), reason }
  return file.startsWith(`${place}/`) && section === undefined ? { folder: named, reason } : undefined
}

/** The files of the project, and apart from them the ones in a subdirectory with a project handbook of its own. */
function splitByHandbook(files: readonly string[], projectDir: string, { configDir, registry, found }: MatchingHandbooks) {
  const playbook = realpathSync(configDir) + sep
  const own: string[] = []
  const others: Record<string, string[]> = {}
  for (const file of files) {
    const path = join(projectDir, file)
    // The texts of the playbook are no rules that the project states.
    if (realpathSync(path).startsWith(playbook)) continue
    const ids = dirname(path) === projectDir ? [] : findHandbookIds(registry, configDir, dirname(path))
    const other = ids.filter((id) => !found.some((handbook) => handbook.id === id)).at(-1)
    if (other === undefined) own.push(file)
    else (others[other] ??= []).push(file)
  }
  return { own, others }
}

/** The rule files of the directory; without a playbook the list holds the files alone. */
export function listRuleFiles(projectDir: string, handbooks: MatchingHandbooks | undefined): RuleFileList {
  const { files, stoppedAfterMs } = findRuleFiles(projectDir)
  const { own, others } = handbooks ? splitByHandbook(files, projectDir, handbooks) : { own: files, others: {} }
  const taken = handbooks ? listTakenRules(handbooks) : []
  const reasons = (handbooks?.found ?? []).flatMap((handbook) =>
    // A reason for a file, a folder or a command names no rule file.
    (handbooks!.registry.targets![handbook.id]!.ruleFiles ?? []).flatMap((entry) => ("file" in entry ? [{ handbook, entry }] : [])),
  )
  return {
    ruleFiles: own.map((file) => {
      const path = join(projectDir, file)
      return {
        file,
        rules: taken
          .filter((rule) => rule.file === nameIn(rule.handbook, path))
          .map(({ file: _file, handbook: _handbook, ...rule }) => rule),
        reasons: reasons.flatMap(({ handbook, entry }) => reasonFor(nameIn(handbook, path), entry) ?? []),
      }
    }),
    ...(Object.keys(others).length > 0 ? { ruleFilesOfOtherHandbooks: others } : {}),
    ...(stoppedAfterMs !== undefined ? { ruleFileSearchStoppedAfterMs: stoppedAfterMs } : {}),
  }
}
