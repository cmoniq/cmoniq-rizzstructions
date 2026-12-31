import assert from "node:assert/strict"
import {
  createAntigravityAdapter,
  createClaudeCodeAdapter,
  createCodexAdapter,
  createOpenCodeAdapter,
  runHook,
  type ActionReport,
  type Tool,
} from "@cmoniq/cmoniq-ide-adapter"
import {
  compileGeneralReminderPrompts,
  compileTargetInstructions,
  createRizzstructionsTool,
  HistoryStore,
  readTargetRegistry,
  RizzstructionsEngine,
  ServiceSessions,
  startRizzstructionsService,
  type DeliveredInstruction,
  type InjectionStepRecord,
  type InstructionEvent,
  type RizzstructionsService,
  type ServiceEventAnswer,
  type ServiceMoment,
  type TargetSessionSnapshot,
} from "../../src/index.js"
import { FOCUS_STATE_NAMESPACE } from "../../src/core/focus.js"
import { refreshRizzplays } from "../../src/rizzplays/refresh.js"
import { toolPromptsByOwner } from "../../src/rizzplays/tool-prompts.js"
import { compileRegistrySkillCatalogue } from "../../src/skills/registry-skill-catalogue.js"
import { compileUnifiedSkillInstructions } from "../../src/skills/unified-skill-instruction.js"
import { compileRulePrompts } from "../../src/targets/rules.js"
import { MANUALS_STATE_NAMESPACE } from "../../src/targets/session-scopes.js"
import { SANITIZED_HOST, type BaselineWorkspace } from "./baseline-playbook-fixture.js"

/**
 * Shared public-engine, service, and real IDE-adapter harnesses for the behavioural baseline.
 *
 * Reuses the real `RizzstructionsEngine`, `startRizzstructionsService`, `ServiceSessions`,
 * `HistoryStore`, and `ide-adapter` (`runHook`) against isolated `BaselineWorkspace` fixtures.
 */

export interface BaselineEngineDelivery {
  readonly id: string
  readonly form: string
  readonly text: string
  readonly reason?: string
}

export interface BaselineEngineStepResult {
  readonly deliveries: readonly BaselineEngineDelivery[]
  readonly rawEngineDeliveries: readonly DeliveredInstruction[]
}

export interface BaselineEngineHarness {
  readonly engine: RizzstructionsEngine
  reloadRules(program?: string): Promise<void>
  setScopes(sessionId: string, snapshot: TargetSessionSnapshot): void
  setFocus(sessionId: string, abilities: readonly string[], unloaded?: boolean): void
  setContract(sessionId: string, contract: Record<string, unknown>): void
  setCalledManuals(sessionId: string, manuals: readonly string[]): void
  step(
    sessionId: string,
    event: InstructionEvent,
    payload?: Record<string, unknown>,
    options?: { readonly observeOnly?: boolean; readonly noteTurn?: boolean; readonly noteTool?: boolean },
  ): Promise<BaselineEngineStepResult>
  restart(program?: string): Promise<void>
  deleteSession(sessionId: string): void
}

/**
 * Build a public-engine harness loaded with the workspace's compiled registry rules, unified
 * registry skills, and governed rizzplays through one `RizzstructionsEngine` ledger, backed by
 * the workspace's deterministic clock.
 */
