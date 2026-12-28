/**
 * Conditional instruction surfacing low-noise, once-per-session wake-up nudges for waiting
 * (`backlog` or `blocked`) rattorney tasks published via machine-wide state
 * (`SRQ-RIZ-084`, `SRQ-RAT-196`, `SRQ-RAT-197`).
 */

import type { PromptPriority } from "../core/prompt.js"
import type { ConditionalInstruction } from "../core/types.js"

/** Machine-state namespace populated by rattorney (`POST /state`, `scope: "machine"`). */
export const DEFERRED_WAKEUPS_STATE_NAMESPACE = "deferred-wakeups"

/** Rule identifier of the deferred-wakeup conditional instruction. */
export const DEFERRED_WAKEUP_RULE_ID = "deferred-wakeup"

/** Maximum number of matched waiting tasks surfaced in a single turn to avoid context clutter. */
export const MAX_DEFERRED_WAKEUPS_PER_TURN = 2

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MS_PER_DAY = 86_400_000
const DEFAULT_SNOOZE_DAYS = 7

/** Deterministic context signals attached to a waiting task's wake-up trigger. */
export interface DeferredWakeCue {
  readonly paths?: readonly string[]
  readonly commands?: readonly string[]
  readonly keywords?: readonly string[]
  readonly projects?: readonly string[]
}

/** Wake-up trigger payload mirrored from rattorney's `TaskWakeUp`. */
export interface DeferredWakeUp {
  readonly after?: string
  readonly cue?: DeferredWakeCue
  readonly snoozedUntil?: string
}

/** Compact waiting-task record mirrored from rattorney's `DeferredWakeupItem`. */
export interface DeferredWakeupTask {
  readonly id: string
  readonly shortId: string
  readonly title: string
  readonly project: string
  readonly status: "backlog" | "blocked"
  readonly wakeUp: DeferredWakeUp
}

/** Machine-wide `deferred-wakeups` snapshot pushed by rattorney. */
export interface DeferredWakeupsSnapshot {
  readonly publishedAt?: string
  readonly tasks?: readonly DeferredWakeupTask[]
}

/** Per-session engine state synchronized before rule evaluation. */
export interface DeferredWakeupSessionState {
  readonly snapshot?: DeferredWakeupsSnapshot
  readonly nudgedTaskIds?: readonly string[]
  /** Number of waiting tasks already surfaced during the current turn (enforces per-turn cap across events). */
  readonly shownThisTurn?: number
  readonly activeProjects?: readonly string[]
  readonly paths?: readonly string[]
  readonly commands?: readonly string[]
  readonly prompt?: string
  readonly openRequests?: readonly string[]
}

/** One waiting task whose wake-up trigger matched the current session context. */
export interface MatchedDeferredWakeup {
  readonly task: DeferredWakeupTask
  readonly reason: string
}

/** Bounded turn-level evaluation outcome ready to render into a conditional instruction. */
export interface DeferredWakeupMatchResult {
  readonly shown: readonly MatchedDeferredWakeup[]
  readonly overflowCount: number
}

interface NormalizedSignals {
  readonly activeProjects: ReadonlySet<string>
  readonly paths: readonly string[]
  readonly commands: readonly string[]
  readonly texts: readonly string[]
}

/**
 * Evaluate which waiting tasks in `state` should wake up right now (zero LLM calls).
 *
 * Rules (`1A`, `2A`, `3A`, `SRQ-RIZ-084`):
 * - Tasks already nudged in this session stay silent.
 * - Tasks with `wakeUp.snoozedUntil > today` (UTC calendar date) stay silent.
 * - When both `after` and `cue` are set, BOTH must hold (`AND`: `today >= after` and cue match).
 * - When only `after` is set (no `cue`), `today >= after` AND an active session project handbook
 *   must match `task.project` (preventing unrelated repos from seeing date-only reminders).
 * - When only `cue` is set, any cue signal (`projects`, `paths`, `commands`, `keywords`) matches.
 * - At most `MAX_DEFERRED_WAKEUPS_PER_TURN` tasks are shown per turn; remaining due tasks are counted.
 */
