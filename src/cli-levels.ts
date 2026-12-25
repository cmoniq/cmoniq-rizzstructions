/**
 * The levels of the command line.
 *
 * A level is a word of the path of the command line: the tool itself, a command, a
 * subcommand. Every level knows its own words and its own flags, so that the usage of a
 * level can be printed and an unknown word can be refused with the words of that level.
 */

/** One level of the command line. */
export interface LevelNode {
  /** The word that names the level. */
  readonly name: string
  /** What the level does, in one line. */
  readonly summary: string
  /** The synopsis of the level, without the path that leads to it. */
  readonly usage: string
  /** The flags of the level. */
  readonly flags: readonly string[]
  /** The levels below this one. */
  readonly children: readonly LevelNode[]
}

/** One word of the command line. */
export interface CliToken {
  /** The word as it was written. */
  readonly text: string
  /** What the word is in the command line. */
  readonly kind: "flag" | "value" | "word"
}

/**
 * The words of a command line, told apart.
 *
 * The value of a flag belongs to the flag: a flag that takes a value swallows the word
 * that follows it, so that the value is never mistaken for a command.
 */
export function tokenize(argv: readonly string[], valueFlags: readonly string[]): CliToken[] {
  const tokens: CliToken[] = []
  for (let index = 0; index < argv.length; index += 1) {
    const word = argv[index]!
    if (word.startsWith("-") && word.length > 1) {
      tokens.push({ text: word, kind: "flag" })
      const value = argv[index + 1]
      if (valueFlags.includes(word) && value !== undefined && !value.startsWith("-")) {
        tokens.push({ text: value, kind: "value" })
        index += 1
      }
      continue
    }
    tokens.push({ text: word, kind: "word" })
  }
  return tokens
}

/** The level the words of a command line address. */
export interface ResolvedLevel {
  /** The words that led to the level. */
  readonly path: readonly string[]
  /** The level itself. */
  readonly level: LevelNode
  /** The word of the command line that the level does not know. */
  readonly unknownCommand?: string
}

/**
 * The flags of the adoption of a skill file that take a value.
 *
 * The value of a flag belongs to the flag: the words of the command line are told apart with
 * this list, so that the value of a flag is never mistaken for the subject of the command.
 */
export const ADOPT_VALUE_FLAGS: readonly string[] = [
  "--config",
  "--domain",
  "--target",
  "--brief",
  "--nudge",
  "--priority",
  "--situation",
  "--trigger",
]

/**
 * The level the words of a command line address.
 *
 * The words of the command line are the words that are no flag and no value of a flag. A
 * level without words below it takes values, so the first word that names no level ends
 * the path there; a level with words below it refuses the word it does not know.
 */
export function resolveLevel(root: LevelNode, tokens: readonly CliToken[]): ResolvedLevel {
  const path: string[] = []
  let current: LevelNode = root
  for (const token of tokens) {
    if (token.kind !== "word") continue
    const child: LevelNode | undefined = current.children.find((entry) => entry.name === token.text)
    if (!child) {
      if (current.children.length === 0) break
      return { path, level: current, unknownCommand: token.text }
    }
    path.push(token.text)
    current = child
  }
  return { path, level: current }
}

/**
 * The usage of a level.
 *
 * The usage of the tool is the text it ships; the usage of a level below it names the
 * path, the words below it and the flags it takes.
 */
export function levelUsage(tool: string, path: readonly string[], level: LevelNode): string {
  if (path.length === 0) return level.usage
  const lines = ["Usage:", `  ${tool} ${path.join(" ")} ${level.usage}`.trimEnd()]
  if (level.children.length > 0) {
    lines.push("", "Commands:")
    for (const child of level.children) {
      lines.push(`  ${child.name} — ${child.summary}`)
    }
  }
  if (level.flags.length > 0) {
    lines.push("", "Flags:")
    for (const flag of level.flags) {
      lines.push(`  ${flag}`)
    }
  }
  return lines.join("\n")
}

/**
 * The words of the command line that name the command the run was asked to do.
 *
 * The path of the level leads to the command: the words below it are the command itself.
 */
export function commandWords(path: readonly string[], argv: readonly string[]): string {
  const command = argv[path.length]
  return [...path, ...(command ? [command] : [])].join(" ")
}

/**
 * The refusal of an unknown word.
 *
 * The refusal names the word that is not known and says where the word was looked for, lists
 * every word and every flag of that level — what exists instead — and gives the way out: the
 * command that prints the words of that level.
 */
export function unknownWordRefusal(
  tool: string,
  path: readonly string[],
  level: LevelNode,
  word: string,
  kind: "command" | "flag",
): string {
  const at = `${tool}${path.length > 0 ? ` ${path.join(" ")}` : ""}`
  const lines = [
    kind === "command"
      ? `REFUSED: the command "${word}" was not run: ${at} has no command by that name.`
      : `REFUSED: the flag "${word}" was not read: ${at} has no flag by that name.`,
    `  The word was: ${word}`,
    `  at the level: ${at}`,
  ]
  const commands = level.children.map((child) => child.name)
  if (commands.length > 0) lines.push(`  commands of this level: ${commands.join(", ")}`)
  if (level.flags.length > 0) lines.push(`  flags of this level: ${level.flags.join(", ")}`)
  lines.push(`  The way out: ${at} --help`)
  return lines.join("\n")
}

/**
 * The first flag of the command line that the level does not know.
 *
 * The value of a flag is not a flag: the tokenizer tells the two apart.
 */
export function unknownFlagOf(level: LevelNode, tokens: readonly CliToken[]): string | undefined {
  for (const token of tokens) {
    if (token.kind !== "flag") continue
    if (token.text === "--help" || token.text === "-h") continue
    if (!level.flags.includes(token.text)) return token.text
  }
  return undefined
}

/**
 * Tells whether the command line asks for the usage of the level.
 *
 * The options `--help` and `-h` ask for it at every level.
 */
export function asksForUsage(tokens: readonly CliToken[]): boolean {
  return tokens.some((token) => token.kind === "flag" && (token.text === "--help" || token.text === "-h"))
}

/**
 * The value of a flag of the command line.
 *
 * The value is the word that follows the flag. A flag at the end of the command line has
 * no value.
 */
export function readFlag(args: readonly string[], name: string): string | undefined {
  const idx = args.indexOf(name)
  if (idx < 0 || idx + 1 >= args.length) return undefined
  return args[idx + 1]
}

/**
 * Every value of a flag of the command line.
 *
 * A flag may be given more than once - `--path a --path b` names two paths.
 */
export function readMultiFlag(args: readonly string[], name: string): string[] {
  const values: string[] = []
  for (let i = 0; i < args.length; i++) {
    if (args[i] === name && i + 1 < args.length) {
      values.push(args[i + 1])
      i++
    }
  }
  return values
}
