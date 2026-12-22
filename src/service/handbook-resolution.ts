import { scoreDeterministicTargets } from "../classifier/identify.js"
import { handbooksOf, sameHandbooks } from "../targets/join.js"
import { extractAllTargetSignals, readTargetRegistry } from "../targets/registry.js"
import type {
  ExtractedTargetSignals,
  TargetIdentificationResult,
  TargetRegistry,
  TargetSessionSnapshot,
} from "../targets/types.js"
import {
  effectiveRepoForPath,
  firstNonCwdPath,
  hostOnlyWinner,
  isShellTool,
  isWritingTool,
  nearestGitRepoHint,
  resolveTaskProject,
} from "./handbook-signals.js"
import { contractSummaryOf, type IdentificationOutcome } from "./identification.js"
import { IdentificationStore } from "./identification-store.js"
import { sessionKey, type ServiceEventRequest, type ServiceIdentificationRequest } from "./protocol.js"
import type { ModelAccess } from "./model-access.js"

export {
  SHELL_TOOL_NAMES,
  WRITING_TOOL_NAMES,
  effectiveRepoForPath,
  isShellTool,
  isWritingTool,
} from "./handbook-signals.js"

interface SessionWorkFocus {
  writtenPath?: string
  hostCommand?: string
  cwd?: string
  repo?: string
  handbooks?: readonly string[]
  derived: boolean
  lastIdentification?: TargetIdentificationResult
}

/**
 * Service-side per-session handbook resolver.
 *
 * Resolves project handbooks by active work target ahead of session cwd:
 * 1. Explicit deterministic signals in the new user prompt
 * 2. Active written/edited path (nearest enclosing repo) or explicit shell host
 * 3. Claimed rattorney task project from contract state
 * 4. Kept active session handbook on neutral follow-up prompts
 * 5. Session cwd / repo deterministic fallback
 * 6. Layer 2 model tie-breaker (delegated to `IdentificationStore`)
 */
export class SessionHandbookResolver {
  private readonly focuses = new Map<string, SessionWorkFocus>()
  private readonly store: IdentificationStore

  constructor(private readonly options: { readonly configDir: string; readonly model?: ModelAccess }) {
    this.store = new IdentificationStore(options)
  }

  private focusOf(key: string): SessionWorkFocus {
    let focus = this.focuses.get(key)
    if (!focus) {
      focus = { derived: false }
      this.focuses.set(key, focus)
    }
    return focus
  }

  /** Sync a client-published target snapshot into service memory (e.g. after session restore). */
  syncPublished(key: string, snapshot: TargetSessionSnapshot | undefined): void {
    if (!snapshot?.derived || !snapshot.handbooks?.length) return
    const focus = this.focusOf(key)
    focus.handbooks = [...snapshot.handbooks]
    focus.derived = true
  }

  clearSession(key: string): void {
    this.focuses.delete(key)
    this.store.clear(key)
  }

  /** Handle `POST /identify` for both prompt turns and writing/shell tool observations. */
  async identify(request: ServiceIdentificationRequest, contractState?: unknown): Promise<IdentificationOutcome> {
    const key = sessionKey(request)
    const configDir = this.options.configDir
    const registry = readTargetRegistry(configDir)
    if (!registry) {
      return {
        ok: false,
        error: {
          kind: "no-registry",
          message: `the registry of the project handbooks is not in "${configDir}", so the work cannot be identified`,
        },
      }
    }
    const signals = extractAllTargetSignals(registry, configDir)
    if (request.tool) {
      return this.resolveToolCall(key, {
        tool: request.tool,
        path: request.path ?? firstNonCwdPath(request.paths, request.cwd),
        command: request.command,
        cwd: request.cwd,
        repo: request.repo,
      }, signals)
    }

    const focus = this.focusOf(key)
    if (!focus.derived && request.derived && request.currentHandbooks?.length) {
      focus.handbooks = [...request.currentHandbooks]
      focus.derived = true
    }

    const deterministic = this.resolvePromptDeterministic(key, request, registry, signals, contractState)
    if (deterministic) return { ok: true, identification: deterministic }

    const outcome = await this.store.identify(request, contractSummaryOf(contractState))
    if (outcome.ok && !outcome.identification.unmatched) {
      this.recordMatch(focus, outcome.identification)
    }
    return outcome
  }

  /** Observe an `/event` moment to update active handbooks deterministically (zero LLM calls). */
  observeEvent(
    request: ServiceEventRequest,
    registry: TargetRegistry | undefined,
    published: TargetSessionSnapshot | undefined,
    contractState?: unknown,
  ): TargetIdentificationResult | undefined {
    const key = sessionKey(request)
    if (request.moments.includes("session-deleted")) {
      this.clearSession(key)
      return undefined
    }
    if (!registry) return undefined
    const signals = extractAllTargetSignals(registry, request.configDir ?? this.options.configDir)
    const facts = request.overrides ?? {}

    if (facts.tool && (request.moments.includes("pre-tool") || request.moments.includes("post-tool"))) {
      const outcome = this.resolveToolCall(key, {
        tool: facts.tool,
        path: facts.path,
        command: facts.command,
        cwd: facts.cwd,
        repo: facts.repo,
      }, signals)
      return outcome.ok ? outcome.identification : undefined
    }

    if (facts.prompt?.trim() && request.moments.includes("prompt")) {
      this.syncPublished(key, published)
      return this.resolvePromptDeterministic(
        key,
        {
          program: request.program,
          session: request.session,
          workText: facts.prompt,
          cwd: facts.cwd,
          repo: facts.repo,
          currentHandbooks: published?.handbooks,
          derived: published?.derived,
        },
        registry,
        signals,
        contractState,
      )
    }
    return undefined
  }

