import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  compileGeneralReminderPrompts,
  compileTargetInstructions,
  readTargetRegistry,
  type ConditionalInstruction,
  type InstructionEvent,
  type TargetRegistry,
} from "../src/index.js"
import { FOCUS_STATE_NAMESPACE } from "../src/core/focus.js"
import type { SessionRuntime } from "../src/core/ledger.js"
import { priorityRank } from "../src/core/prompt.js"
import { executeUnifiedStep } from "../src/core/session-ledger.js"
import { SessionStore } from "../src/core/session-store.js"
import { refreshRizzplays } from "../src/rizzplays/refresh.js"
import { toolPromptsByOwner } from "../src/rizzplays/tool-prompts.js"
import { compileRegistrySkillCatalogue } from "../src/skills/registry-skill-catalogue.js"
import { compileUnifiedSkillInstructions } from "../src/skills/unified-skill-instruction.js"
import { compileRulePrompts } from "../src/targets/rules.js"
import { MANUALS_STATE_NAMESPACE } from "../src/targets/session-scopes.js"
import {
  BASELINE_IDS,
  materializeBaselineWorkspace,
  SANITIZED_HOST,
  type BaselineWorkspace,
} from "./fixtures/baseline-playbook-fixture.js"
import {
  createBaselineEngineHarness,
  type BaselineEngineDelivery,
} from "./fixtures/baseline-runtime-fixture.js"

/**
 * Replay equivalence suite comparing the current separate rule-engine + skill-lifecycle paths
 * against the unified per-session ledger (`src/core/session-ledger.ts`) on the Phase 1 baseline
 * workspace (`t-d2a95b`, Part 2 of 4 of `t-6c37df`).
 *
 * Production wiring is intentionally untouched here; this harness feeds identical event sequences
 * through both the legacy split harness and the unified ledger and asserts exact lifecycle parity,
 * listing every intentional discrepancy resolution with its explicit reason.
 */

interface NormalizedOutcome {
  readonly id: string
  readonly form: string
  readonly reason?: string
}

/** Normalize deliveries for order-independent comparison within a step, preserving form & reason. */
function normalizeOutcomes(deliveries: readonly BaselineEngineDelivery[]): NormalizedOutcome[] {
  return deliveries
    .map((d) => ({
      id: d.id,
      form: d.form,
      ...(d.reason ? { reason: d.reason } : {}),
    }))
    .sort((a, b) => a.id.localeCompare(b.id) || a.form.localeCompare(b.form))
}

interface UnifiedReplayHarness {
  reloadRules(program?: string): Promise<void>
  setScopes(sessionId: string, snapshot: Record<string, unknown>): void
  setFocus(sessionId: string, abilities: readonly string[], unloaded?: boolean): void
  setContract(sessionId: string, contract: Record<string, unknown>): void
  setCalledManuals(sessionId: string, manuals: readonly string[]): void
  step(
    sessionId: string,
    event: InstructionEvent,
    payload?: Record<string, unknown>,
    options?: { readonly observeOnly?: boolean; readonly noteTurn?: boolean; readonly noteTool?: boolean },
  ): Promise<{ readonly deliveries: readonly BaselineEngineDelivery[] }>
  restart(program?: string): Promise<void>
  deleteSession(sessionId: string): void
}

