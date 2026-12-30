/**
 * The check of an onboarding: what is still open for one directory (`SRQ-RIZ-094`, `SRQ-RIZ-096`, `SRQ-RIZ-098`,
 * `SRQ-RIZ-101`, `SRQ-RIZ-102`, `SRQ-RIZ-104`, `SRQ-RIZ-106`).
 *
 * The check reads the set-up itself and nothing that an agent says about it: a project handbook
 * matches the directory, every path the handbook names exists, no placeholder of the templates is left,
 * every section of a rule file has an answer, every quote stands in its file, every possible place of a rule
 * has an answer, a rule that would have shown up at many of the last commits has a reason, and every
 * conditional instruction arrives for the example that is written down with it.
 */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { detectMachineEnv } from "../core/machine-env.js"
import { matchesEnvFilter } from "../core/prompt.js"
import { validateHandbookHygiene } from "../manage/validate-handbook-hygiene.js"
import { validateRegistryForSave } from "../targets/registry-validation.js"
import { normalizeTargetScopes, readTargetRegistry } from "../targets/registry.js"
import type { TargetRegistry } from "../targets/types.js"
import { findOpenCommitSteps } from "./check-commits.js"
import { findOpenPlaceSteps } from "./check-places.js"
import { findOpenRuleSteps } from "./check-rule-files.js"
import { findHandbooks } from "./find-handbooks.js"
import { findPlaceholders } from "./find-placeholders.js"
import { detectGitInfo } from "./inspect.js"
import { listRuleFiles, type RuleFileList } from "./list-rule-files.js"
import { shellQuote } from "./shell-quote.js"
import { canBeTried, explainMissingGit, tryInstruction, waitsOnlyForText } from "./try-instruction.js"

/** One step of the onboarding that is still open. */
export interface OpenStep {
  readonly step: "handbook" | "path" | "placeholder" | "section" | "quote" | "place" | "commits" | "instruction"
  readonly summary: string
  readonly cause: string
  /** The next command, ready to run. */
  readonly next: string
}

/** The result of the check. */
export interface OnboardingCheck extends RuleFileList {
  readonly projectDir: string
  /** The file that holds the project handbooks. */
  readonly playbook: string
  /** The project handbooks that match the directory. */
  readonly handbooks: readonly string[]
  readonly openSteps: readonly OpenStep[]
  /** The conditional instructions that arrive for their example. */
  readonly arriving: readonly string[]
  /** The conditional instructions that no command, no path and no written text can bring on this computer. */
  readonly notTried: readonly string[]
}

/** Where the check looks, and how the commands it names reach the same playbook. */
export interface CheckPlace {
  readonly projectDir: string
  readonly configDir: string
  /** ` --config <dir>` for a playbook at another place than the default one, else the empty text. */
  readonly configFlag: string
}

/** The playbook, or the step that is open because no playbook can be read. */
function readPlaybook(place: CheckPlace, file: string): { readonly registry: TargetRegistry } | { readonly open: OpenStep } {
  if (!existsSync(file)) {
    return {
      open: {
        step: "handbook",
        summary: "There is no playbook yet.",
        cause: `${file} does not exist`,
        next: `rizzstructions init --yes${place.configFlag ? ` --dir ${shellQuote(place.configDir)}` : ""}`,
      },
    }
  }
  const raw = readTargetRegistry(place.configDir)
  const valid = raw ? validateRegistryForSave(raw) : undefined
  if (raw && valid?.ok) return { registry: raw }
  return {
    open: {
      step: "handbook",
      summary: "The playbook is not valid.",
      cause: valid && !valid.ok ? valid.error : `${file} holds no JSON object`,
      next: `rizzstructions validate${place.configFlag}`,
    },
  }
}