  /** Delegate undecided `/event` prompts to the rolling-digest LLM tie-breaker. */
  async identifyForMoments(
    request: ServiceEventRequest,
    contractState?: unknown,
  ): Promise<IdentificationOutcome | undefined> {
    const outcome = await this.store.identifyForMoments(request, contractSummaryOf(contractState))
    if (outcome?.ok && !outcome.identification.unmatched) {
      this.recordMatch(this.focusOf(sessionKey(request)), outcome.identification)
    }
    return outcome
  }

  private recordMatch(focus: SessionWorkFocus, identification: TargetIdentificationResult): TargetIdentificationResult {
    focus.handbooks = handbooksOf(identification)
    focus.derived = true
    focus.lastIdentification = identification
    return identification
  }

  private resolveToolCall(
    key: string,
    call: { tool: string; path?: string; command?: string; cwd?: string; repo?: string },
    signals: Map<string, ExtractedTargetSignals>,
  ): IdentificationOutcome {
    const focus = this.focusOf(key)
    if (isWritingTool(call.tool) && call.path?.trim()) {
      const cleanPath = call.path.trim()
      focus.writtenPath = cleanPath
      focus.hostCommand = undefined
      const pathRepo = effectiveRepoForPath(cleanPath, call.cwd, call.repo, signals)
      const winner = scoreDeterministicTargets(
        { paths: [cleanPath], ...(pathRepo ? { repo: pathRepo } : {}) },
        signals,
      ).winner
      if (!winner) return { ok: false, error: { kind: "no-signal", message: "written path matched no project handbook" } }
      return { ok: true, identification: this.recordMatch(focus, winner) }
    }
    if (isShellTool(call.tool) && call.command?.trim()) {
      const winner = hostOnlyWinner(call.command, signals)
      if (!winner) return { ok: false, error: { kind: "no-signal", message: "shell command carries no host signal" } }
      focus.hostCommand = call.command.trim()
      focus.writtenPath = undefined
      return { ok: true, identification: this.recordMatch(focus, winner) }
    }
    return { ok: false, error: { kind: "no-signal", message: "read-only tool never switches the project handbook" } }
  }

  private resolvePromptDeterministic(
    key: string,
    request: ServiceIdentificationRequest,
    registry: TargetRegistry,
    signals: Map<string, ExtractedTargetSignals>,
    contractState: unknown,
  ): TargetIdentificationResult | undefined {
    const focus = this.focusOf(key)
    if (request.cwd) focus.cwd = request.cwd
    if (request.repo) focus.repo = request.repo
    const effectiveCwd = request.cwd ?? focus.cwd
    const cwdRepo = request.repo ?? focus.repo ?? (effectiveCwd ? nearestGitRepoHint(effectiveCwd) : undefined)

    // Tier 1: explicit deterministic signal in the new user prompt itself.
    const promptScore = scoreDeterministicTargets({ text: request.workText }, signals)
    const promptReasons = promptScore.scores.find((s) => s.id === promptScore.winner?.target)?.reasons ?? []
    const strongPrompt = promptScore.winner !== undefined && (!request.preferModel || promptReasons.some((r) => !r.startsWith("kw:")))
    if (strongPrompt && promptScore.winner) {
      focus.writtenPath = undefined
      focus.hostCommand = undefined
      const primaryDeclaresRepos = (signals.get(promptScore.winner.target)?.repos.length ?? 0) > 0
      const winner = !primaryDeclaresRepos && cwdRepo
        ? (scoreDeterministicTargets({ text: request.workText, repo: cwdRepo }, signals).winner ?? promptScore.winner)
        : promptScore.winner
      return this.recordMatch(focus, winner)
    }

    // Tier 2: active written path or explicit shell host command (ahead of cwd).
    const activePath = focus.writtenPath ?? firstNonCwdPath(request.paths, effectiveCwd)
    if (activePath) {
      const pathRepo = effectiveRepoForPath(activePath, effectiveCwd, cwdRepo, signals)
      const byPath = scoreDeterministicTargets(
        { paths: [activePath], ...(pathRepo ? { repo: pathRepo } : {}) },
        signals,
      ).winner
      if (byPath) return this.recordMatch(focus, byPath)
    }
    if (focus.hostCommand) {
      const byHost = hostOnlyWinner(focus.hostCommand, signals)
      if (byHost) return this.recordMatch(focus, byHost)
    }

    // Tier 3: claimed rattorney task project from contract state (ahead of cwd).
    const byTask = resolveTaskProject(contractState, registry, signals, cwdRepo)
    if (byTask) return this.recordMatch(focus, byTask)

    // Tier 4: keep already-derived session handbook on neutral prompts without calling the model.
    if (focus.derived && focus.handbooks && focus.handbooks.length > 0) {
      if (focus.lastIdentification && sameHandbooks(handbooksOf(focus.lastIdentification), focus.handbooks)) {
        return focus.lastIdentification
      }
      return {
        target: focus.handbooks[0],
        handbooks: [...focus.handbooks],
        layer: "deterministic",
        confidence: 1,
        reason: "kept active session handbook",
      }
    }

    // Tier 5: session cwd / repo fallback when not yet derived.
    if (effectiveCwd || cwdRepo) {
      const byCwd = scoreDeterministicTargets(
        { ...(effectiveCwd ? { paths: [effectiveCwd] } : {}), ...(cwdRepo ? { repo: cwdRepo } : {}) },
        signals,
      ).winner
      if (byCwd) return this.recordMatch(focus, byCwd)
    }
    return undefined
  }
}