async function createUnifiedReplayHarness(
  workspace: BaselineWorkspace,
  options: { readonly machineEnv?: readonly string[]; readonly program?: string } = {},
): Promise<UnifiedReplayHarness> {
  const machineEnv = options.machineEnv ?? SANITIZED_HOST.linuxEnv
  const defaultProgram = options.program ?? "claude-code"
  let store = new SessionStore(workspace.clock.now)
  let rules: ConditionalInstruction[] = []

  const loadRules = async (program: string): Promise<void> => {
    const registry = readTargetRegistry(workspace.playbookDir)
    assert.ok(registry, `targets.json missing in ${workspace.playbookDir}`)
    await refreshRizzplays(workspace.env)
    const skillCat = compileRegistrySkillCatalogue(registry, workspace.playbookDir)
    const all: ConditionalInstruction[] = [
      ...compileTargetInstructions(registry, "project-handbooks", machineEnv),
      ...compileRulePrompts(registry, workspace.playbookDir, "project-handbooks", machineEnv),
      ...compileGeneralReminderPrompts(registry, { owner: "rizzstructions" }),
      ...compileUnifiedSkillInstructions(skillCat, machineEnv),
    ]
    for (const prompts of toolPromptsByOwner(workspace.env, program).values()) {
      all.push(...prompts)
    }
    rules = all.sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority))
  }

  await loadRules(defaultProgram)

  return {
    reloadRules: (program = defaultProgram) => loadRules(program),
    setScopes: (sessionId, snapshot) => store.setState(sessionId, "target", snapshot),
    setFocus: (sessionId, abilities, unloaded = false) =>
      store.setState(
        sessionId,
        FOCUS_STATE_NAMESPACE,
        unloaded || abilities.length === 0 ? { abilities: [], unloaded: true } : { abilities: [...abilities] },
      ),
    setContract: (sessionId, contract) => store.setState(sessionId, "contract", contract),
    setCalledManuals: (sessionId, manuals) => store.setState(sessionId, MANUALS_STATE_NAMESPACE, [...manuals]),
    async step(sessionId, event, payload = {}, stepOptions = {}) {
      workspace.clock.tick()
      if (stepOptions.noteTurn) store.noteUserPrompt(sessionId)
      if (stepOptions.noteTool) store.noteToolCall(sessionId)
      const rt: SessionRuntime = store.runtime(sessionId)
      const out = await executeUnifiedStep({
        rt,
        ctx: {
          sessionID: sessionId,
          event,
          payload,
          turn: rt.turn,
          toolCalls: rt.toolCalls,
          now: workspace.clock.now(),
          state: <T = unknown>(ns: string) => rt.state.get(ns) as T | undefined,
          notes: rt.notes,
        },
        event,
        rules,
        machineEnv,
        observeOnly: stepOptions.observeOnly === true,
        expiryPolicyMode: "legacy-compatible",
        sink: { pushTranscript: () => {} },
      })
      return {
        deliveries: out.deliveries.map((item) => ({
          id: item.ruleId,
          form: item.form,
          text: item.text,
          ...(item.reason ? { reason: item.reason } : {}),
        })),
      }
    },
    async restart(program = defaultProgram) {
      const exported = store.exportSessions()
      const next = new SessionStore(workspace.clock.now)
      next.importSessions(exported)
      store = next
      await loadRules(program)
    },
    deleteSession(sessionId) {
      store.clearSession(sessionId)
    },
  }
}

function rewriteReminderAndMomentary(workspace: BaselineWorkspace, reminderFull: string, momentaryFull: string): void {
  const registry = JSON.parse(readFileSync(join(workspace.playbookDir, "targets.json"), "utf8")) as TargetRegistry
  const updated: TargetRegistry = {
    ...registry,
    general: {
      ...registry.general,
      reminders: (registry.general?.reminders ?? []).map((item) =>
        item.id === BASELINE_IDS.reminder ? { ...item, forms: { ...item.forms, full: reminderFull } } : item,
      ),
    },
    targets: {
      ...registry.targets,
      [BASELINE_IDS.handbook]: {
        ...registry.targets![BASELINE_IDS.handbook]!,
        scopes: {
          ...registry.targets![BASELINE_IDS.handbook]!.scopes,
          develop: {
            ...registry.targets![BASELINE_IDS.handbook]!.scopes!.develop!,
            conditionalInstructions: (registry.targets![BASELINE_IDS.handbook]!.scopes!.develop!.conditionalInstructions ?? []).map(
              (ci) => (ci.id === BASELINE_IDS.momentary ? { ...ci, forms: { ...ci.forms, full: momentaryFull } } : ci),
            ),
          },
        },
      },
    },
  }
  workspace.rewritePlaybook("targets.json", `${JSON.stringify(updated, null, 2)}\n`)
}

const CORE_FOCUS = [`target:${BASELINE_IDS.handbook}`, `domain:${BASELINE_IDS.domain}`] as const