export async function createBaselineEngineHarness(
  workspace: BaselineWorkspace,
  options: { readonly machineEnv?: readonly string[]; readonly program?: string } = {},
): Promise<BaselineEngineHarness> {
  const machineEnv = options.machineEnv ?? SANITIZED_HOST.linuxEnv
  const defaultProgram = options.program ?? "claude-code"
  let engine = new RizzstructionsEngine({ now: workspace.clock.now, env: machineEnv })

  const loadRulesInto = async (targetEngine: RizzstructionsEngine, program: string): Promise<void> => {
    const registry = readTargetRegistry(workspace.playbookDir)
    assert.ok(registry, `targets.json missing in ${workspace.playbookDir}`)
    targetEngine.replaceOwnerRules("project-handbooks", [
      ...compileTargetInstructions(registry, "project-handbooks", machineEnv),
      ...compileRulePrompts(registry, workspace.playbookDir, "project-handbooks", machineEnv),
    ])
    targetEngine.replaceOwnerRules("rizzstructions", compileGeneralReminderPrompts(registry, { owner: "rizzstructions" }))
    await refreshRizzplays(workspace.env)
    for (const [owner, prompts] of toolPromptsByOwner(workspace.env, program)) {
      targetEngine.replaceOwnerRules(owner, prompts)
    }
    const skillCat = compileRegistrySkillCatalogue(registry, workspace.playbookDir)
    targetEngine.replaceOwnerRules("skills", compileUnifiedSkillInstructions(skillCat, machineEnv))
  }

  await loadRulesInto(engine, defaultProgram)

  return {
    get engine() {
      return engine
    },
    reloadRules: (program = defaultProgram) => loadRulesInto(engine, program),
    setScopes: (sessionId, snapshot) => engine.setState(sessionId, "target", snapshot),
    setFocus: (sessionId, abilities, unloaded = false) =>
      engine.setState(sessionId, FOCUS_STATE_NAMESPACE, unloaded || abilities.length === 0 ? { abilities: [], unloaded: true } : { abilities: [...abilities] }),
    setContract: (sessionId, contract) => engine.setState(sessionId, "contract", contract),
    setCalledManuals: (sessionId, manuals) => engine.setState(sessionId, MANUALS_STATE_NAMESPACE, [...manuals]),
    async step(sessionId, event, payload = {}, stepOptions = {}) {
      workspace.clock.tick()
      if (stepOptions.noteTurn) engine.noteUserPrompt(sessionId)
      if (stepOptions.noteTool) engine.noteToolCall(sessionId)
      const transcript: string[] = []
      const rawEngineDeliveries = await engine.evaluate(
        sessionId,
        event,
        payload,
        { pushTranscript: (text) => void transcript.push(text) },
        stepOptions.observeOnly ? { observeOnly: true } : undefined,
      )
      const deliveries: BaselineEngineDelivery[] = rawEngineDeliveries.map((item) => ({
        id: item.ruleId,
        form: item.form,
        text: item.text,
        ...(item.reason ? { reason: item.reason } : {}),
      }))
      return { deliveries, rawEngineDeliveries }
    },
    async restart(program = defaultProgram) {
      const exported = engine.exportSessions()
      const next = new RizzstructionsEngine({ now: workspace.clock.now, env: machineEnv })
      await loadRulesInto(next, program)
      next.importSessions(exported)
      engine = next
    },
    deleteSession(sessionId) {
      engine.clearSession(sessionId)
    },
  }
}

export interface BaselineServiceHarness {
  readonly url: string
  readonly env: NodeJS.ProcessEnv
  readonly workspace: BaselineWorkspace
  publishState(program: string, session: string, namespace: string, value: unknown): Promise<void>
  publishContract(program: string, session: string, contract: Record<string, unknown>): Promise<void>
  focusOn(program: string, session: string, ...abilities: string[]): Promise<void>
  selectScopes(program: string, session: string, snapshot: TargetSessionSnapshot): Promise<void>
  postEvent(
    program: string,
    session: string,
    moments: readonly ServiceMoment[],
    overrides?: Record<string, unknown>,
    options?: { readonly observeOnly?: boolean },
  ): Promise<ServiceEventAnswer>
  readHistory(program: string, session: string, includeText?: boolean): InjectionStepRecord[]
  restart(whileDown?: () => Promise<void> | void): Promise<void>
  close(): Promise<void>
}

