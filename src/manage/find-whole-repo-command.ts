/**
 * Finds a command for the whole repository in a short text of a project handbook (`SRQ-RIZ-077`).
 *
 * The short texts return during the work, often after every edit. So a command in them has to name the
 * part that the edit touched. A text that only describes a command, such as "a focused pytest command" or
 * "the cargo test that covers the changed crate", leaves the part to the agent and is no such command.
 */

/** These run on everything until an argument names a part. */
const NARROWED_BY_ANY_ARGUMENT: readonly string[] = [
  String.raw`(?:npm|pnpm|yarn)\s+test`,
  String.raw`(?:npm|pnpm)\s+run\s+(?:build|lint|check)`,
  String.raw`yarn\s+(?:build|lint|check)`,
  // A variable in front of `make` names the part: `TEST_ONLY=core make test`.
  String.raw`(?<![A-Z0-9_]+=\S+\s)make(?:\s+(?:test|lint|check))+`,
  "pytest",
  String.raw`cargo\s+(?:test|check|clippy)`,
]

/** These run on everything until the one flag that chooses tests follows; every other flag keeps the whole. */
const NARROWED_BY_ONE_FLAG: readonly string[] = [
  String.raw`go\s+test\s+\.\/\.\.\.(?!\s+-run\b)`,
  String.raw`(?:\.\/)?mvnw?\s+(?:test|verify)(?!\s+-D(?:test|it\.test)=)`,
  String.raw`(?:\.\/)?gradlew?\s+(?:test|check)(?!\s+--tests\b)`,
]

/** The words with which a sentence goes on behind a command that it gives: "run pytest after edits". */
const GOES_ON_WITH =
  "after|again|and|as|at|before|but|each|every|first|followed|for|from|if|in|instead|locally|now|on|once|or|" +
  String.raw`(?:(?:must|should|has\s+to)\s+)?pass(?:es)?|` +
  "so|succeeds|suite|then|to|twice|until|when|whenever|while|with|without"
const PHRASE_ENDS = String.raw`[^\S\n]*(?:$|[\n()\[\]|&]|[.,;:!?](?=\s|$)|\d?>)|\s+[–—-]\s|\s+(?:${GOES_ON_WITH})\b`
/** "The npm test command" is the command itself, "a focused npm test command" is one of its kind. */
const BEHIND_ARTICLE = String.raw`(?<=\bthe\s+)`
const NAMED_AS_ITSELF = String.raw`(?=\s+(?:command|script|target|task)\b(?!\s+(?:that|which|for|of)\b))`

/** The place at which a text gives a command, whatever it says around it. */
function givenCommand(command: string, phraseEnds: string): RegExp {
  return new RegExp(
    String.raw`(?<![\w-])(?:${command}(?!\w)(?=${phraseEnds})|${BEHIND_ARTICLE}${command}${NAMED_AS_ITSELF})`,
    "i",
  )
}

const GIVEN_COMMANDS: readonly RegExp[] = [
  ...NARROWED_BY_ANY_ARGUMENT.map((command) => givenCommand(command, PHRASE_ENDS)),
  ...NARROWED_BY_ONE_FLAG.map((command) => givenCommand(command, String.raw`${PHRASE_ENDS}|\s+-`)),
]

/** A clause that forbids a command ("never run ...", "avoid ...") gives none; the dots of `./gradlew` and `./...` do not end it. */
const FORBIDDING_CLAUSE =
  /\b(?:never|do\s+not|don't|avoid|instead\s+of|rather\s+than)\b(?:[^.!;\n]|\.\/(?:\.{3})?){0,120}/gi
/** Behind "run", the text in backticks is the complete command, whatever word follows. */
const RUN_IN_BACKTICKS = /\b(?:re)?run(?:ning)?\s+`[^`\n]+`/gi
const QUOTE_MARKS = /[`"'*“”‘’]/g

/** The command for the whole repository that a short text gives, as the text writes it. */
export function findWholeRepoCommand(text: string): string | undefined {
  const giving = text.replace(FORBIDDING_CLAUSE, " ").replace(RUN_IN_BACKTICKS, "$&\n").replace(QUOTE_MARKS, " ")
  for (const pattern of GIVEN_COMMANDS) {
    const found = pattern.exec(giving)
    if (found) return found[0]
  }
  return undefined
}

/** What an author writes instead; every command in it passes the check. */
export const SCOPED_COMMAND_HINT =
  "write the command for one file or package into these short texts, because they return during the work, and " +
  "name the part that an edit touches with a placeholder: `pytest <test file>`, `npm test -- <test file>`, " +
  "`cargo test -p <crate>`. A command for the whole repository belongs in the rules file of the handbook."
