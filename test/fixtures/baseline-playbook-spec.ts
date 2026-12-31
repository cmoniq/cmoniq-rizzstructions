import type { TargetRegistry } from "../../src/index.js"

/**
 * Pure deterministic data specifications for the Phase 1 behavioural baseline fixtures.
 *
 * Defines sanitized host inputs, deterministic clock, the five instruction kinds (registry skill,
 * equivalent governed rizzplay skill, handbook, reminder, momentary instruction), and the crowded
 * playbook assembled from them.
 */

export const BASELINE_EPOCH_MS = Date.UTC(2026, 11, 1, 9, 0, 0)
export const BASELINE_CLOCK_STEP_MS = 1_000

/** Sanitized host and session inputs used across every baseline test. */
export const SANITIZED_HOST = {
  cwd: "/work/sample-app",
  repo: "sample-app",
  linuxEnv: ["linux", "host-alpha"] as const,
  wslEnv: ["wsl", "host-beta"] as const,
  sessionId: "ses-baseline-01",
  promptIdPrefix: "prompt-base",
} as const

/** Stable identifiers for the five core instruction kinds and companion baseline scopes. */
export const BASELINE_IDS = {
  registrySkill: "registry-deploy",
  registrySkillDelivery: "skill:registry-deploy:full",
  registrySkillOrigin: "skill:registry-deploy",
  governedTool: "beacon",
  governedSkill: "use-beacon",
  governedSkillRule: "rizzplay:beacon:skill:use-beacon",
  disabledTool: "dormant",
  disabledToolSkillRule: "rizzplay:dormant:skill:use-dormant",
  handbook: "catalog",
  handbookRule: "rule:target:catalog",
  nestedHandbook: "catalog-billing",
  nestedHandbookRule: "rule:target:catalog-billing",
  usageManual: "ledger",
  usageManualRule: "rule:use:ledger",
  usageManualSkill: "ledger-cli",
  domain: "release-craft",
  domainRule: "rule:domain:release-craft",
  domainAlwaysSkill: "release-basics",
  overflowDomain: "overflow-craft",
  overflowDomainRule: "rule:domain:overflow-craft",
  oversizedSkill: "oversized-manual-guide",
  reminder: "steady-checks",
  reminderRule: "reminder:steady-checks",
  waitingReminder: "release-freeze",
  waitingReminderRule: "reminder:release-freeze",
  disabledReminder: "muted-note",
  disabledReminderRule: "reminder:muted-note",
  momentary: "check-migration",
  momentaryRule: "catalog:check-migration",
  requestOnlyMomentary: "request-deploy-gate",
  requestOnlyMomentaryRule: "general:request-deploy-gate",
  disabledMomentary: "disabled-guard",
  disabledMomentaryRule: "catalog:disabled-guard",
  wrongEnvHandbook: "wsl-handbook",
  wrongEnvHandbookRule: "rule:target:wsl-handbook",
  wrongEnvDomain: "wsl-craft",
  wrongEnvDomainRule: "rule:domain:wsl-craft",
  wrongEnvSkill: "wsl-only-skill",
  wrongEnvMomentary: "wsl-guard",
  wrongEnvMomentaryRule: "general:wsl-guard",
} as const

/** Shared trigger matrix so registry skill and governed rizzplay skill answer identical signals. */
export const EQUIVALENT_DEPLOY_TRIGGERS = [
  { promptMatches: "\\bdeploy\\b" },
  { commandMatches: "\\bdeployctl\\b" },
  { requestMatches: "\\bdeploy\\b" },
] as const

export const OVERFLOW_SKILL_IDS = [
  "overflow-alpha",
  "overflow-beta",
  "overflow-gamma",
  "overflow-delta",
  "overflow-epsilon",
] as const

const OVERFLOW_BODY_BYTES = 2_200
const OVERSIZED_BODY_BYTES = 11_000

/** Deterministic test clock with explicit stepping. */
export interface DeterministicClock {
  now(): number
  tick(stepMs?: number): number
  iso(): string
  reset(epochMs?: number): void
}

export function createDeterministicClock(
  startMs = BASELINE_EPOCH_MS,
  stepMs = BASELINE_CLOCK_STEP_MS,
): DeterministicClock {
  let current = startMs
  return {
    now: () => current,
    tick: (delta = stepMs) => {
      current += delta
      return current
    },
    iso: () => new Date(current).toISOString(),
    reset: (epochMs = startMs) => {
      current = epochMs
    },
  }
}

function deterministicBlock(label: string, targetBytes: number): string {
  const line = `Baseline ${label} guidance line verifying deterministic byte-budget coverage.\n`
  const repeats = Math.max(1, Math.ceil(targetBytes / Buffer.byteLength(line, "utf8")))
  return line.repeat(repeats).slice(0, targetBytes)
}

