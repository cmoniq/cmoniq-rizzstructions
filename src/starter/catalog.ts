/**
 * Minimal neutral starter playbook catalog for public `rizzstructions` installs.
 *
 * Out of the box, only `breath-and-align` is enabled. Neutral craft reminders and craft
 * domains are strictly opt-in so a standalone install stays quiet and non-invasive.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import type { DomainSpec, GeneralReminderSpec, TargetRegistry } from "../targets/types.js"

export interface StarterDomainTemplate {
  readonly id: string
  readonly spec: DomainSpec
  readonly rulesMarkdown: string
}

export interface StarterPackSummary {
  readonly id: string
  readonly kind: "reminder" | "domain"
  readonly defaultEnabled: boolean
  readonly summary: string
}

export const DEFAULT_REMINDER: GeneralReminderSpec = {
  id: "breath-and-align",
  title: "BREATH & ALIGN",
  enabled: true,
  priority: "high",
  forms: {
    full: "Pause and breathe deeply before your next action. Check whether you are still aligned with every active instruction, request boundary, and verification requirement — and ask yourself what detail or obligation you might have forgotten.",
    brief: "Pause and check alignment with your active instructions. What detail might you have missed?",
    nudge: "Pause, breathe, and check alignment with your active instructions.",
  },
}

export const OPT_IN_REMINDERS: Readonly<Record<string, GeneralReminderSpec>> = {
  "simplicity-first": {
    id: "simplicity-first",
    title: "SIMPLICITY FIRST (KISS & YAGNI)",
    enabled: true,
    priority: "high",
    situation: "you start to work on a request",
    triggers: [{ contractPhases: ["working"] }],
    forms: {
      full: "Default to the simplest mechanism that solves today's actual problem. Never add a second mode, flag, fallback, or abstraction layer without a concrete failure of the first; wait for three real uses before extracting helpers; prefer deleting dead complexity over adding logic around it.",
      brief: "Use the simplest mechanism that holds today (KISS/YAGNI). Avoid speculative flags or abstractions; prefer deletion over adding layers.",
      nudge: "Keep it simple (KISS/YAGNI): one mechanism until it fails today; prefer deletion.",
    },
  },
  "delete-superseded-code": {
    id: "delete-superseded-code",
    title: "DELETE SUPERSEDED CODE",
    enabled: true,
    priority: "normal",
    situation: "you start to work on a request",
    triggers: [{ contractPhases: ["working"] }],
    forms: {
      full: "Whenever you replace or retire a method, flag, fallback path, test, or doc section, delete the superseded artifact in the same change — never leave dead compatibility shims or dormant fallback branches behind.",
      brief: "Delete superseded code, fallback branches, tests, and docs in the same change — leave no dead shims behind.",
      nudge: "Delete superseded code, fallbacks, and docs in the same change.",
    },
  },
}

export const OPT_IN_DOMAINS: Readonly<Record<string, StarterDomainTemplate>> = {
  "general-development": {
    id: "general-development",
    spec: {
      description: "Cross-project software architecture, KISS/YAGNI, and maintainable code boundaries.",
      rules: "domains/general-development/AGENTS.md",
      rulesBrief:
        "Prefer proven tools over bespoke glue, keep boundaries reversible, favour clarity over cleverness, guard public API/export boundaries and unmodified callers, and design CLIs with machine-readable --json output.",
      rulesNudge: "Keep code clear, reversible, and boring; guard public exports, unmodified callers, and --json CLIs.",
      match: { keywords: ["architecture", "refactor", "build vs buy", "cli design"] },
    },
    rulesMarkdown: [
      "# General Development Craft",
      "",
      "- Prefer well-maintained, tested tools over bespoke glue.",
      "- Keep dependencies boring and reversible behind thin boundaries.",
      "- Optimize for clarity over cleverness: explicit failure modes and small cohesive modules.",
      "- Guard public API and contract permanence: keep new helpers private until a public contract is needed, avoid hooking internal third-party APIs, and treat exported symbols, CLI flags, and config keys as long-term surface.",
      "- Inspect sibling implementations, package exports, and emitted build artifacts whenever touching shared helpers, entry points, or public exports.",
      "- Check blast radius on unmodified callers and default paths: keep default/off paths low-overhead, restore mutated global state in `finally`, and verify links and anchors when editing documentation.",
      "- Build user-facing CLIs with machine-readable `--json` output on stdout and diagnostics on stderr.",
      "",
    ].join("\n"),
  },
  "testing-and-reliability": {
    id: "testing-and-reliability",
    spec: {
      description: "Fast deterministic tests, boundary coverage, and reproduction-first bugfixes.",
      rules: "domains/testing-and-reliability/AGENTS.md",
      rulesBrief:
        "Reproduce bugs with a failing test before fixing; test real contracts, negative-path invariance, sibling parity, and patch branch coverage in hermetic fixtures; run targeted tests while iterating and the full suite pre-commit; never weaken assertions to force green.",
      rulesNudge:
        "Reproduce before fixing; verify negative-path invariance, patch branch coverage, and sibling parity hermetically.",
      match: { keywords: ["unit test", "bugfix", "repro", "flaky", "regression"] },
    },
    rulesMarkdown: [
      "# Testing & Reliability Craft",
      "",
      "- Reproduce reported bugs with a minimal failing test before editing production code.",
      "- Test contracts, boundary inputs, and negative paths in hermetic temporary workspaces — explicitly verify that non-matching or opt-out inputs stay untouched (no unintended mutations or side effects).",
      "- Audit sibling patterns and every new branch in your diff so patch coverage covers error, fallback, and edge paths without leaving dead branches; verify doc links and anchors when updating docs.",
      "- Keep iteration fast and clean: run targeted tests while iterating and the full affected suite once before committing; keep ad-hoc scratch probes outside the repository tree or remove them before finishing.",
      "- Avoid flaky sleeps and ambient state; never weaken assertions to force tests green.",
      "",
    ].join("\n"),
  },
  "requirements-engineering": {
    id: "requirements-engineering",
    spec: {
      description: "Clear, verifiable, singular requirements and explicit scope boundaries.",
      rules: "domains/requirements-engineering/AGENTS.md",
      rulesBrief: "Write singular, verifiable requirements with explicit boundaries and non-goals; clarify ambiguous terms before implementation.",
      rulesNudge: "Keep requirements singular, testable, and free of ambiguity before coding.",
      match: { keywords: ["requirement", "specification", "use case", "acceptance criteria"] },
    },
    rulesMarkdown: `# Requirements Engineering Craft\n\n- State one observable, verifiable behaviour per requirement.\n- Separate problem/why (PRD) from design/how (RFC) and immutable trade-off decisions (ADR).\n- Resolve ambiguity and define explicit non-goals before implementation.\n`,
  },
  "technical-writing": {
    id: "technical-writing",
    spec: {
      description: "Clear, scannable engineering documentation with zero broken links.",
      rules: "domains/technical-writing/AGENTS.md",
      rulesBrief: "Separate tutorials, how-tos, references, and explanations; document verified truth over aspiration; keep links valid and prose concise.",
      rulesNudge: "Keep docs concise, truthful, well-structured, and free of broken links.",
      match: { keywords: ["documentation", "readme", "quickstart", "runbook"] },
    },
    rulesMarkdown: `# Technical Writing Craft\n\n- Separate How-to guides, Reference tables, Explanations, and Tutorials.\n- Document verified behaviour honestly; mark drafts clearly.\n- Lead with the conclusion, prefer tables for comparisons, and verify every link.\n`,
  },
  "web-design": {
    id: "web-design",
    spec: {
      description: "Accessible, semantic, responsive web interfaces (WCAG 2.2 AA).",
      rules: "domains/web-design/AGENTS.md",
      rulesBrief: "Use semantic HTML, clear visual hierarchy, WCAG AA contrast (4.5:1 text / 3:1 UI), non-colour state indicators, and fluid responsive layouts.",
      rulesNudge: "Use semantic HTML, WCAG AA contrast, visible focus states, and fluid layouts.",
      match: { keywords: ["css", "html", "frontend", "wcag", "accessibility", "responsive ui"] },
    },
    rulesMarkdown: `# Web Design & Accessibility Craft\n\n- Establish clear hierarchy with size, weight, and spacing before adding decoration.\n- Meet WCAG AA contrast (4.5:1 body text, 3:1 UI controls) and never convey state by colour alone.\n- Prefer semantic HTML elements, visible keyboard focus rings, and fluid responsive CSS Grid/Flexbox layouts.\n`,
  },
}

/** Catalogue of every starter pack (default and opt-in). */
export function listStarterPacks(): StarterPackSummary[] {
  return [
    { id: DEFAULT_REMINDER.id, kind: "reminder", defaultEnabled: true, summary: "Always-on gentle alignment check" },
    ...Object.values(OPT_IN_REMINDERS).map((r) => ({
      id: r.id,
      kind: "reminder" as const,
      defaultEnabled: false,
      summary: r.title,
    })),
    ...Object.values(OPT_IN_DOMAINS).map((d) => ({
      id: d.id,
      kind: "domain" as const,
      defaultEnabled: false,
      summary: d.spec.description ?? d.id,
    })),
  ]
}