export function evaluateDeferredWakeups(
  state: DeferredWakeupSessionState | undefined,
  nowMs: number,
): DeferredWakeupMatchResult | undefined {
  const snapshot = state?.snapshot
  if (!snapshot || !Array.isArray(snapshot.tasks) || snapshot.tasks.length === 0) return undefined
  if (!Number.isFinite(nowMs)) return undefined
  const remainingTurnBudget = Math.max(
    0,
    MAX_DEFERRED_WAKEUPS_PER_TURN - Math.max(0, Math.floor(state.shownThisTurn ?? 0)),
  )
  if (remainingTurnBudget === 0) return undefined
  const today = new Date(nowMs).toISOString().slice(0, 10)
  const nudged = new Set(state.nudgedTaskIds ?? [])
  const signals = normalizeSignals(state)

  const matched: MatchedDeferredWakeup[] = []
  for (const task of snapshot.tasks) {
    if (!isValidDeferredTask(task)) continue
    if (nudged.has(task.id)) continue
    const { after, cue, snoozedUntil } = task.wakeUp
    if (isIsoDate(snoozedUntil) && today < snoozedUntil) continue

    const hasAfter = isIsoDate(after)
    const hasCue = hasAnyCue(cue)
    if (!hasAfter && !hasCue) continue
    if (hasAfter && today < after) continue

    if (!hasCue) {
      // Date-only task (`2A`): surface only when the active session project matches `task.project`.
      if (!signals.activeProjects.has(task.project.trim().toLowerCase())) continue
      matched.push({ task, reason: `due since ${after} in ${task.project}` })
      continue
    }

    const cueReason = matchWakeCue(cue!, signals)
    if (!cueReason) continue
    const reason = hasAfter ? `due since ${after} + matched ${cueReason}` : `matched ${cueReason}`
    matched.push({ task, reason })
  }

  if (matched.length === 0) return undefined
  return {
    shown: matched.slice(0, remainingTurnBudget),
    overflowCount: Math.max(0, matched.length - remainingTurnBudget),
  }
}

/** Render the three-form low-priority conditional instruction for matched waiting tasks. */
export function renderDeferredWakeupInstruction(
  result: DeferredWakeupMatchResult,
  nowMs: number,
): { readonly full: string; readonly brief: string; readonly nudge: string } {
  const snoozeExample = new Date(nowMs + DEFAULT_SNOOZE_DAYS * MS_PER_DAY).toISOString().slice(0, 10)
  const overflowNote =
    result.overflowCount > 0
      ? ` (+${result.overflowCount} more due — run \`rattorney task list --status backlog,blocked\` to inspect all.)`
      : ""

  const fullLines = [
    "Mention briefly without blocking the user's current request — waiting rattorney task(s) woke up:",
    ...result.shown.map(
      ({ task, reason }) =>
        `- **${task.shortId}** (${task.project}, ${task.status}): ${task.title} — ${reason}. ` +
        `Open: \`rattorney task update ${task.shortId} --status open\` · ` +
        `Snooze: \`rattorney task snooze ${task.shortId} --until ${snoozeExample}\` · ` +
        `Drop: \`rattorney task close ${task.shortId} --resolution dropped\``,
    ),
  ]
  if (overflowNote) fullLines.push(overflowNote.trim())

  const compactItems = result.shown
    .map(
      ({ task, reason }) =>
        `${task.shortId} "${task.title}" (${reason}; open: \`rattorney task update ${task.shortId} --status open\`, ` +
        `snooze: \`rattorney task snooze ${task.shortId} --until ${snoozeExample}\`, ` +
        `drop: \`rattorney task close ${task.shortId} --resolution dropped\`)`,
    )
    .join("; ")

  const brief =
    `Mention briefly (non-blocking): waiting task(s) woke up — ${compactItems}.${overflowNote}`
  const nudge =
    `Waiting task wake-up (non-blocking): ${result.shown.map(({ task, reason }) => `${task.shortId} "${task.title}" (${reason})`).join("; ")}. ` +
    `Offer open / \`rattorney task snooze <id> --until ${snoozeExample}\` / drop.${overflowNote}`

  return { full: fullLines.join("\n"), brief, nudge }
}

/** Create the conditional instruction surfacing due deferred rattorney tasks once per session. */
export function createDeferredWakeupInstruction(opts?: {
  owner?: string
  namespace?: string
  priority?: PromptPriority
}): ConditionalInstruction {
  const owner = opts?.owner ?? "rattorney"
  const namespace = opts?.namespace ?? DEFERRED_WAKEUPS_STATE_NAMESPACE

  return {
    id: DEFERRED_WAKEUP_RULE_ID,
    owner,
    label: "deferred task wake-up",
    purpose:
      "Surfaces waiting (backlog/blocked) rattorney tasks once per session when their wake-up date and/or deterministic context cue matches, offering open, snooze, or drop commands without blocking current work.",
    surface: "contract",
    on: ["prompt", "tool.after"],
    priority: opts?.priority ?? "low",
    trigger: {
      when: {},
      followUpAction:
        "Mention the due waiting task(s) briefly without derailing the current request, offering open, snooze, or drop commands.",
    },
    until: "turn-end",
    when: (ctx) =>
      evaluateDeferredWakeups(ctx.state<DeferredWakeupSessionState>(namespace), ctx.now) !== undefined,
    render: (ctx) => {
      const result = evaluateDeferredWakeups(ctx.state<DeferredWakeupSessionState>(namespace), ctx.now)
      if (!result) return undefined
      const forms = renderDeferredWakeupInstruction(result, ctx.now)
      const ids = result.shown.map(({ task }) => task.shortId).join(", ")
      return {
        forms,
        detail: `deferred wake-up: ${ids}`,
        summary: forms.brief,
      }
    },
  }
}