export interface BaselinePlaybookSpec {
  readonly registry: TargetRegistry
  readonly playbookFiles: Readonly<Record<string, string>>
  readonly beaconDeckFiles: Readonly<Record<string, string>>
  readonly dormantDeckFiles: Readonly<Record<string, string>>
}

export interface CrowdedPlaybookOptions {
  readonly includeOversizedSkill?: boolean
}

export function createRegistrySkillFixture() {
  return {
    entry: {
      priority: "normal" as const,
      situation: "you prepare a deployment",
      triggers: [...EQUIVALENT_DEPLOY_TRIGGERS],
      brief: "Registry deploy brief: verify release gates before deploying.",
      nudge: "Registry deploy nudge: check deploy gates.",
    },
    filePath: `domains/${BASELINE_IDS.domain}/skills/${BASELINE_IDS.registrySkill}/SKILL.md`,
    fileContent: [
      "---",
      `name: ${BASELINE_IDS.registrySkill}`,
      "description: Registry deployment checklist",
      "---",
      "# Registry Deploy Checklist",
      "Verify staged artifacts, health probes, and rollback readiness before deployment.",
    ].join("\n"),
  }
}

export function createGovernedRizzplayDeckFixture(
  overviewText = "# Beacon Deploy Skill\nVerify beacon rollout flags, health probes, and rollback readiness before deployment.\n",
): Readonly<Record<string, string>> {
  const deck = {
    schemaVersion: 1,
    tool: BASELINE_IDS.governedTool,
    version: "1.0.0",
    skills: [{
      id: BASELINE_IDS.governedSkill,
      license: "FSL-1.1-ALv2",
      title: "Using beacon deploy",
      description: { base: "Governed deployment checklist for beacon." },
      rizzplay: {
        priority: "normal",
        forms: {
          brief: "Beacon deploy brief: verify beacon rollout gates before deploying.",
          nudge: "Beacon deploy nudge: check beacon gates.",
        },
        triggers: [...EQUIVALENT_DEPLOY_TRIGGERS],
      },
      sections: [{ id: "overview", heading: "Overview", slices: [{ file: "slices/overview.md" }] }],
    }],
    reminders: [],
    conditionalInstructions: [],
  }
  return { "slices/overview.md": overviewText, "rizzdeck.json": `${JSON.stringify(deck, null, 2)}\n` }
}

export function createDormantDeckFixture(): Readonly<Record<string, string>> {
  const deck = {
    schemaVersion: 1,
    tool: BASELINE_IDS.disabledTool,
    version: "1.0.0",
    skills: [{
      id: "use-dormant",
      license: "FSL-1.1-ALv2",
      title: "Dormant tool skill",
      description: { base: "Skill owned by a disabled governed tool." },
      rizzplay: { always: true, priority: "normal", forms: { brief: "Dormant brief.", nudge: "Dormant nudge." }, triggers: [] },
      sections: [{ id: "overview", heading: "Overview", slices: [{ file: "slices/overview.md" }] }],
    }],
    reminders: [],
    conditionalInstructions: [],
  }
  return { "slices/overview.md": "# Dormant Tool\nThis disabled governed tool must never appear.\n", "rizzdeck.json": `${JSON.stringify(deck, null, 2)}\n` }
}

export function createReminderFixture(): NonNullable<TargetRegistry["general"]>["reminders"] {
  return [
    {
      id: BASELINE_IDS.reminder,
      title: "Steady checks",
      enabled: true,
      priority: "high",
      forms: { full: "Steady checks full: keep every change deterministic and verified.", brief: "Steady checks brief: keep changes verified.", nudge: "Steady checks nudge: verify changes." },
    },
    {
      id: BASELINE_IDS.waitingReminder,
      title: "Release freeze",
      enabled: true,
      priority: "normal",
      situation: "you tag a release",
      triggers: [{ commandMatches: "\\bgit tag\\b" }],
      forms: { full: "Release freeze full: confirm changelog entries before tagging.", brief: "Release freeze brief: check changelog before tag.", nudge: "Release freeze nudge: check changelog." },
    },
    {
      id: BASELINE_IDS.disabledReminder,
      title: "Muted note",
      enabled: false,
      priority: "high",
      forms: { full: "Muted note full: disabled reminder must never speak.", brief: "Muted note brief.", nudge: "Muted note nudge." },
    },
  ]
}

export function createMomentaryInstructionFixture() {
  return {
    id: BASELINE_IDS.momentary,
    label: "Check migration",
    on: ["prompt", "tool.after"] as const,
    priority: "normal" as const,
    trigger: { when: { commandMatches: "\\bmigrate\\b" }, followUpAction: "Verify the migration rollback script before applying." },
    until: "step-end" as const,
    forms: { full: "Check migration full: review forward and rollback SQL steps.", brief: "Check migration brief: review SQL rollback.", nudge: "Check migration nudge: verify rollback SQL." },
  }
}

