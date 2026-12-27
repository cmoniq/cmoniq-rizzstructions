import { isShellTool, isWritingTool } from "@cmoniq/cmoniq-ide-adapter"
import { scoreDeterministicTargets } from "../classifier/identify.js"
import { handbooksOf, sameHandbooks } from "../targets/join.js"
import { extractAllTargetSignals, readTargetRegistry } from "../targets/registry.js"
import type {
  ExtractedTargetSignals,
  TargetIdentificationResult,
  TargetRegistry,
  TargetSessionSnapshot,
} from "../targets/types.js"
import { manualsUsedBy } from "./called-manuals.js"
import {
  NO_PROJECT_YET,
  changedFilesOf,
  projectFilesOf,
  projectOfFiles,
  publishedChangeOf,
  realPathOf,
  type CallPlace,
} from "./changed-files.js"
import {
  firstNonCwdPath,
  hostOnlyWinner,
  nearestGitRepoHint,
  resolveTaskProject,
} from "./handbook-signals.js"
import { contractSummaryOf, type IdentificationOutcome } from "./identification.js"
import { IdentificationStore } from "./identification-store.js"
import { sessionKey, type ServiceEventRequest, type ServiceIdentificationRequest } from "./protocol.js"
import type { ModelAccess } from "./model-access.js"

export { effectiveRepoForPath } from "./handbook-signals.js"

/** A call of a tool, as far as it says something about the projects it works on and uses. */
interface ObservedCall {
  readonly tool: string
  readonly path?: string
  readonly command?: string
  readonly addresses?: readonly string[]
}

/** What the service knows about a session besides the question it is asked. */
export interface SessionFacts {
  /** The contract of the session, as rattorney published it. */
  readonly contract?: unknown
  /** Whether the session has a focus: from then on only the files it changes select its project. */
  readonly focused?: boolean
}

/** What the resolver remembers about the work of a session. */
interface SessionWork {
  /** The project of the last changed file that belongs to one. */
  changed?: TargetIdentificationResult
  /** When the newest change that was looked at happened: an older one is no news. */
  changeSeenAt: number
  /** When the newest published write was handed to path triggers: an older one is no news. */
  triggerChangeSeenAt: number
  /** The project the last tool call selected, by a changed file or a host, until words name another one. */
  byCall?: TargetIdentificationResult
  cwd?: string
  repo?: string
  handbooks?: readonly string[]
  derived: boolean
  lastIdentification?: TargetIdentificationResult
}

/** The answer when nothing selects a project: the session keeps the one it wears. */
function noSignal(message: string): IdentificationOutcome {
  return { ok: false, error: { kind: "no-signal", message } }
}

/**
 * Service-side per-session handbook resolver.
 *
 * While a session has a focus, the files it changed select its project and nothing else does: no
 * word of a message, no host, no claimed task, no folder and no model. Without a focus the
 * project is found by the active work target ahead of the folder of the session:
 * 1. Explicit deterministic signals in the new user prompt
 * 2. The files the last changing call wrote (nearest enclosing repo) or an explicit shell host
 * 3. Claimed rattorney task project from contract state
 * 4. Kept active session handbook on neutral follow-up prompts
 * 5. Session cwd / repo deterministic fallback
 * 6. Layer 2 model tie-breaker (delegated to `IdentificationStore`)
 */
export class SessionHandbookResolver {
  private readonly works = new Map<string, SessionWork>()
  private readonly store: IdentificationStore

  /** @param calledManuals The usage manuals that the calls of every session selected; the caller keeps them across a restart. */
  constructor(
    private readonly options: { readonly configDir: string; readonly model?: ModelAccess },
    private readonly calledManuals: Map<string, Set<string>> = new Map(),
  ) {
    this.store = new IdentificationStore(options)
  }

  private workOf(key: string): SessionWork {
    let work = this.works.get(key)
    if (!work) {
      work = { derived: false, changeSeenAt: 0, triggerChangeSeenAt: 0 }
      this.works.set(key, work)
    }
    return work
  }

  /** Sync a client-published target snapshot into service memory (e.g. after session restore). */
  syncPublished(key: string, snapshot: TargetSessionSnapshot | undefined): void {
    if (!snapshot?.derived || !snapshot.handbooks?.length) return
    const work = this.workOf(key)
    work.handbooks = [...snapshot.handbooks]
    work.derived = true
  }

  clearSession(key: string): void {
    this.works.delete(key)
    this.calledManuals.delete(key)
    this.store.clear(key)
  }

