import type {
  CompetingHandbook,
  ExtractedTargetSignals,
  JoinedHandbook,
  TargetIdentificationResult,
  TargetRegistry,
  TargetScoreBreakdown,
  TargetSessionSnapshot,
} from "./types.js"
import { normalizeTargetScopes } from "./registry.js"

/**
 * The score a project handbook needs to fit the work of a session.
 *
 * The same threshold the deterministic match uses: below it a handbook is only a hint.
 */
export const HANDOOK_FIT_THRESHOLD = 0.8

/**
 * The distance two competing handbooks keep so that the stronger one wins alone.
 *
 * A smaller distance means a tie, and a tie is broken by the specificity of the match.
 */
const HANDOOK_MIN_MARGIN = 0.25

/**
 * How specific a match is.
 *
 * A path names one project of a repository, a host one machine, a repository a whole family of
 * projects. The more specific match wins a tie, so that a handbook of a project inside the
 * repository beats the handbook of the repository itself.
 */
const SPECIFICITY: Readonly<Record<string, number>> = { path: 3, host: 2, repo: 1, kw: 0 }

/**
 * A project handbook that fits the work of a session.
 */
export interface HandbookCandidate {
  readonly id: string
  readonly score: number
  readonly reasons: readonly string[]
  /** The handbook names the repositories it belongs to. */
  readonly declaresRepos: boolean
}

/**
 * The handbook the language model named.
 *
 * It wins in its own group: the model looked at the work of the session, not only at the hints.
 */
export interface ChosenHandbook {
  readonly id: string
  readonly declaresRepos: boolean
  readonly score?: number
  readonly reasons?: readonly string[]
}

/**
 * The handbooks of a session, and the ones that competed with them and lost.
 */
export interface HandbookJoin {
  readonly handbooks: readonly JoinedHandbook[]
  readonly competitors: readonly CompetingHandbook[]
}

/**
 * The candidates of the join, read from the scores and from the signals of the registry.
 *
 * A handbook declares repositories when its hints name one: two handbooks that name
 * repositories compete with each other, and a handbook that names none competes with the
 * handbooks of the projects nested in a repository.
 */
export function handbookCandidatesOf(
  scores: readonly TargetScoreBreakdown[],
  signalsByTarget: ReadonlyMap<string, ExtractedTargetSignals>,
): HandbookCandidate[] {
  return scores.map((score) => ({
    id: score.id,
    score: score.score,
    reasons: score.reasons,
    declaresRepos: (signalsByTarget.get(score.id)?.repos.length ?? 0) > 0,
  }))
}

/**
 * The specificity of the match of a handbook: the most specific of its reasons.
 */
function specificityOf(reasons: readonly string[]): number {
  let best = 0
  for (const reason of reasons) {
    const rank = SPECIFICITY[reason.split(":", 1)[0]] ?? 0
    if (rank > best) best = rank
  }
  return best
}

/** A handbook that lost the competition, with the reason why it did not join. */
function loser(candidate: HandbookCandidate, why: string): CompetingHandbook {
  return { id: candidate.id, score: candidate.score, reasons: candidate.reasons, why }
}

/**
 * The competition inside one group of handbooks.
 *
 * The group is either the handbooks that name repositories or the handbooks that name none.
 * The strongest one wins; when two of them are too close to each other, the more specific match
 * wins, so that the decision needs no model and always goes the same way.
 */
function compete(
  group: readonly HandbookCandidate[],
  chosen: HandbookCandidate | undefined,
  why: string,
): { winner?: HandbookCandidate; losers: CompetingHandbook[]; conflicted: boolean } {
  if (chosen) {
    return {
      winner: chosen,
      losers: group
        .filter((candidate) => candidate.id !== chosen.id)
        .map((candidate) => loser(candidate, "the language model named another handbook")),
      conflicted: false,
    }
  }

  const sorted = [...group].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  const top = sorted[0]
  if (!top) return { winner: undefined, losers: [], conflicted: false }
  const runnerUp = sorted[1]
  if (!runnerUp) return { winner: top, losers: [], conflicted: false }

  if (top.score - runnerUp.score >= HANDOOK_MIN_MARGIN) {
    return {
      winner: top,
      losers: sorted.slice(1).map((candidate) => loser(candidate, `${why} — mutually exclusive`)),
      conflicted: false,
    }
  }

  const topSpecificity = specificityOf(top.reasons)
  const runnerUpSpecificity = specificityOf(runnerUp.reasons)
  if (topSpecificity !== runnerUpSpecificity) {
    const winner = runnerUpSpecificity > topSpecificity ? runnerUp : top
    return {
      winner,
      losers: sorted
        .filter((candidate) => candidate.id !== winner.id)
        .map((candidate) => loser(candidate, `${why} — the more specific match wins`)),
      conflicted: false,
    }
  }

  // The matches are of the same kind and too close to each other: the signals do not decide
  // which one fits, and a decision taken here would move the session back and forth.
  return {
    winner: undefined,
    losers: sorted.map((candidate) => loser(candidate, `${why} — the language model decides`)),
    conflicted: true,
  }
}