/** Build a neutral `TargetRegistry` with `breath-and-align` plus any explicitly requested opt-in packs. */
export function buildStarterRegistry(options: { packs?: readonly string[] } = {}): {
  registry: TargetRegistry
  domainFiles: Record<string, string>
  unknownPacks: string[]
} {
  const reminders: GeneralReminderSpec[] = [DEFAULT_REMINDER]
  const domains: Record<string, DomainSpec> = {}
  const domainFiles: Record<string, string> = {}
  const unknownPacks: string[] = []
  const seen = new Set<string>([DEFAULT_REMINDER.id])

  for (const rawId of options.packs ?? []) {
    const id = rawId.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    if (OPT_IN_REMINDERS[id]) {
      reminders.push(OPT_IN_REMINDERS[id])
    } else if (OPT_IN_DOMAINS[id]) {
      const template = OPT_IN_DOMAINS[id]
      domains[id] = template.spec
      if (template.spec.rules) domainFiles[template.spec.rules] = template.rulesMarkdown
    } else {
      unknownPacks.push(id)
    }
  }

  return {
    registry: {
      general: {
        description: "Baseline instructions active in every session.",
        reminders,
      },
      targets: {},
      ...(Object.keys(domains).length > 0 ? { domains } : {}),
    },
    domainFiles,
    unknownPacks,
  }
}

/**
 * Write a starter playbook (`targets.json` + selected domain rule files) into `dir`.
 *
 * With `preserveExisting` every file that is already there stays as it is: the starter playbook is
 * a beginning, not a rule that overwrites the rules of the developer.
 */
export function materializeStarterPlaybook(
  dir: string,
  options: { packs?: readonly string[]; preserveExisting?: boolean } = {},
): { targetsPath: string; writtenFiles: string[]; unknownPacks: string[]; targetsPreserved: boolean } {
  const { registry, domainFiles, unknownPacks } = buildStarterRegistry(options)
  const targetsPath = join(dir, "targets.json")
  const files: [path: string, content: string][] = [
    [targetsPath, `${JSON.stringify(registry, null, 2)}\n`],
    ...Object.entries(domainFiles).map(([rel, content]): [string, string] => [join(dir, rel), content]),
  ]
  const writtenFiles: string[] = []
  for (const [path, content] of files) {
    if (options.preserveExisting === true && existsSync(path)) continue
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content, "utf8")
    writtenFiles.push(path)
  }
  return { targetsPath, writtenFiles, unknownPacks, targetsPreserved: !writtenFiles.includes(targetsPath) }
}