test("t-d2a95b: full baseline replay produces identical lifecycle outcomes between legacy split paths and unified ledger", async () => {
  const legacyWs = materializeBaselineWorkspace()
  const unifiedWs = materializeBaselineWorkspace()
  const legacy = await createBaselineEngineHarness(legacyWs)
  const unified = await createUnifiedReplayHarness(unifiedWs)
  const session = SANITIZED_HOST.sessionId

  const assertStepParity = async (
    label: string,
    event: InstructionEvent,
    payload: Record<string, unknown> = {},
    options: { readonly observeOnly?: boolean; readonly noteTurn?: boolean; readonly noteTool?: boolean } = {},
  ) => {
    const [oldOut, newOut] = await Promise.all([
      legacy.step(session, event, payload, options),
      unified.step(session, event, payload, options),
    ])
    assert.deepEqual(
      normalizeOutcomes(newOut.deliveries),
      normalizeOutcomes(oldOut.deliveries),
      `step "${label}" must produce identical deliveries, forms, and reasons`,
    )
    return { oldOut, newOut }
  }

  try {
    // 1. Focus initial load (handbook, domain, always-on reminder, domain always-on skill; waiting skills stay quiet).
    legacy.setFocus(session, [...CORE_FOCUS])
    unified.setFocus(session, [...CORE_FOCUS])
    await assertStepParity("1. focus initial", "prompt", { text: "Inspect catalog architecture" }, { noteTurn: true })

    // 2. Trigger activates momentary instruction, governed rizzplay skill, and equivalent playbook registry skill.
    await assertStepParity(
      "2. trigger",
      "tool.after",
      { tool: "bash", command: "deployctl status && migrate up", output: "ready" },
      { noteTool: true },
    )

    // 3. Unrelated step + same-turn re-trigger stay silent across both paths.
    await assertStepParity("3a. unrelated", "tool.after", { tool: "bash", command: "ls", output: "ok" }, { noteTool: true })
    await assertStepParity("3b. same-turn re-trigger", "tool.after", { tool: "bash", command: "migrate status", output: "ok" }, { noteTool: true })

    // 4. New developer turn + nudge ceiling.
    await assertStepParity("4a. new turn", "prompt", { text: "Continue verifying" }, { noteTurn: true })
    await assertStepParity("4b. new-turn nudge", "tool.after", { tool: "bash", command: "migrate status", output: "ok" }, { noteTool: true })
    await assertStepParity("4c. second same-turn nudge suppressed", "tool.after", { tool: "bash", command: "migrate status", output: "ok" }, { noteTool: true })

    // 5. Changed wording across handbook, reminder, governed rizzplay skill, and playbook registry skill.
    for (const ws of [legacyWs, unifiedWs]) {
      ws.rewritePlaybook(`targets/${BASELINE_IDS.handbook}/AGENTS.md`, "# Catalog Handbook v2\nCatalog revised rules v2.\n")
      ws.rewritePlaybook(
        `domains/${BASELINE_IDS.domain}/skills/${BASELINE_IDS.registrySkill}/SKILL.md`,
        `---\nname: ${BASELINE_IDS.registrySkill}\ndescription: Registry deploy v2\n---\nRevised registry deploy v2.\n`,
      )
      ws.rewriteBeaconDeck("slices/overview.md", "# Beacon Deploy v2\nRevised beacon deploy v2.\n")
      rewriteReminderAndMomentary(ws, "Steady checks full v2.", "Check migration full v2.")
    }
    await Promise.all([legacy.reloadRules(), unified.reloadRules()])
    await assertStepParity("5. changed wording", "tool.after", { tool: "bash", command: "ls", output: "ok" }, { noteTool: true })

    // 6. Explicit compaction recovers all active ongoing rules & both skill sources with reason "compaction".
    await assertStepParity("6. compaction recovery", "compaction", {})

    // 7. Restart via session snapshot export/import: zero duplicate deliveries.
    await Promise.all([legacy.restart(), unified.restart()])
    await assertStepParity("7. post-restart silence", "tool.after", { tool: "bash", command: "ls", output: "ok" }, { noteTool: true })

    // 8. Scope exit withdraws domain rules, domain always-on skill, and triggered domain waiting skill identically.
    legacy.setFocus(session, [`target:${BASELINE_IDS.handbook}`])
    unified.setFocus(session, [`target:${BASELINE_IDS.handbook}`])
    await assertStepParity("8. scope exit withdrawal", "tool.after", { tool: "bash", command: "ls", output: "ok" }, { noteTool: true })

    // 9. Scope return brings back domain rules & always-on skill; waiting registry skill waits for trigger again.
    legacy.setFocus(session, [...CORE_FOCUS])
    unified.setFocus(session, [...CORE_FOCUS])
    await assertStepParity("9a. scope return", "tool.after", { tool: "bash", command: "ls", output: "ok" }, { noteTool: true })
    await assertStepParity("9b. waiting skill re-triggers", "tool.after", { tool: "bash", command: "deployctl check", output: "ok" }, { noteTool: true })

    // 10. Deletion clears session cleanly; fresh session delivers initial set identically.
    legacy.deleteSession(session)
    unified.deleteSession(session)
    legacy.setFocus(session, [...CORE_FOCUS])
    unified.setFocus(session, [...CORE_FOCUS])
    await assertStepParity("10. fresh after deletion", "prompt", { text: "Fresh start" }, { noteTurn: true })
  } finally {
    legacyWs.cleanup()
    unifiedWs.cleanup()
  }
})

