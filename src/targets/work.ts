import { handbookNames } from "./join.js"

/**
 * The work at hand, and what it means for the session.
 *
 * Everything in here is a pure function over the state of a session: what the work that
 * is at hand says, which overlays have to leave the session, and what the agent is told
 * when the work moved to another project handbook. The adapter owns the side effects — the rules on
 * disk, the tools of the session, the status it publishes — and asks these functions what
 * to do.
 */

/**
 * How many user turns count as the work that is at hand right now.
 *
 * The digest holds the user's turns and the details of the tools, newest last. Only the
 * turns count for the work: they say what the session is about, while the details of the
 * tools are the tools. Three turns show what the work is now, and they are few enough that
 * the work of a moment ago does not keep an overlay on.
 */
const RECENT_WORK_TURNS = 3

/** The work that is at hand: the last user turns and the paths that were touched. */
export interface RecentWork {
  /** What the user said lately. */
  readonly text: string
  /** The paths that were touched lately. */
  readonly paths: readonly string[]
}

/**
 * The work that is at hand right now.
 *
 * The first request of the session is not part of it: that request names the topic of the
 * session, and a topic is not the work of this turn. A project handbook and an overlay wear the work
 * that is at hand, so an overlay whose work has left the session falls away again instead
 * of staying for the rest of the session.
 */
export function recentWorkOf(
  current: {
    readonly lastPrompt: string
    readonly digest: readonly string[]
    readonly recentPaths: readonly string[]
  },
  cwd: string | undefined,
): RecentWork {
  const turns = current.digest
    .filter((entry) => entry.startsWith("user: "))
    .slice(-RECENT_WORK_TURNS)
  return {
    text: [current.lastPrompt, ...turns].filter(Boolean).join("\n"),
    paths: [...current.recentPaths, ...(cwd ? [cwd] : [])],
  }
}

/** The tools whose path is the work itself: a read or a shell command only looks around. */
const WRITING_TOOLS = ["write", "edit"]

/**
 * The work that decides the project handbook (SRQ-RIZ-003, SRQ-RIZ-015): the user's turns
 * and the files that were written.
 *
 * An agent reads the files of other projects to learn from them; a read must not make their
 * handbook fit, neither as a path nor as the path in the line of the digest, which the
 * identification would find in the text. The craft domains still wear the paths that were
 * read (`recentWorkOf`): reading code of a craft is work of that craft.
 */
export function handbookWorkOf(digest: readonly string[]): { readonly text: string; readonly paths: readonly string[] } {
  const kept = digest.filter(
    (entry) => entry.startsWith("user: ") || WRITING_TOOLS.some((tool) => entry.startsWith(`${tool}: `)),
  )
  return {
    text: kept.join("\n"),
    paths: kept.filter((entry) => !entry.startsWith("user: ")).map((entry) => entry.slice(entry.indexOf(": ") + 2)),
  }
}

/**
 * The overlays whose work has left the session (SRQ-RIZ-016).
 */
export function overlaysToRemove(
  useTargets: ReadonlySet<string>,
  atHand: ReadonlySet<string>,
): string[] {
  const gone: string[] = []
  for (const id of useTargets) {
    if (atHand.has(id)) continue
    gone.push(id)
  }
  return gone
}

/** The notice when a low-confidence guess suggests another project handbook. */
export interface DivergenceNotice {
  /** The line that says what the work looks like now. */
  readonly line: string
  /** The whole notice, as it goes into the system message. */
  readonly text: string
}

/**
 * The words of the notice when a low-confidence guess suggests other project handbooks.
 */
export function divergenceNotice(
  current: { readonly handbooks: readonly string[] },
  suggested: readonly string[],
): DivergenceNotice {
  const loaded =
    current.handbooks.length === 0
      ? "no project handbook is loaded — the general layer is in place"
      : `the ${handbookNames(current.handbooks)} project handbook${current.handbooks.length > 1 ? "s" : ""} ${current.handbooks.length > 1 ? "are" : "is"} still loaded`
  const line = `The work now looks like ${handbookNames(suggested)} work, but ${loaded}.`
  return {
    line,
    text: [
      "",
      line,
      "The confidence is too low to switch automatically — keep working and the project handbook will switch once the signals are clear.",
      "",
    ].join("\n"),
  }
}
