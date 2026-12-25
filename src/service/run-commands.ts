import {
  HEREDOC_WORD,
  innerCommands,
  readShellText,
  shellWords,
  splitShellCommands,
  takeRedirections,
  unwrapInvocation,
  type Invocation,
  type ShellText,
} from "@cmoniq/cmoniq-ide-adapter"

/** One command that the shell runs. */
export interface RunCommand {
  /** The name of the program; a mere assignment runs none. */
  readonly program?: string
  /** The words of the command, its assignments included. */
  readonly words: readonly string[]
}

/** The programs that run a script, which stands in one of their words or in a heredoc. */
const SHELLS: ReadonlySet<string> = new Set(["bash", "sh", "zsh", "dash", "ssh"])

/** The programs that run a program of a package, with the words that may stand before the name of that program. */
const PACKAGE_RUNNERS: ReadonlyMap<string, readonly string[]> = new Map([
  ["npx", []],
  ["bunx", []],
  ["pnpx", []],
  ["uvx", []],
  ["npm", ["exec", "x"]],
  ["pnpm", ["exec", "dlx"]],
  ["yarn", ["exec", "dlx"]],
  ["bun", ["x"]],
])

/** A script in a script in a script: nobody writes it deeper. */
const DEEPEST_SCRIPT = 3

/**
 * Every command that a shell command runs.
 *
 * The commands of a substitution count, and so do the commands of a script for another shell, as in
 * `ssh box 'docker logs app'`. A text for any other program - the message of a commit, the heredoc
 * of `cat` - runs nothing. A command that the shell cannot read runs nothing either.
 */
export function commandsRunBy(command: string, depth = 0): readonly RunCommand[] {
  const read = depth < DEEPEST_SCRIPT ? readShellText(command) : undefined
  return read ? commandsOf(read, depth) : []
}

function commandsOf(read: ShellText, depth: number): readonly RunCommand[] {
  const heredocs = read.heredocs.map((body) => body.text)
  const own = splitShellCommands(read.text).flatMap((command) => {
    const handedOver = heredocs.splice(0, command.split(HEREDOC_WORD).length - 1)
    const words = shellWords(takeRedirections(command)?.command ?? command)
    const invocation = unwrapInvocation(words)
    if (!invocation) return [{ words }]
    const scripts = SHELLS.has(invocation.name) ? [...invocation.args.filter((word) => /\s/.test(word)), ...handedOver] : []
    return [{ program: programOf(invocation), words }, ...scripts.flatMap((script) => commandsRunBy(script, depth + 1))]
  })
  return [...own, ...innerCommands(read).flatMap((inner) => commandsOf(inner, depth))]
}

/** The program that does the work: `npx --yes @scope/tool@4 list` runs `tool`. */
function programOf({ name, args }: Invocation): string {
  const between = PACKAGE_RUNNERS.get(name)
  if (!between) return name
  const words = args.filter((word) => !word.startsWith("-"))
  const program = between.includes(words[0]) ? words[1] : words[0]
  return program?.replace(/^.*\//, "").replace(/@.*$/, "") || name
}