test("t-d2a95b: replay parity for focus-only joins, triggered retention, multiple owners, idle removal at consecutive compactions, and focus-pinned skills", async () => {
  const legacyWs = materializeBaselineWorkspace()
  const unifiedWs = materializeBaselineWorkspace()
  const legacy = await createBaselineEngineHarness(legacyWs)
  const unified = await createUnifiedReplayHarness(unifiedWs)

  const assertPair = async (
    sid: string,
    label: string,
    event: InstructionEvent,
    payload: Record<string, unknown> = {},
    options: { readonly observeOnly?: boolean; readonly noteTurn?: boolean; readonly noteTool?: boolean } = {},
  ) => {
    const [oldOut, newOut] = await Promise.all([
      legacy.step(sid, event, payload, options),
      unified.step(sid, event, payload, options),
    ])
    assert.deepEqual(normalizeOutcomes(newOut.deliveries), normalizeOutcomes(oldOut.deliveries), label)
  }

  try {
    // A. Focus-only join -> drop without trigger -> withdraws both registry skill (owner "skills") and governed rizzplay skill (owner "beacon").
    const sidFocusOnly = "ses-focus-only"
    const focusWithSkills = [...CORE_FOCUS, `skill:${BASELINE_IDS.registrySkill}`, `skill:${BASELINE_IDS.governedSkill}`]
    legacy.setFocus(sidFocusOnly, focusWithSkills)
    unified.setFocus(sidFocusOnly, focusWithSkills)
    await assertPair(sidFocusOnly, "focus-only join activates both skills", "prompt", { text: "unrelated" }, { noteTurn: true })

    legacy.setFocus(sidFocusOnly, [...CORE_FOCUS])
    unified.setFocus(sidFocusOnly, [...CORE_FOCUS])
    await assertPair(sidFocusOnly, "dropping focus withdraws both un-triggered skills", "tool.after", { tool: "bash", command: "ls" }, { noteTool: true })

    // B. Triggered retention within owning domain across focus drop (multiple owners: "skills" and "beacon").
    const sidRetain = "ses-triggered-retain"
    legacy.setFocus(sidRetain, focusWithSkills)
    unified.setFocus(sidRetain, focusWithSkills)
    await assertPair(sidRetain, "retain: initial focus", "prompt", { text: "start" }, { noteTurn: true })
    await assertPair(sidRetain, "retain: trigger matches both owners", "tool.after", { tool: "bash", command: "deployctl status" }, { noteTool: true })
    legacy.setFocus(sidRetain, [...CORE_FOCUS])
    unified.setFocus(sidRetain, [...CORE_FOCUS])
    await assertPair(sidRetain, "retain: dropping skill names keeps both triggered skills", "tool.after", { tool: "bash", command: "ls" }, { noteTool: true })

    // C. Idle removal at consecutive compactions (SRQ-RIZ-103): survives compaction 1, silently pruned on compaction 2, reactivates on next match.
    await assertPair(sidRetain, "idle: compaction 1 keeps both skills", "compaction", {})
    await assertPair(sidRetain, "idle: unrelated turn", "prompt", { text: "still unrelated" }, { noteTurn: true })
    await assertPair(sidRetain, "idle: compaction 2 prunes both skills silently", "compaction", {})
    await assertPair(sidRetain, "idle: unrelated after prune stays quiet", "prompt", { text: "still quiet" }, { noteTurn: true })
    await assertPair(sidRetain, "idle: next match reactivates both with reason activation", "prompt", { text: "Prepare deploy now" }, { noteTurn: true })

    // D. Focus-pinned skills survive consecutive compactions without any trigger match.
    const sidPin = "ses-focus-pinned"
    legacy.setFocus(sidPin, focusWithSkills)
    unified.setFocus(sidPin, focusWithSkills)
    await assertPair(sidPin, "pin: initial join", "prompt", { text: "unrelated" }, { noteTurn: true })
    await assertPair(sidPin, "pin: compaction 1 keeps both pinned skills", "compaction", {})
    await assertPair(sidPin, "pin: compaction 2 keeps both pinned skills", "compaction", {})
    await assertPair(sidPin, "pin: compaction 3 keeps both pinned skills", "compaction", {})
  } finally {
    legacyWs.cleanup()
    unifiedWs.cleanup()
  }
})

