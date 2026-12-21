import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { evaluateCliInstructions, type CliInstructionEvent, type TargetRegistry } from "../../src/index.js"

/**
 * The fixture of the tests of the CLI of rizzstructions.
 *
 * The registry of the fixture has the three layers of the real one: the project handbook,
 * the domain that crosses the projects, and the conditional instructions that speak on a
 * moment. The tests of the CLI and the tests of the Antigravity hook share it, so it
 * lives here and not in one of them.
 */
/**
 * A registry with the three layers of the real one: the project handbook, the domain
 * that crosses the projects, and the conditional instructions that speak on a moment. Proves TST-RIZ-029 — the system requirements whose proof this suite carries.*/
export const REGISTRY: TargetRegistry = {
  general: {
    description: "The rules that hold everywhere.",
  },
  targets: {
    harness: {
      description: "The OpenCode setup of this machine.",
      scopes: {
        develop: {
          rules: "targets/harness/AGENTS.md", rulesBrief: "Brief rules (targets/harness/AGENTS.md)", rulesNudge: "Nudge rules (targets/harness/AGENTS.md)",
          match: {
            paths: ["02_configs/opencode/simon-harness"],
            keywords: ["opencode", "rizzstructions"],
          },
          conditionalInstructions: [
            {
              id: "validate-after-edit",
              label: "harness validation reminder",
              on: "prompt",
              priority: "normal",
              trigger: { when: { promptMatches: "plugin|AGENTS\\.md" }, followUpAction: "Run the validator." },
              forms: { full: "Harness reminder: run the validator.", brief: "Harness reminder: run the validator.", nudge: "Harness reminder: run the validator." },
            },
            {
              id: "switched-off",
              label: "a conditional instruction that is switched off",
              enabled: false,
              on: "prompt",
              trigger: { when: { promptMatches: "plugin" }, followUpAction: "This conditional instruction must never be spoken." },
              forms: { full: "This conditional instruction must never be spoken.", brief: "This conditional instruction must never be spoken.", nudge: "This conditional instruction must never be spoken." },
            },
          ],
        },
      },
    },
  },
  domains: {
    "technical-writing": {
      description: "Technical writing craft.",
      rules: "domains/technical-writing/AGENTS.md", rulesBrief: "Brief rules (domains/technical-writing/AGENTS.md)", rulesNudge: "Nudge rules (domains/technical-writing/AGENTS.md)",
      match: {
        keywords: ["docusaurus"],
        paths: ["05_documentation/docs/"],
      },
      conditionalInstructions: [
        {
          id: "docusaurus-link-check",
          label: "docusaurus fast link check",
          on: "tool.after",
          priority: "normal",
          trigger: { when: { tools: ["edit", "write"], pathContains: ["05_documentation/docs/"] }, followUpAction: "Run the fast link check." },
          forms: { full: "Docusaurus docs edited — run the fast link check.", brief: "Docusaurus docs edited — run the fast link check.", nudge: "Docusaurus docs edited — run the fast link check." },
        },
        {
          id: "docs-build-reminder",
          label: "docusaurus build reminder",
          on: "tool.after",
          priority: "high",
          trigger: { when: { tools: ["edit"], pathContains: ["05_documentation/docs/"] }, followUpAction: "Run the Docusaurus build before pushing." },
          forms: { full: "Run the Docusaurus build before pushing.", brief: "Run the Docusaurus build before pushing.", nudge: "Run the Docusaurus build before pushing." },
        },
      ],
    },
  },
}

export const DOCS_PATH = "05_documentation/docs/intro.md"
export const WINDOWS_DOCS_PATH = "\\\\wsl.localhost\\Ubuntu\\home\\hmg70_simon\\sample-app\\05_documentation\\docs\\intro.md"

export const CLI = fileURLToPath(new URL("../../src/cli.js", import.meta.url))

export interface Fixture {
  readonly configDir: string
  readonly stateDir: string
  cleanup(): void
}

export function writeFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), "rizz-instruction-cli-"))
  const configDir = join(root, "config")
  const stateDir = join(root, "state")
  writeFileSync(join(root, "targets.json"), JSON.stringify(REGISTRY, null, 2))
  return {
    configDir: root,
    stateDir,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

export function evaluate(event: CliInstructionEvent, facts: Partial<Record<"tool" | "path" | "prompt" | "repo", string>>, configDir: string) {
  return evaluateCliInstructions({ event, configDir, ...facts })
}

export function runInstruction(
  args: string[],
  options: { input?: string; stateDir?: string } = {},
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, "hook", ...args], {
    encoding: "utf8",
    input: options.input ?? "",
    env: {
      ...process.env,
      // The tests of the CLI exercise the local evaluation: no service of the machine answers
      // them and none is started for them. The named url is emptied, because a machine that
      // runs a service would otherwise let it answer the test.
      RIZZSTRUCTIONS_SERVICE_URL: "",
      RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
      ...(options.stateDir ? { RIZZSTRUCTIONS_STATE_DIR: options.stateDir } : {}),
    },
  })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}
