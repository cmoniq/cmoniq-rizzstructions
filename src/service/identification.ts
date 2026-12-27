import {
  buildLlmClassifierPrompt,
  parseLlmClassification,
} from "../classifier/llm-classifier.js"
import { scoreDeterministicTargets } from "../classifier/identify.js"
import { buildTargetCatalogForLlm, extractAllTargetSignals } from "../targets/registry.js"
import { handbookCandidatesOf, joinHandbooks } from "../targets/join.js"
import type {
  ExtractedTargetSignals,
  TargetIdentificationResult,
  TargetRegistry,
  TargetScoreBreakdown,
} from "../targets/types.js"
import type { ModelAccess } from "./model-access.js"

/**
 * The identification of a piece of work: the project handbook that fits, and how it was found.
 *
 * The service owns the identification, because the identification has to be the same in every
 * program: the layers that decide are the ones of the registry, and the model is asked only
 * when the deterministic signals do not decide.
 */

/** Why no identification could be made. */
export type IdentificationFailureKind = "model-unavailable" | "model-refused" | "no-registry" | "no-signal"

/** The failure of an identification, in the words of the agent and the developer. */
export interface IdentificationFailure {
  readonly kind: IdentificationFailureKind
  readonly message: string
}

/** The answer of an identification: the target, or the reason that there is none. */
export type IdentificationOutcome =
  | { readonly ok: true; readonly identification: TargetIdentificationResult }
  | { readonly ok: false; readonly error: IdentificationFailure }

/** What the service knows about the work it identifies. */
export interface IdentificationInput {
  /** The work itself — the prompt of the user, or the digest of the session. */
  readonly workText: string
  /** The paths the work touches. */
  readonly paths?: readonly string[]
  /** The repository the work belongs to. */
  readonly repo?: string
  /** The directory the work happens in. */
  readonly cwd?: string
  /** The reading of the request contract, when the contract namespace has state. */
  readonly contractSummary?: string
  /**
   * Whether the model decides even when a keyword matched.
   *
   * A caller that knows that a keyword alone is a hint and not a decision — a session that
   * must not move on a word — says so here; the model decides instead of the keyword.
   */
  readonly preferModel?: boolean
}

/** What the identification needs to do its work. */
export interface IdentificationDeps {
  /** The registry of the project handbooks. */
  readonly registry: TargetRegistry
  /** The directory the registry is read from. */
  readonly configDir: string
  /** The model access of the machine — none, when the machine has no model. */
  readonly model?: ModelAccess
}

/**
 * The reading of the request contract, as the model reads it.
 *
 * The service holds the state of the contract namespace, so the reading is an input of the
 * question — the work of the agent and the contract it works under belong together.
 */
export function contractSummaryOf(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined
  const state = value as { requests?: Array<{ meaning?: string }> }
  const summary = (state.requests ?? [])
    .map((request) => request.meaning?.trim())
    .filter((meaning): meaning is string => Boolean(meaning))
    .join("; ")
  return summary ? summary : undefined
}

/**
 * The catalogue of the domains of the registry, in the form the prompt names them.
 *
 * A domain is an overlay that sits beside the project handbook; the model names the ones that
 * clearly fit the work.
 */
function domainCatalogueOf(registry: TargetRegistry): string {
  return Object.keys(registry.domains ?? {})
    .map((id) => `- ${id}: ${registry.domains?.[id]?.description?.trim() ?? id}`)
    .join("\n")
}

/**
 * The identification of a piece of work.
 *
 * The first layer is the deterministic one of the classifier: a repo, a path, a host or two
 * keywords of a project handbook decide alone. The model is asked only when they do not decide,
 * and its answer names the project handbook and the domains that fit the work.
 */
export async function identifyWork(
  input: IdentificationInput,
  deps: IdentificationDeps,
): Promise<IdentificationOutcome> {
  const signals = extractAllTargetSignals(deps.registry, deps.configDir)
  const deterministic = scoreDeterministicTargets(
    {
      text: input.workText,
      ...(input.paths ? { paths: input.paths } : {}),
      ...(input.repo ? { repo: input.repo } : {}),
    },
    signals,
  )
  const winner = deterministic.winner
  // A signal decides — unless a non-path tie needs the model, or the caller says a keyword is only a hint.
  const winnerReasons = deterministic.scores.find((score) => score.id === winner?.target)?.reasons ?? []
  const strongWinner = winner !== undefined && winnerReasons.some((reason) => !reason.startsWith("kw:"))
  if (winner && !deterministic.conflicted && (!input.preferModel || strongWinner)) {
    return { ok: true, identification: winner }
  }

  if (!deps.model) {
    // Without a model the signals decide alone: a matched signal is the answer, and a work
    // that no signal names stays unidentified.
    if (winner) {
      return {
        ok: true,
        identification: fallbackOf(winner, "this machine has no model access, so the signals decide"),
      }
    }
    return {
      ok: false,
      error: {
        kind: "model-unavailable",
        message:
          "this machine has no model access (quotapus is not named and not running), so the project handbook of this work stays unidentified",
      },
    }
  }

  const domainCatalogue = domainCatalogueOf(deps.registry)
  const prompt = buildLlmClassifierPrompt({
    catalogue: buildTargetCatalogForLlm(deps.registry, signals),
    ...(domainCatalogue ? { domainCatalogue } : {}),
    workText: input.workText,
    ...(input.cwd ? { cwd: input.cwd } : {}),
    ...(input.repo ? { repo: input.repo } : {}),
    ...(input.contractSummary ? { contractSummary: input.contractSummary } : {}),
    deterministicHints: deterministic.scores,
  })
  const answer = await deps.model.ask(prompt)
  if (!answer.ok) {
    const reason = `the model access of this machine answered no: ${answer.reason}`
    // The signals that matched are better than nothing: they decide when the model cannot.
    if (winner) return { ok: true, identification: fallbackOf(winner, reason) }
    return {
      ok: false,
      error: {
        kind: "model-refused",
        message: reason,
      },
    }
  }
  const identification = parseLlmClassification(
    answer.content,
    Object.keys(deps.registry.targets ?? {}),
    Object.keys(deps.registry.domains ?? {}),
  )
  return { ok: true, identification: withJoinedHandbooks(identification, deterministic.scores, signals) }
}

/**
 * The handbooks of a session, when the model named one.
 *
 * The model names one handbook and keeps its place in the group it belongs to: a handbook that
 * names no repository joins the handbook of the repository that is worked on, and a handbook that
 * names a repository keeps the other one out.
 */
function withJoinedHandbooks(
  identification: TargetIdentificationResult,
  scores: readonly TargetScoreBreakdown[],
  signals: ReadonlyMap<string, ExtractedTargetSignals>,
): TargetIdentificationResult {
  if (identification.unmatched) return { ...identification, handbooks: [] }
  const join = joinHandbooks(handbookCandidatesOf(scores, signals), {
    chosen: {
      id: identification.target,
      declaresRepos: (signals.get(identification.target)?.repos.length ?? 0) > 0,
    },
  })
  const handbooks = join.handbooks.map((handbook) => handbook.id)
  return {
    ...identification,
    target: handbooks[0] ?? identification.target,
    handbooks,
    competitors: join.competitors,
  }
}

/**
 * The answer of the signals, when the model could not answer.
 *
 * The layer says that the answer came from the signals: the work keeps the project handbook
 * the signals named, and the reason says why the model was not asked.
 */
function fallbackOf(
  winner: TargetIdentificationResult,
  reason: string,
): TargetIdentificationResult {
  return { ...winner, layer: "fallback", reason }
}