/** Start a real isolated `startRizzstructionsService` with persisted memory, contracts, and history. */
export async function startBaselineServiceHarness(workspace: BaselineWorkspace): Promise<BaselineServiceHarness> {
  const boot = () =>
    startRizzstructionsService({
      configDir: workspace.playbookDir,
      port: 0,
      announce: false,
      env: workspace.env,
      memoryDir: workspace.memoryDir,
      contractFile: workspace.contractFile,
      historyDir: workspace.historyDir,
    })

  let service: RizzstructionsService = await boot()
  const contracts = new Map<string, Record<string, unknown>>()

  const postJson = async (route: string, body: Record<string, unknown>): Promise<unknown> => {
    const res = await fetch(`${service.url}${route}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
    assert.equal(res.status, 200, `POST ${route} returned ${res.status}`)
    return res.json()
  }

  return {
    get url() {
      return service.url
    },
    get env() {
      return { ...workspace.env, RIZZSTRUCTIONS_SERVICE_URL: service.url }
    },
    workspace,
    async publishState(program, session, namespace, value) {
      await postJson("/state", { program, session, namespace, value })
    },
    async publishContract(program, session, patch) {
      const key = `${program}:${session}`
      const next = { ...(contracts.get(key) ?? {}), ...patch }
      contracts.set(key, next)
      await postJson("/state", { program, session, namespace: "contract", value: next })
    },
    async focusOn(program, session, ...abilities) {
      const key = `${program}:${session}`
      const next = { ...(contracts.get(key) ?? {}), focus: { abilities } }
      contracts.set(key, next)
      await postJson("/state", { program, session, namespace: "contract", value: next })
    },
    async selectScopes(program, session, snapshot) {
      await postJson("/state", { program, session, namespace: "target", value: snapshot })
    },
    async postEvent(program, session, moments, overrides = {}, options = {}) {
      return (await postJson("/event", {
        program,
        session,
        moments: [...moments],
        overrides,
        ...(options.observeOnly ? { observeOnly: true } : {}),
      })) as ServiceEventAnswer
    },
    readHistory(program, session, includeText = true) {
      const store = new HistoryStore({ dir: workspace.historyDir, readOnly: true, now: workspace.clock.now })
      return store.read({ program, session, includeText })
    },
    async restart(whileDown = () => {}) {
      await service.close()
      await whileDown()
      service = await boot()
    },
    async close() {
      await service.close()
    },
  }
}

/** Create an in-process `ServiceSessions` instance with explicit deterministic `machineEnv` and clock-backed history. */
export function createBaselineServiceSessions(
  workspace: BaselineWorkspace,
  machineEnv: readonly string[] = SANITIZED_HOST.linuxEnv,
): { readonly sessions: ServiceSessions; readonly history: HistoryStore } {
  const history = new HistoryStore({ dir: workspace.historyDir, now: workspace.clock.now })
  const sessions = new ServiceSessions({
    configDir: workspace.playbookDir,
    memoryDir: workspace.memoryDir,
    contractFile: workspace.contractFile,
    history,
    env: workspace.env,
    machineEnv,
  })
  return { sessions, history }
}

export type BaselineIdeKind = "claude-code" | "opencode" | "codex" | "antigravity"

export interface IdeHookRunResult {
  readonly ide: BaselineIdeKind
  readonly rawStdout: string
  readonly renderedText: string
  readonly uncarried: readonly ActionReport[]
}

/** Run one event through a real `ide-adapter` adapter connected to the isolated baseline service. */
export async function runBaselineIdeHook(
  harness: BaselineServiceHarness,
  ide: BaselineIdeKind,
  payload: Record<string, unknown>,
): Promise<IdeHookRunResult> {
  const baseTool = createRizzstructionsTool({
    configDir: harness.workspace.playbookDir,
    env: harness.env,
    logDir: null,
  })
  const uncarried: ActionReport[] = []
  const spiedTool: Tool = {
    ...baseTool,
    report: (report) => {
      if (report.action.kind !== "withdraw") uncarried.push(report)
      return baseTool.report ? baseTool.report(report) : []
    },
  }

  if (ide === "opencode") {
    const transcript: string[] = []
    const adapter = createOpenCodeAdapter(
      {
        session: {
          synthetic: async ({ text }: { sessionID: string; text: string }) => {
            transcript.push(text)
          },
        },
      },
      { cwd: SANITIZED_HOST.cwd },
    )
    const res = await runHook({ adapter, tools: [spiedTool], payload })
    return { ide, rawStdout: res.stdout, renderedText: transcript.join("\n"), uncarried }
  }

  const adapter =
    ide === "claude-code"
      ? createClaudeCodeAdapter()
      : ide === "codex"
        ? createCodexAdapter(harness.env)
        : createAntigravityAdapter()
  const res = await runHook({ adapter, tools: [spiedTool], payload })
  const trimmed = res.stdout.trim()
  if (!trimmed) return { ide, rawStdout: res.stdout, renderedText: "", uncarried }
  if (ide === "antigravity") {
    const parsed = JSON.parse(trimmed) as { injectSteps?: Array<{ systemMessage?: { systemMessage?: string } }> }
    const renderedText = (parsed.injectSteps ?? []).map((step) => step.systemMessage?.systemMessage ?? "").join("\n")
    return { ide, rawStdout: res.stdout, renderedText, uncarried }
  }
  if (!trimmed.startsWith("{")) return { ide, rawStdout: res.stdout, renderedText: trimmed, uncarried }
  const parsed = JSON.parse(trimmed) as { hookSpecificOutput?: { additionalContext?: string } }
  return { ide, rawStdout: res.stdout, renderedText: parsed.hookSpecificOutput?.additionalContext ?? "", uncarried }
}