test("t-d2a95b / t-92911b: production engine and unified ledger resolve both prior baseline discrepancies identically", async () => {
  /**
   * Both baseline discrepancies formerly documented in `test/baseline-discrepancies.md` are now
   * resolved symmetrically in production `RizzstructionsEngine` and direct `executeUnifiedStep`:
   *
   * 1. Silent (`observeOnly`) compaction recovery (`SRQ-RIZ-067`, `SRQ-RIZ-103`):
   *    Both production `RizzstructionsEngine` and direct `executeUnifiedStep` record
   *    `rt.pendingCompaction = true` and flush idle-skill pruning and full compaction recovery
   *    uniformly for rules and registry skills on the next speakable event.
   *
   * 2. Focus-named then triggered registry skill outside its owning domain:
   *    Both production `RizzstructionsEngine` and direct `executeUnifiedStep` track
   *    `activatedOutsideScope` so registry and governed rizzplay skills stay retained symmetrically
   *    when focus moves away after a trigger match.
   */
  const prodWs = materializeBaselineWorkspace()
  const directWs = materializeBaselineWorkspace()
  const prod = await createBaselineEngineHarness(prodWs)
  const direct = await createUnifiedReplayHarness(directWs)

  try {
    // Resolution #1: observeOnly compaction followed by speakable event prunes idle skills & recovers active rules + registry skills symmetrically.
    const sid1 = "ses-diff-observe-compact"
    prod.setFocus(sid1, [...CORE_FOCUS])
    direct.setFocus(sid1, [...CORE_FOCUS])
    await prod.step(sid1, "prompt", { text: "Prepare deploy" }, { noteTurn: true })
    await direct.step(sid1, "prompt", { text: "Prepare deploy" }, { noteTurn: true })
    await prod.step(sid1, "compaction", {})
    await direct.step(sid1, "compaction", {})
    await prod.step(sid1, "prompt", { text: "Unrelated work" }, { noteTurn: true })
    await direct.step(sid1, "prompt", { text: "Unrelated work" }, { noteTurn: true })

    await prod.step(sid1, "compaction", {}, { observeOnly: true })
    await direct.step(sid1, "compaction", {}, { observeOnly: true })

    const prodRec = await prod.step(sid1, "tool.after", { tool: "bash", command: "ls" }, { noteTool: true })
    const directRec = await direct.step(sid1, "tool.after", { tool: "bash", command: "ls" }, { noteTool: true })

    assert.deepEqual(normalizeOutcomes(prodRec.deliveries), normalizeOutcomes(directRec.deliveries))
    assert.equal(prodRec.deliveries.some((d) => d.id === BASELINE_IDS.governedSkillRule), false, "production engine prunes idle governed skill")
    assert.equal(prodRec.deliveries.some((d) => d.id === BASELINE_IDS.registrySkillOrigin), false, "production engine prunes idle registry skill")
    assert.ok(prodRec.deliveries.some((d) => d.id === `skill:${BASELINE_IDS.domainAlwaysSkill}` && d.reason === "compaction"), "production engine recovers always-on registry skill after observeOnly compaction")

    // Resolution #2: focus-named then triggered registry skill outside its domain stays retained when focus moves.
    const sid2 = "ses-diff-outside-scope"
    const focusSkillsOnly = [`target:${BASELINE_IDS.handbook}`, `skill:${BASELINE_IDS.registrySkill}`, `skill:${BASELINE_IDS.governedSkill}`]
    prod.setFocus(sid2, focusSkillsOnly)
    direct.setFocus(sid2, focusSkillsOnly)
    await prod.step(sid2, "prompt", { text: "Start session" }, { noteTurn: true })
    await direct.step(sid2, "prompt", { text: "Start session" }, { noteTurn: true })
    await prod.step(sid2, "tool.after", { tool: "bash", command: "deployctl status" }, { noteTool: true })
    await direct.step(sid2, "tool.after", { tool: "bash", command: "deployctl status" }, { noteTool: true })

    prod.setFocus(sid2, [`target:${BASELINE_IDS.handbook}`])
    direct.setFocus(sid2, [`target:${BASELINE_IDS.handbook}`])
    const prodMove = await prod.step(sid2, "tool.after", { tool: "bash", command: "ls" }, { noteTool: true })
    const directMove = await direct.step(sid2, "tool.after", { tool: "bash", command: "ls" }, { noteTool: true })

    assert.deepEqual(prodMove.deliveries, [])
    assert.deepEqual(directMove.deliveries, [])
  } finally {
    prodWs.cleanup()
    directWs.cleanup()
  }
})