  /** Handle `POST /identify` for both prompt turns and writing/shell tool observations. */
  async identify(request: ServiceIdentificationRequest, session: SessionFacts = {}): Promise<IdentificationOutcome> {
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
    const work = this.workOf(key)
    const place: CallPlace = { cwd: request.cwd, repo: request.repo }
    const call: ObservedCall | undefined = request.tool
      ? { tool: request.tool, path: request.path ?? firstNonCwdPath(request.paths, request.cwd), command: request.command }
      : undefined
    const { files: changed } = this.noteChange(work, session.contract, place, signals, call)
    this.noteManuals(key, registry, place, changed, call)
    if (session.focused) return this.resolveUnderFocus(work, session.contract, place, signals)
    if (call) return this.resolveToolCall(work, call, signals)

    if (!work.derived && request.derived && request.currentHandbooks?.length) {
      work.handbooks = [...request.currentHandbooks]
      work.derived = true
    }

    const deterministic = this.resolvePromptDeterministic(work, request, registry, signals, session.contract)
    if (deterministic) return { ok: true, identification: deterministic }

    const outcome = await this.store.identify(request, contractSummaryOf(session.contract))
    if (outcome.ok && !outcome.identification.unmatched) {
      this.recordMatch(work, outcome.identification)
    }
    return outcome
  }

  /**
   * Observe an `/event` moment to update active handbooks deterministically (zero LLM calls).
   *
   * Every moment is answered with what the service knows: a program that has not heard of the last
   * change yet publishes the project it wore before, for example after a compaction.
   */
  observeEvent(
    request: ServiceEventRequest,
    registry: TargetRegistry | undefined,
    published: TargetSessionSnapshot | undefined,
    session: SessionFacts = {},
  ): { readonly identification?: TargetIdentificationResult; readonly changedPaths: readonly string[]; readonly pathMatched: boolean } {
    const key = sessionKey(request)
    if (request.moments.includes("session-deleted")) {
      this.clearSession(key)
      return { changedPaths: [], pathMatched: false }
    }
    if (!registry) return { changedPaths: [], pathMatched: false }
    const signals = extractAllTargetSignals(registry, request.configDir ?? this.options.configDir)
    const facts = request.overrides ?? {}

    const work = this.workOf(key)
    const place: CallPlace = { cwd: facts.cwd, repo: facts.repo }
    const call: ObservedCall | undefined =
      facts.tool && (request.moments.includes("pre-tool") || request.moments.includes("post-tool"))
        ? { tool: facts.tool, path: facts.path, command: facts.command, addresses: facts.addresses }
        : undefined
    const { files: changed, matched: pathMatched } = this.noteChange(work, session.contract, place, signals, call)
    this.noteManuals(key, registry, place, changed, call)
    const changedPaths = this.noteTriggerPaths(work, session.contract, place, signals, call, request.observeOnly === true)

    if (session.focused) {
      const outcome = this.resolveUnderFocus(work, session.contract, place, signals)
      return { identification: outcome.ok ? outcome.identification : undefined, changedPaths, pathMatched }
    }

    if (call) {
      this.resolveToolCall(work, call, signals)
      return { identification: work.byCall, changedPaths, pathMatched }
    }

    if (facts.prompt?.trim() && request.moments.includes("prompt")) {
      this.syncPublished(key, published)
      return {
        identification: this.resolvePromptDeterministic(
          work,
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
          session.contract,
        ),
        changedPaths,
        pathMatched,
      }
    }
    return { identification: work.byCall, changedPaths, pathMatched }
  }

  /** Delegate undecided `/event` prompts to the rolling-digest LLM tie-breaker. */
  async identifyForMoments(
    request: ServiceEventRequest,
    contractState?: unknown,
  ): Promise<IdentificationOutcome | undefined> {
    const outcome = await this.store.identifyForMoments(request, contractSummaryOf(contractState))
    if (outcome?.ok && !outcome.identification.unmatched) {
      this.recordMatch(this.workOf(sessionKey(request)), outcome.identification)
    }
    return outcome
  }

  private recordMatch(work: SessionWork, identification: TargetIdentificationResult): TargetIdentificationResult {
    work.handbooks = handbooksOf(identification)
    work.derived = true
    work.lastIdentification = identification
    return identification
  }

  /**
   * Take over the project of the files that changed since the last question.
   *
   * An edit names its file itself and is always news. The files of a shell command are known when
   * the contract names a change that is newer than the last one that was looked at. A change
   * whose files belong to no project leaves the project as it is.
   *
   * @returns The files that changed since the last question.
   */
  private noteChange(
    work: SessionWork,
    contract: unknown,
    place: CallPlace,
    signals: Map<string, ExtractedTargetSignals>,
    call?: ObservedCall,
  ): { readonly files: readonly string[]; readonly matched: boolean } {
    const edited = call && isWritingTool(call.tool) ? call.path?.trim() : undefined
    const published = publishedChangeOf(contract)
    const files = edited ? [edited] : published && published.at > work.changeSeenAt ? published.paths : []
    if (files.length === 0) return { files, matched: false }
    work.changeSeenAt = Math.max(work.changeSeenAt, published?.at ?? 0, edited ? Date.now() : 0)
    const project = projectOfFiles(files, place, signals)
    if (project) work.changed = work.byCall = project
    return { files, matched: project !== undefined }
  }