/** Assemble the realistic crowded playbook containing all five instruction kinds, scopes, env filters, and overflow skills. */
export function createCrowdedBaselinePlaybook(options: CrowdedPlaybookOptions = {}): BaselinePlaybookSpec {
  const registrySkill = createRegistrySkillFixture()
  const overflowSkills: Record<string, NonNullable<TargetRegistry["skills"]>[string]> = {}
  const playbookFiles: Record<string, string> = {
    [registrySkill.filePath]: registrySkill.fileContent,
    [`targets/${BASELINE_IDS.handbook}/AGENTS.md`]:
      "# Catalog Handbook\nCatalog full rules: validate schema migrations and keep public contracts stable.\n",
    [`targets/${BASELINE_IDS.nestedHandbook}/AGENTS.md`]:
      "# Catalog Billing Handbook\nBilling nested rules: reconcile invoice totals in integer minor units.\n",
    [`targets/${BASELINE_IDS.usageManual}/USE.md`]:
      "# Ledger Usage Manual\nLedger manual rules: pass explicit --format json to ledgerctl.\n",
    [`targets/${BASELINE_IDS.usageManual}/skills/${BASELINE_IDS.usageManualSkill}/SKILL.md`]:
      "---\nname: ledger-cli\ndescription: Ledger CLI skill\n---\n# Ledger CLI\nRun ledgerctl with --dry-run before posting entries.\n",
    [`domains/${BASELINE_IDS.domain}/AGENTS.md`]:
      "# Release Craft Domain\nRelease craft rules: verify reproducible builds before publishing.\n",
    [`domains/${BASELINE_IDS.domain}/skills/${BASELINE_IDS.domainAlwaysSkill}/SKILL.md`]:
      "---\nname: release-basics\ndescription: Release basics\n---\n# Release Basics\nTag builds only from clean commits.\n",
    [`targets/${BASELINE_IDS.wrongEnvHandbook}/AGENTS.md`]:
      "# WSL Handbook\nWSL-only handbook rules: never appear on Linux hosts.\n",
    [`domains/${BASELINE_IDS.wrongEnvDomain}/AGENTS.md`]:
      "# WSL Craft Domain\nWSL-only craft rules: never appear on Linux hosts.\n",
    [`domains/${BASELINE_IDS.wrongEnvDomain}/skills/${BASELINE_IDS.wrongEnvSkill}/SKILL.md`]:
      "---\nname: wsl-only-skill\ndescription: WSL only skill\n---\n# WSL Skill\nUse /mnt/c paths on WSL only.\n",
    [`domains/${BASELINE_IDS.overflowDomain}/AGENTS.md`]:
      "# Overflow Craft Domain\nOverflow craft rules: stress-test message byte budgets with realistic multi-section output.\n",
  }

  for (const id of OVERFLOW_SKILL_IDS) {
    overflowSkills[id] = { priority: "normal", brief: `${id} brief: keep section within byte limits.`, nudge: `${id} nudge.` }
    playbookFiles[`domains/${BASELINE_IDS.overflowDomain}/skills/${id}/SKILL.md`] =
      `---\nname: ${id}\ndescription: Overflow skill ${id}\n---\n# ${id}\n${deterministicBlock(id, OVERFLOW_BODY_BYTES)}`
  }

  const overflowDomainSkillList: string[] = [...OVERFLOW_SKILL_IDS]
  if (options.includeOversizedSkill) {
    overflowSkills[BASELINE_IDS.oversizedSkill] = {
      priority: "low",
      brief: "Oversized guide brief: read the full guide file before continuing.",
      nudge: "Oversized guide nudge.",
    }
    playbookFiles[`domains/${BASELINE_IDS.overflowDomain}/skills/${BASELINE_IDS.oversizedSkill}/SKILL.md`] =
      `---\nname: ${BASELINE_IDS.oversizedSkill}\ndescription: Oversized guide\n---\n# Oversized Guide\n${deterministicBlock(BASELINE_IDS.oversizedSkill, OVERSIZED_BODY_BYTES)}`
    overflowDomainSkillList.push(BASELINE_IDS.oversizedSkill)
  }

  const registry: TargetRegistry = {
    general: {
      description: "Baseline global rules.",
      reminders: createReminderFixture(),
      conditionalInstructions: [
        {
          id: BASELINE_IDS.requestOnlyMomentary,
          label: "Request deploy gate",
          on: ["prompt", "tool.after"],
          priority: "normal",
          trigger: { when: { requestMatches: "\\bdeploy\\b" }, followUpAction: "Confirm the deploy gate checklist once." },
          until: "turn-end",
          forms: {
            full: "Request deploy gate full: verify open deploy request constraints once.",
            brief: "Request deploy gate brief: verify deploy constraints.",
            nudge: "Request deploy gate nudge: verify deploy gate.",
          },
        },
        {
          id: BASELINE_IDS.wrongEnvMomentary,
          label: "WSL guard",
          on: ["prompt", "tool.after"],
          priority: "normal",
          env: ["wsl"],
          trigger: { when: { promptMatches: "\\binterop\\b" }, followUpAction: "Check Windows interop paths." },
          forms: { full: "WSL guard full: verify /mnt/c interop paths.", brief: "WSL guard brief.", nudge: "WSL guard nudge." },
        },
      ],
    },
    skills: {
      [BASELINE_IDS.registrySkill]: registrySkill.entry,
      [BASELINE_IDS.domainAlwaysSkill]: { brief: "Release basics brief.", nudge: "Release basics nudge." },
      [BASELINE_IDS.usageManualSkill]: { brief: "Ledger CLI brief.", nudge: "Ledger CLI nudge." },
      [BASELINE_IDS.wrongEnvSkill]: { brief: "WSL skill brief.", nudge: "WSL skill nudge." },
      ...overflowSkills,
    },
    targets: {
      [BASELINE_IDS.handbook]: {
        description: "Root catalog repository handbook.",
        match: { repos: [SANITIZED_HOST.repo], paths: ["catalog/"] },
        scopes: {
          develop: {
            rules: `targets/${BASELINE_IDS.handbook}/AGENTS.md`,
            rulesBrief: "Catalog handbook brief.",
            rulesNudge: "Catalog handbook nudge.",
            skills: [],
            conditionalInstructions: [
              createMomentaryInstructionFixture(),
              {
                id: BASELINE_IDS.disabledMomentary,
                label: "Disabled guard",
                enabled: false,
                on: ["prompt", "tool.after"],
                trigger: { when: { commandMatches: "\\bmigrate\\b" }, followUpAction: "Never runs." },
                forms: { full: "Disabled guard full.", brief: "Disabled guard brief.", nudge: "Disabled guard nudge." },
              },
            ],
          },
        },
      },
      [BASELINE_IDS.nestedHandbook]: {
        description: "Nested billing package inside catalog.",
        match: { paths: ["catalog/billing/"] },
        scopes: { develop: { rules: `targets/${BASELINE_IDS.nestedHandbook}/AGENTS.md`, rulesBrief: "Billing nested handbook brief.", rulesNudge: "Billing nested handbook nudge.", skills: [] } },
      },
      [BASELINE_IDS.usageManual]: {
        description: "External ledger CLI tool.",
        scopes: { use: { rules: `targets/${BASELINE_IDS.usageManual}/USE.md`, rulesBrief: "Ledger manual brief.", rulesNudge: "Ledger manual nudge.", skills: [BASELINE_IDS.usageManualSkill], match: { commands: ["ledgerctl"] } } },
      },
      [BASELINE_IDS.wrongEnvHandbook]: {
        description: "WSL-only project handbook.",
        env: ["wsl"],
        match: { paths: ["wsl-app/"] },
        rules: `targets/${BASELINE_IDS.wrongEnvHandbook}/AGENTS.md`,
        rulesBrief: "WSL handbook brief.",
        rulesNudge: "WSL handbook nudge.",
      },
    },
    domains: {
      [BASELINE_IDS.domain]: {
        description: "Release craft domain.",
        rules: `domains/${BASELINE_IDS.domain}/AGENTS.md`,
        rulesBrief: "Release craft brief.",
        rulesNudge: "Release craft nudge.",
        skills: [BASELINE_IDS.domainAlwaysSkill, BASELINE_IDS.registrySkill],
      },
      [BASELINE_IDS.wrongEnvDomain]: {
        description: "WSL-only craft domain.",
        env: ["wsl"],
        rules: `domains/${BASELINE_IDS.wrongEnvDomain}/AGENTS.md`,
        rulesBrief: "WSL craft brief.",
        rulesNudge: "WSL craft nudge.",
        skills: [BASELINE_IDS.wrongEnvSkill],
      },
      [BASELINE_IDS.overflowDomain]: {
        description: "Overflow craft domain for byte-budget and deferred-section verification.",
        rules: `domains/${BASELINE_IDS.overflowDomain}/AGENTS.md`,
        rulesBrief: "Overflow craft brief.",
        rulesNudge: "Overflow craft nudge.",
        skills: overflowDomainSkillList,
      },
    },
  }

  return {
    registry,
    playbookFiles,
    beaconDeckFiles: createGovernedRizzplayDeckFixture(),
    dormantDeckFiles: createDormantDeckFixture(),
  }
}