/** Checks the onboarding of a directory. */
export function checkOnboarding(place: CheckPlace): OnboardingCheck {
  const { projectDir, configDir, configFlag } = place
  const playbook = join(configDir, "targets.json")
  const nothing = { projectDir, playbook, handbooks: [], arriving: [], notTried: [] }
  const read = readPlaybook(place, playbook)
  if ("open" in read) return { ...nothing, ...listRuleFiles(projectDir, undefined), openSteps: [read.open] }

  const { registry } = read
  const found = findHandbooks(registry, configDir, projectDir)
  const ids = found.map(({ id }) => id)
  const handbooks = { configDir, registry, found }
  const rules = listRuleFiles(projectDir, handbooks)
  if (ids.length === 0) {
    const open: OpenStep = {
      step: "handbook",
      summary: "No project handbook matches the directory.",
      cause: `no handbook in ${playbook} names ${projectDir} or its repository in "match"`,
      next: `rizzstructions onboard ${shellQuote(projectDir)}${configFlag}`,
    }
    return { ...nothing, ...rules, openSteps: [open] }
  }

  // `targets set` replaces a handbook as a whole. So a fault is corrected in the file that the cause
  // names, and the next command shows whether the correction holds.
  const checkAgain = `rizzstructions onboard ${shellQuote(projectDir)} --check${configFlag}`
  const { repoRoot } = detectGitInfo(projectDir)
  const { missingPaths } = validateHandbookHygiene(registry, {
    configDir,
    projectDir,
    targetIds: ids,
    repositoryRoot: repoRoot ?? projectDir,
  })
  const ruleSteps = findOpenRuleSteps(projectDir, playbook, handbooks, rules.ruleFiles, repoRoot !== null)
  // An answer to a section often answers its places as well, so the places wait for the sections.
  const placeSteps = ruleSteps.some(({ step }) => step === "section")
    ? []
    : findOpenPlaceSteps(projectDir, playbook, handbooks, rules.ruleFiles, repoRoot)
  const commitSteps = findOpenCommitSteps(projectDir, playbook, handbooks, repoRoot)
  const openSteps: OpenStep[] = [
    ...missingPaths.map(({ owner, path }): OpenStep => ({
      step: "path",
      summary: `The path "${path}" does not exist.`,
      cause: `${owner} names it, and ${projectDir} has no such file or folder; correct the path, or begin a path outside of the project with ~ or /`,
      next: checkAgain,
    })),
    ...findPlaceholders(registry, configDir, ids).map(({ placeholder, places }): OpenStep => ({
      step: "placeholder",
      summary: `The placeholder "${placeholder}" is not replaced yet.`,
      cause: `it stands in ${places.join(" and ")}; replace it with what you find in ${projectDir}`,
      next: checkAgain,
    })),
    ...[...ruleSteps, ...placeSteps, ...commitSteps].map((open): OpenStep => ({ ...open, next: checkAgain })),
  ]

  const arriving: string[] = []
  const notTried: string[] = []
  const machineEnv = detectMachineEnv()
  for (const id of ids) {
    const { rules, conditionalInstructions } = normalizeTargetScopes(registry.targets![id]!).develop
    if (rules && !existsSync(join(configDir, rules))) {
      openSteps.push({
        step: "path",
        summary: `The rules file of the project handbook "${id}" does not exist.`,
        cause: `the handbook names "${rules}", and ${configDir} has no such file; write the rules of the project into it`,
        next: checkAgain,
      })
    }
    for (const spec of conditionalInstructions) {
      if (spec.enabled === false) continue
      if (!canBeTried(spec) || !matchesEnvFilter(spec.env, machineEnv)) {
        notTried.push(spec.id)
        continue
      }
      const open = !repoRoot && waitsOnlyForText(spec)
        ? explainMissingGit(spec, projectDir, playbook)
        : tryInstruction(spec, projectDir, playbook)
      if (open) openSteps.push({ ...open, next: checkAgain })
      else arriving.push(spec.id)
    }
  }
  return { projectDir, playbook, handbooks: ids, ...rules, openSteps, arriving, notTried }
}