test("t-92911b: single production authority — superseded split-lifecycle modules are gone and SessionMemory holds no separate skill maps", async () => {
  const { existsSync } = await import("node:fs")
  const { dirname, resolve } = await import("node:path")
  const { fileURLToPath } = await import("node:url")
  const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")

  for (const removed of [
    "src/core/evaluate-event.ts",
    "src/core/activation.ts",
    "src/core/idle-skills.ts",
    "src/core/withdrawal.ts",
    "src/service/catalogue-skills.ts",
  ]) {
    assert.equal(existsSync(resolve(pkgRoot, removed)), false, `superseded module ${removed} must be deleted`)
  }

  const { SessionMemory } = await import("../src/service/session-memory.js")
  const memory = new SessionMemory(undefined) as unknown as Record<string, unknown>
  for (const removedField of ["heldSkills", "joinedSkills", "idleSkills", "pendingCompaction", "removeIdleSkills"]) {
    assert.equal(removedField in memory, false, `SessionMemory must not hold superseded split state "${removedField}"`)
  }

  const sessionsSource = readFileSync(resolve(pkgRoot, "src/service/sessions.ts"), "utf8")
  assert.doesNotMatch(sessionsSource, /\bstepSkills\b|\bformatSkillStepDeliveries\b|\bresolveServiceSkillsFromCatalogue\b/)
})

test("t-d2a95b: replay parity for unfocused general skills, focus switch withdrawal, called usage manuals, request-only triggers, and env exclusion", async () => {
  const legacyWs = materializeBaselineWorkspace()
  const unifiedWs = materializeBaselineWorkspace()
  const legacy = await createBaselineEngineHarness(legacyWs)
  const unified = await createUnifiedReplayHarness(unifiedWs)
  const sid = "ses-scopes-parity"

  const assertPair = async (
    label: string,
    event: InstructionEvent,
    payload: Record<string, unknown> = {},
    options: { readonly noteTurn?: boolean; readonly noteTool?: boolean } = {},
  ) => {
    const [oldOut, newOut] = await Promise.all([
      legacy.step(sid, event, payload, options),
      unified.step(sid, event, payload, options),
    ])
    assert.deepEqual(normalizeOutcomes(newOut.deliveries), normalizeOutcomes(oldOut.deliveries), label)
  }

  try {
    // 1. Unfocused session with active target + domain + request-only contract.
    const snapshot = {
      handbooks: [BASELINE_IDS.handbook],
      derived: true,
      unmatched: false,
      skills: [],
      lastPrompt: "work",
      activeDomains: [{ id: BASELINE_IDS.domain, source: "project" as const, skills: [] }],
    }
    const contract = {
      phase: "working",
      activeRequests: [{ meaning: "Deploy nested catalog update", expectedResult: "healthy", phase: "working" }],
    }
    legacy.setScopes(sid, snapshot)
    unified.setScopes(sid, snapshot)
    legacy.setContract(sid, contract)
    unified.setContract(sid, contract)

    // Turn 1: activates handbook, domain, reminder, domain always-on skill, request-only momentary, governed skill & registry skill.
    await assertPair("unfocused + requestMatches turn 1", "prompt", { text: "Inspect files" }, { noteTurn: true })
    // Turn 2: request-only match stays silent on new turn across both paths.
    await assertPair("request-only turn 2 stays silent", "prompt", { text: "Still inspecting" }, { noteTurn: true })

    // 2. Called usage manual enters under focus while unfocused domain exits.
    legacy.setCalledManuals(sid, [BASELINE_IDS.usageManual])
    unified.setCalledManuals(sid, [BASELINE_IDS.usageManual])
    legacy.setFocus(sid, [`target:${BASELINE_IDS.handbook}`, `domain:${BASELINE_IDS.wrongEnvDomain}`])
    unified.setFocus(sid, [`target:${BASELINE_IDS.handbook}`, `domain:${BASELINE_IDS.wrongEnvDomain}`])
    await assertPair("focus with called manual and WSL-only domain", "tool.after", { tool: "bash", command: "ls" }, { noteTool: true })
  } finally {
    legacyWs.cleanup()
    unifiedWs.cleanup()
  }
})