function normalizeSignals(state: DeferredWakeupSessionState): NormalizedSignals {
  const activeProjects = new Set(
    (state.activeProjects ?? [])
      .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
      .map((entry) => entry.trim().toLowerCase()),
  )
  const paths = (state.paths ?? [])
    .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    .map((entry) => entry.replace(/\\/g, "/").toLowerCase())
  const commands = (state.commands ?? [])
    .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    .map((entry) => entry.trim())
  const texts = [state.prompt, ...(state.openRequests ?? [])].filter(
    (entry): entry is string => typeof entry === "string" && entry.trim().length > 0,
  )
  return { activeProjects, paths, commands, texts }
}

function matchWakeCue(cue: DeferredWakeCue, signals: NormalizedSignals): string | undefined {
  if (Array.isArray(cue.projects)) {
    for (const raw of cue.projects) {
      if (typeof raw !== "string" || !raw.trim()) continue
      if (signals.activeProjects.has(raw.trim().toLowerCase())) return `project "${raw.trim()}"`
    }
  }
  if (Array.isArray(cue.paths)) {
    for (const raw of cue.paths) {
      if (typeof raw !== "string" || !raw.trim()) continue
      const needle = raw.trim().replace(/\\/g, "/").toLowerCase()
      if (signals.paths.some((path) => path.includes(needle))) return `path "${raw.trim()}"`
    }
  }
  if (Array.isArray(cue.commands)) {
    for (const raw of cue.commands) {
      if (typeof raw !== "string" || !raw.trim()) continue
      const pattern = raw.trim()
      if (matchesCommandPattern(pattern, signals.commands)) return `command "${pattern}"`
    }
  }
  if (Array.isArray(cue.keywords)) {
    for (const raw of cue.keywords) {
      if (typeof raw !== "string" || !raw.trim()) continue
      const keyword = raw.trim()
      if (matchesKeyword(keyword, signals.texts)) return `keyword "${keyword}"`
    }
  }
  return undefined
}

function matchesCommandPattern(pattern: string, commands: readonly string[]): boolean {
  if (commands.length === 0) return false
  try {
    const regex = new RegExp(pattern, "i")
    return commands.some((cmd) => regex.test(cmd))
  } catch {
    const needle = pattern.toLowerCase()
    return commands.some((cmd) => cmd.toLowerCase().includes(needle))
  }
}

function matchesKeyword(keyword: string, texts: readonly string[]): boolean {
  if (texts.length === 0) return false
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const regex = new RegExp(`(?<![a-z0-9])${escaped}`, "i")
  return texts.some((text) => regex.test(text))
}

function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && ISO_DATE_RE.test(value)
}

function hasAnyCue(cue: DeferredWakeCue | undefined): boolean {
  if (!cue || typeof cue !== "object") return false
  return (
    (Array.isArray(cue.paths) && cue.paths.length > 0) ||
    (Array.isArray(cue.commands) && cue.commands.length > 0) ||
    (Array.isArray(cue.keywords) && cue.keywords.length > 0) ||
    (Array.isArray(cue.projects) && cue.projects.length > 0)
  )
}

function isValidDeferredTask(value: unknown): value is DeferredWakeupTask {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const rec = value as Partial<DeferredWakeupTask>
  return (
    typeof rec.id === "string" &&
    rec.id.length > 0 &&
    typeof rec.shortId === "string" &&
    rec.shortId.length > 0 &&
    typeof rec.title === "string" &&
    rec.title.length > 0 &&
    typeof rec.project === "string" &&
    rec.project.length > 0 &&
    (rec.status === "backlog" || rec.status === "blocked") &&
    rec.wakeUp !== undefined &&
    typeof rec.wakeUp === "object" &&
    !Array.isArray(rec.wakeUp)
  )
}
