/**
 * Reads the commands of a shell script that do work of the project (`SRQ-RIZ-088`).
 *
 * The script is read the way the shell reads it. So a text in quotes, a heredoc and an array stay with
 * the command they belong to, and a line of them is never taken for a command of its own.
 */
import {
  innerCommands,
  readShellText,
  shellWords,
  splitShellCommands,
  unwrapInvocation,
  type ShellText,
} from "@cmoniq/cmoniq-ide-adapter"

/** The words that a shell runs itself; they steer a script. `exec` and its like run the command behind them. */
const SHELL_WORDS: ReadonlySet<string> = new Set(
  (
    ". : [ [[ alias bg bind break builtin caller case cd compgen complete compopt continue declare dirs disown echo " +
    "enable esac eval exit export false fc fg function getopts hash help history jobs kill let local logout mapfile " +
    "popd printf pushd pwd read readarray readonly return set shift shopt source suspend test times trap true type " +
    "typeset ulimit umask unalias unset wait"
  ).split(" "),
)
/** A condition only asks, and the end of a block runs nothing: `if git diff --quiet; then`, `} >> file`. */
const CONDITION_OR_BLOCK_END = /^(?:if|elif|while|until|done|\})(?=[\s;)]|$)/
/** A test runs the programs in its substitutions for their result, as in `test -z "$(gofmt -l .)"`. */
const TESTS: ReadonlySet<string> = new Set(["test", "[", "[["])
const FUNCTION_HEAD = /^(?:function\s+([\w-]+)|([\w-]+)\s*\(\))/
const APPENDS_TO_VARIABLE = /^\w+\+=/

/** The lines of a script without its comment lines; a line that a backslash or an operator ends goes on below. */
function readLines(script: string): string[] {
  return script
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"))
    .join("\n")
    .replace(/\s*\\\n/g, " ")
    .replace(/(\|\||&&|\|)\n/g, "$1 ")
    .split("\n")
}

/** The lines of a script, each with the lines below it that its quote, its heredoc or its array still needs. */
function splitStatements(script: string): string[] {
  const lines = readLines(script)
  const statements: string[] = []
  for (let start = 0; start < lines.length; ) {
    let end = start + 1
    while (end <= lines.length && readShellText(lines.slice(start, end).join("\n")) === undefined) end += 1
    // Nothing below closes it: the line stands alone, so that no command behind it is lost.
    if (end > lines.length) end = start + 1
    statements.push(lines.slice(start, end).join("\n"))
    start = end
  }
  return statements
}

/** The programs that a text runs, as they are written: `./test` is a script of the project and no `test`. */
function listPrograms(read: ShellText): string[] {
  const own = splitShellCommands(read.text).flatMap((command) => {
    const words = shellWords(command)
    const behind = unwrapInvocation(words)?.argOffset
    return behind === undefined ? [] : [words[behind - 1]!]
  })
  return own.some((program) => TESTS.has(program)) ? [...own, ...innerCommands(read).flatMap(listPrograms)] : own
}

/**
 * The commands of a script in their order and without repeats, each as its first line. What only steers
 * the script is left out: words of the shell, conditions and calls of the script's own functions.
 */
export function readShellCommands(script: string): string[] {
  const statements = splitStatements(script)
  const functions = new Set(statements.flatMap((statement) => {
    const head = FUNCTION_HEAD.exec(statement)
    return head ? [head[1] ?? head[2]!] : []
  }))
  const steers = (program: string): boolean =>
    SHELL_WORDS.has(program) || functions.has(program) || APPENDS_TO_VARIABLE.test(program)
  const commands = statements.filter((statement) => {
    if (CONDITION_OR_BLOCK_END.test(statement)) return false
    const read = readShellText(statement)
    return read === undefined || !listPrograms(read).every(steers)
  })
  return [...new Set(commands.map((command) => command.replace(/\n[\s\S]*$/, " …")))]
}
