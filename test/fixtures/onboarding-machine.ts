import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { runCliInProcess, type CliRunOptions, type CliRunResult } from "../in-process-cli.js"

/**
 * A computer of its own for the tests of the onboarding: an empty home directory, no playbook, and
 * no agent session in the environment.
 */
export interface OnboardingMachine {
  readonly home: string
  readonly env: NodeJS.ProcessEnv
  /** The folder in which `rizzstructions init` writes the playbook. */
  readonly playbook: string
  run(args: readonly string[], options?: CliRunOptions): Promise<CliRunResult>
  /** Writes files below the home directory; a name that ends with a slash is an empty directory. */
  put(files: Readonly<Record<string, string>>): void
  cleanup(): void
}

/** The parts of the guide that a test follows. */
export interface OnboardingGuide {
  readonly projectId: string
  readonly templates: {
    readonly rulesRelPath: string
    readonly rulesMarkdown: string
    readonly skillId: string
    readonly skillDocument: unknown
    readonly targetDocument: { readonly ruleFiles?: readonly RuleFileEntry[]; readonly conditionalInstructions: readonly { readonly id: string }[] }
  }
  readonly ruleFiles: readonly { readonly file: string }[]
  readonly commands: { readonly check: string }
}

/** An entry of `ruleFiles`, as the author of a handbook writes it. */
export type RuleFileEntry = Readonly<Record<string, string>>

/** The work of the author of a handbook; what is left out stays undone. */
export interface AuthoredParts {
  /** What becomes of each text of the templates. */
  readonly complete?: (text: string) => string
  /** The entries for the rule files of the project. */
  readonly ruleFiles?: readonly RuleFileEntry[]
}

export function makeOnboardingMachine(): OnboardingMachine {
  const home = mkdtempSync(join(tmpdir(), "rizz-onboarding-"))
  const config = join(home, ".config")
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? "",
    HOME: home,
    XDG_CONFIG_HOME: config,
    XDG_STATE_HOME: join(home, ".local", "state"),
    CMONIQ_TOOLS_FILE: join(config, "cmoniq", "cmoniq-tools.json"),
  }
  return {
    home,
    env,
    playbook: join(config, "rizzstructions"),
    run: (args, options = {}) => runCliInProcess(args, { ...options, env: { ...env, ...options.env } }),
    put: (files) => {
      for (const [name, text] of Object.entries(files)) {
        const path = join(home, name)
        mkdirSync(name.endsWith("/") ? path : dirname(path), { recursive: true })
        if (!name.endsWith("/")) writeFileSync(path, text, "utf8")
      }
    },
    cleanup: () => rmSync(home, { recursive: true, force: true }),
  }
}

/** Runs a command that has to succeed and reads its JSON document. */
export async function readJson<T>(machine: OnboardingMachine, args: readonly string[], options?: CliRunOptions): Promise<T> {
  const answer = await machine.run([...args, "--json"], options)
  assert.equal(answer.status, 0, answer.stdout + answer.stderr)
  return JSON.parse(answer.stdout) as T
}

/** Writes the handbook of a directory with the templates of the guide and the work of the author. */
export async function followGuide(
  machine: OnboardingMachine,
  dir: string,
  { complete = (text) => text, ruleFiles }: AuthoredParts = {},
): Promise<OnboardingGuide> {
  const guide = await readJson<OnboardingGuide>(machine, ["onboard", dir])
  const { templates, projectId } = guide
  const { ruleFiles: _entries, ...handbook } = templates.targetDocument
  mkdirSync(dirname(join(machine.playbook, templates.rulesRelPath)), { recursive: true })
  writeFileSync(join(machine.playbook, templates.rulesRelPath), complete(templates.rulesMarkdown), "utf8")
  for (const [args, document] of [
    [["skill", "set", templates.skillId], templates.skillDocument],
    [["targets", "set", projectId], { ...handbook, ruleFiles }],
  ] as const) {
    const written = await machine.run([...args, "--stdin"], { stdin: complete(JSON.stringify(document)) })
    assert.equal(written.status, 0, written.stdout + written.stderr)
  }
  return guide
}
