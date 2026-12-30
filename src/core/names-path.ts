/**
 * Whether the work names a file or a folder of the project (`SRQ-RIZ-089`).
 *
 * Agents read and change many files through the shell. The command is therefore read as it is
 * written, with the parts that `commandMatches` passes over: the file of a `grep`, a redirect, the
 * list of a loop, the text of a heredoc.
 */

/** The facts of a moment in which a path can be named. */
export interface PathFacts {
  readonly path?: string
  readonly changedPaths?: readonly string[]
  readonly command?: string
  /** The root of the project; the folders above it do not belong to the project. */
  readonly projectDir?: string
}

/** One slash between two names, whatever the system and the quoting wrote. */
const withSlashes = (text: string) => text.replace(/[\\/]+/g, "/")

const escapePattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** A sign of which the names of files consist, in every script. */
const NAME_SIGN = String.raw`[\p{L}\p{N}_.-]`
const NAME_STARTS = `(?<!${NAME_SIGN})`
const NAME_ENDS = `(?!${NAME_SIGN})`

/**
 * The pattern of a path as whole names: `docs/` is not found in `mydocs/`, nor `orders.ts` in `orders.tsx`.
 *
 * A path that begins or ends with a sign is open there: `.sql` is the ending of many files,
 * `src/render_` the beginning. A folder also counts without its last slash, as in `cd src/api`; a
 * single name such as `docs` needs a slash on one side, because it can be an ordinary word.
 */
export function toPattern(written: string): RegExp {
  const path = withSlashes(written)
  const start = /^[\p{L}\p{N}]/u.test(path) ? NAME_STARTS : ""
  // A point may follow: `.env` also means `.env.local`, and a path can end a sentence.
  const end = /[\p{L}\p{N}]$/u.test(path) ? String.raw`(?![\p{L}\p{N}_-])` : ""
  if (!path.endsWith("/")) return new RegExp(`${start}${escapePattern(path)}${end}`, "iu")
  const folder = escapePattern(path.slice(0, -1))
  const withoutSlash = path.slice(0, -1).includes("/") ? start : "(?<=/)"
  return new RegExp(`${start}${folder}/|${withoutSlash}${folder}${NAME_ENDS}`, "iu")
}

/**
 * The text without the directory of the project: what stands above the project is no place in it.
 *
 * A project can lie in `/app`, and `src/app/page.tsx` keeps its folder `app`.
 */
function withinProject(text: string, projectDir: string | undefined): string {
  const slashed = withSlashes(text)
  const root = withSlashes(projectDir ?? "").replace(/\/$/, "")
  return root ? slashed.replace(new RegExp(`${NAME_STARTS}${escapePattern(root)}(?:/|${NAME_ENDS})`, "giu"), "") : slashed
}

/** Whether the path of the tool call, a changed file or the shell command names one of the paths. */
export function namesOneOf(paths: readonly string[], facts: PathFacts): boolean {
  const texts = [facts.path, ...(facts.changedPaths ?? []), facts.command]
    .filter((text): text is string => Boolean(text))
    .map((text) => withinProject(text, facts.projectDir))
  return paths.some((path) => {
    const pattern = toPattern(path)
    return texts.some((text) => pattern.test(text))
  })
}