  /** Project files from a newly published shell write, handed to path triggers once per write. */
  private noteTriggerPaths(
    work: SessionWork,
    contract: unknown,
    place: CallPlace,
    signals: Map<string, ExtractedTargetSignals>,
    call: ObservedCall | undefined,
    observeOnly: boolean,
  ): readonly string[] {
    if (observeOnly) return []
    const published = publishedChangeOf(contract)
    if (call && isWritingTool(call.tool) && call.path?.trim()) {
      work.triggerChangeSeenAt = Math.max(work.triggerChangeSeenAt, published?.at ?? 0)
      return []
    }
    if (!published || published.at <= work.triggerChangeSeenAt) return []
    work.triggerChangeSeenAt = published.at
    return projectFilesOf(published.paths, place, signals)
  }

  /** Remember the usage manuals that a call selects: they belong to the session from then on. */
  private noteManuals(
    key: string,
    registry: TargetRegistry,
    place: CallPlace,
    changed: readonly string[],
    call: ObservedCall | undefined,
  ): void {
    const used = manualsUsedBy({ ...call, changed: changed.map((path) => realPathOf(path, place.cwd)) }, registry)
    if (used.length > 0) this.calledManuals.set(key, new Set([...(this.calledManuals.get(key) ?? []), ...used]))
  }

  /**
   * The project of a session with a focus: the one of the last changed file that belongs to one.
   *
   * A service that has started again knows from the contract which files changed, but not which
   * of them came last: when one of them belongs to a project, the session keeps what it wears.
   */
  private resolveUnderFocus(
    work: SessionWork,
    contract: unknown,
    place: CallPlace,
    signals: Map<string, ExtractedTargetSignals>,
  ): IdentificationOutcome {
    if (work.changed) return { ok: true, identification: this.recordMatch(work, work.changed) }
    const changed = changedFilesOf(contract)
    if (!changed || projectOfFiles(changed, place, signals)) {
      return noSignal("the session has a focus, and which of its changed files came last is not known")
    }
    return { ok: true, identification: NO_PROJECT_YET }
  }

  private resolveToolCall(
    work: SessionWork,
    call: ObservedCall,
    signals: Map<string, ExtractedTargetSignals>,
  ): IdentificationOutcome {
    const runsCommand = isShellTool(call.tool)
    if (!runsCommand && !isWritingTool(call.tool)) return noSignal("read-only tool never switches the project handbook")
    const byHost = runsCommand && call.command?.trim() ? hostOnlyWinner(call.command, signals) : undefined
    if (byHost) work.byCall = byHost
    if (!work.byCall) return noSignal("the call changed no file of a project and names no host")
    return { ok: true, identification: this.recordMatch(work, work.byCall) }
  }

  private resolvePromptDeterministic(
    work: SessionWork,
    request: ServiceIdentificationRequest,
    registry: TargetRegistry,
    signals: Map<string, ExtractedTargetSignals>,
    contractState: unknown,
  ): TargetIdentificationResult | undefined {
    if (request.cwd) work.cwd = request.cwd
    if (request.repo) work.repo = request.repo
    const effectiveCwd = request.cwd ?? work.cwd
    const cwdRepo = request.repo ?? work.repo ?? (effectiveCwd ? nearestGitRepoHint(effectiveCwd) : undefined)

    // Tier 1: explicit deterministic signal in the new user prompt itself.
    const promptScore = scoreDeterministicTargets({ text: request.workText }, signals)
    const promptReasons = promptScore.scores.find((s) => s.id === promptScore.winner?.target)?.reasons ?? []
    const strongPrompt =
      promptScore.winner !== undefined &&
      !promptScore.conflicted &&
      (!request.preferModel || promptReasons.some((r) => !r.startsWith("kw:")))
    if (strongPrompt && promptScore.winner) {
      work.byCall = undefined
      const primaryDeclaresRepos = (signals.get(promptScore.winner.target)?.repos.length ?? 0) > 0
      const winner = !primaryDeclaresRepos && cwdRepo
        ? (scoreDeterministicTargets({ text: request.workText, repo: cwdRepo }, signals).winner ?? promptScore.winner)
        : promptScore.winner
      return this.recordMatch(work, winner)
    }

    // Tier 2: the project the last tool call selected, or the file the program names (ahead of cwd).
    if (work.byCall) return this.recordMatch(work, work.byCall)
    const namedPath = firstNonCwdPath(request.paths, effectiveCwd)
    const byPath = namedPath ? projectOfFiles([namedPath], { cwd: effectiveCwd, repo: cwdRepo }, signals) : undefined
    if (byPath) return this.recordMatch(work, byPath)

    // Tier 3: claimed rattorney task project from contract state (ahead of cwd).
    const byTask = resolveTaskProject(contractState, registry, signals, cwdRepo)
    if (byTask) return this.recordMatch(work, byTask)

    // Tier 4: keep already-derived session handbook on neutral prompts without calling the model.
    if (work.derived && work.handbooks && work.handbooks.length > 0) {
      if (work.lastIdentification && sameHandbooks(handbooksOf(work.lastIdentification), work.handbooks)) {
        return work.lastIdentification
      }
      return {
        target: work.handbooks[0],
        handbooks: [...work.handbooks],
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
      )
      if (byCwd.winner && !byCwd.conflicted) return this.recordMatch(work, byCwd.winner)
    }
    return undefined
  }
}