/**
 * The handbooks of a session.
 *
 * The handbook of the repository that is worked on joins with the handbook of one project
 * nested in that repository; the two never take the place of each other. The language model
 * names one handbook and keeps its place in the group it belongs to.
 */
export function joinHandbooks(
  candidates: readonly HandbookCandidate[],
  options: { readonly chosen?: ChosenHandbook } = {},
): HandbookJoin {
  const fitting = candidates.filter((candidate) => candidate.score >= HANDOOK_FIT_THRESHOLD)
  const chosen = options.chosen
    ? {
        id: options.chosen.id,
        score: options.chosen.score ?? 0,
        reasons: options.chosen.reasons ?? [],
        declaresRepos: options.chosen.declaresRepos,
      }
    : undefined

  const repoSide = compete(
    fitting.filter((candidate) => candidate.declaresRepos),
    chosen?.declaresRepos ? chosen : undefined,
    "both declare repos",
  )
  const nestedSide = compete(
    fitting.filter((candidate) => !candidate.declaresRepos),
    chosen && !chosen.declaresRepos ? chosen : undefined,
    "both match a project nested in the repository",
  )

  // Two handbooks of the same kind that fit equally well: the signals do not decide, and the
  // language model is asked which one fits.
  if (!chosen && (repoSide.conflicted || nestedSide.conflicted)) {
    return { handbooks: [], competitors: [...repoSide.losers, ...nestedSide.losers] }
  }

  // The handbook the model named comes first: it is the one the session works on, and the
  // handbook of the repository joins beside it.
  const winners: HandbookCandidate[] = []
  if (chosen) winners.push(chosen)
  if (repoSide.winner && repoSide.winner.id !== chosen?.id) winners.push(repoSide.winner)
  if (nestedSide.winner && nestedSide.winner.id !== chosen?.id) winners.push(nestedSide.winner)

  const handbooks: JoinedHandbook[] = winners.map((winner) => ({
    id: winner.id,
    role: winner.declaresRepos ? "repo" : "nested",
    score: winner.score,
    reasons: winner.reasons,
  }))

  return { handbooks, competitors: [...repoSide.losers, ...nestedSide.losers] }
}

/**
 * The handbooks of a session, named by their ids.
 */
function handbookIdsOf(snapshot: TargetSessionSnapshot | undefined): readonly string[] {
  return snapshot?.handbooks ?? []
}

/**
 * Is the handbook of the session one of the handbooks that are active?
 *
 * The rules and the conditional instructions of a handbook are delivered while it is one of them.
 */
export function handbookActive(
  snapshot: TargetSessionSnapshot | undefined,
  id: string,
): boolean {
  return handbookIdsOf(snapshot).includes(id)
}

/**
 * The names of the project handbooks, as one phrase.
 *
 * The phrase is what a notice says: one handbook is named, two are named one after the other.
 */
export function handbookNames(ids: readonly string[]): string {
  if (ids.length === 0) return "no project handbook"
  if (ids.length === 1) return `"${ids[0]}"`
  return `${ids.slice(0, -1).map((id) => `"${id}"`).join(", ")} and "${ids[ids.length - 1]}"`
}

/**
 * The names of the project handbooks, as plain words.
 *
 * The watcher of the harness names the handbooks without quotes: the word of the reason that
 * names a project handbook wears its colour, and the colour is found by the word itself.
 */
export function handbookPlainNames(ids: readonly string[]): string {
  if (ids.length === 0) return "no project handbook"
  return ids.join(" and ")
}

/**
 * Do two sets of project handbooks name the same handbooks?
 *
 * The order does not matter: the set of the handbooks of a session is what the session wears.
 */
export function sameHandbooks(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  return a.every((id) => b.includes(id))
}

/**
 * The project handbooks an identification names.
 *
 * The service answers with the handbooks that join the session; an answer of the older
 * shape names a single handbook.
 */
export function handbooksOf(identification: TargetIdentificationResult): string[] {
  return identification.handbooks?.length ? [...identification.handbooks] : [identification.target]
}

/**
 * The skills the project handbooks of a session bring with them.
 *
 * A session may carry two handbooks, and the skills of both are given out; a skill that
 * both bring is given out once.
 */
export function developSkillsOf(registry: TargetRegistry, handbooks: readonly string[]): string[] {
  const skills: string[] = []
  for (const id of handbooks) {
    const spec = registry.targets?.[id]
    if (!spec) continue
    for (const skill of normalizeTargetScopes(spec).develop.skills) {
      if (!skills.includes(skill)) skills.push(skill)
    }
  }
  return skills
}
