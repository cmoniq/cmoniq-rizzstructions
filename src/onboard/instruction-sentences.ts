/**
 * Splits a page into sentences, recognises instructions by their wording alone, filters
 * self-referential command tautologies, and detects anaphoric instructions that depend on the
 * immediately preceding sentence (`SRQ-RIZ-077`, `SRQ-RIZ-087`).
 */

const FENCED_BLOCK = /^[ \t]*(`{3,}|~{3,})[^\n]*\n([\s\S]*?)^[ \t]*\1.*$/gm
/** A longer block is an example, not the command of the sentence before it. */
const MAX_INLINED_COMMANDS = 3
/** Structural break marker used internally so headings, rules, and un-inlined blocks never leak context across sections. */
const SECTION_BREAK = "\u0000"
const LIST_ITEM_PREFIX = /^\s*(?:[-*+]|\d+[.)])\s+/
/** First words that open an instruction in a contribution guide or a release page. */
const IMPERATIVE_START = new RegExp(
  "^(?:please |always |then |first,? |finally,? |next,? |otherwise,? )*(?:" +
    "add|avoid|base|build|bump|change|check|choose|clone|commit|configure|confirm|copy|create|define|delete|describe|document|" +
    "enable|ensure|explain|fix|fork|follow|format|generate|give|implement|include|increment|install|keep|leave|limit|link|make|" +
    "mark|merge|modify|move|name|open|place|post|prefer|prefix|provide|publish|pull|push|put|rebase|reference|regenerate|" +
    "remove|rename|replace|run|separate|set|sign|split|squash|start|stick|submit|switch|tag|target|test|try|update|upgrade|use|" +
    "verify|wait|wrap|write)\\b",
  "i",
)
/** An invitation or a description that opens like an instruction. */
const NO_INSTRUCTION = /^(?:open[- ]source\b|check out (?:our|the)\b|feel free\b)|\b(?:this|that|it|everything) should\b/i
/** Obligations without a binding word: "tests should pass", "commit messages follow X", "every change needs a test". */
const OBLIGATION = /\bshould\b|^(?:commit messages?|branch(?:es| names?)|pull requests?)\s+follow\b|^(?:every|each|all)\b.*\b(?:needs?|follows?|has|have)\b/i

/** Leading transition words that sequence steps without adding a rule constraint. */
const LEADING_STEP_OPENER = /^(?:(?:please|then|next,?|finally,?|first,?|you\s+(?:can|should|may))\s+)+/i
/** Timing, conditional, scope, or negative constraints that make a command instruction actionable. */
const ACTIONABLE_CONSTRAINT =
  /\b(?:before|after|prior\s+to|when|whenever|while|until|unless|if|only|instead(?:\s+of)?|rather\s+than|without|never|do\s+not|don['’]t|avoid|except|otherwise|make\s+sure|ensure|verify|from\s+the\b|inside\s+(?:the\s+)?|in\s+the\s+root|in\s+ci|locally|first\b|watch\s+mode)\b/i
const CLI_FLAG = /(?:^|[\s`])--?[a-zA-Z][\w-]*/
const ENV_ASSIGNMENT = /\b[A-Z][A-Z0-9_]*=\S+/
const MULTI_COMMAND = /&&|\|\||;|`[^`]+`\s+(?:and|or|then)\s+`[^`]+`/i

const PACKAGE_RUNNERS = String.raw`(?:pnpm(?:\s+run)?|npm(?:\s+run)?|yarn(?:\s+run)?|bun(?:\s+run)?|deno\s+task|cargo|go|make|just)`
/** A bare self-referential command tautology without constraints is always short; long rules carry extra detail. */
const MAX_TAUTOLOGY_CHARS = 200

interface TautologyCategory {
  readonly action: RegExp
  readonly command: RegExp
  readonly tool?: RegExp
}

/** Standard lifecycle actions whose bare commands add no constraint beyond running the command itself. */
const TAUTOLOGY_CATEGORIES: readonly TautologyCategory[] = [
  {
    // Generic install commands only; strict modes such as `npm ci` carry a lockfile constraint.
    action: /^install(?:\s+(?:all|the|project))?\s+(?:dependencies|deps|packages)$|^install$/i,
    command:
      /^(?:(?:pnpm|npm|yarn|bun)\s+(?:i|install)|yarn|pip\s+install|uv\s+sync|poetry\s+install|bundle\s+install|composer\s+install|cargo\s+fetch)$/i,
  },
  {
    action:
      /^(?:build|compile)(?:\s+(?:all|the))?(?:\s+(?:packages?|project|codebase|code|workspace|repo(?:sitory)?|app(?:lication)?|everything|bundles?))?$/i,
    command: new RegExp(`^(?:${PACKAGE_RUNNERS}\\s+(?:build|compile)|tsc)$`, "i"),
  },
  {
    action:
      /^(?:(?:run|start|execute|launch)(?:\s+(?:all|the))?\s+)?(?:tests?|test\s+runner|test\s+suite|unit\s+tests?)$|^test(?:\s+(?:all|the))?(?:\s+(?:packages?|project|codebase|code|repo(?:sitory)?|app(?:lication)?))?$/i,
    command: new RegExp(`^(?:${PACKAGE_RUNNERS}\\s+(?:test|tests)|vitest|jest|pytest|mocha)$`, "i"),
    tool: /^(?:vitest|jest|pytest|mocha)$/i,
  },
  {
    action:
      /^(?:lint|format|lint\s+and\s+format|format\s+and\s+lint|typecheck|type[- ]check)(?:\s+(?:all|the))?(?:\s+(?:codebase|code|project|files?|packages?|repo(?:sitory)?))?$/i,
    command: new RegExp(
      `^(?:${PACKAGE_RUNNERS}\\s+(?:lint|format|fmt|typecheck|type-check|check)|eslint|prettier|biome|ruff|oxlint|clippy)$`,
      "i",
    ),
    tool: /^(?:eslint|prettier|biome|ruff|oxlint|clippy|tsc|typescript)$/i,
  },
  {
    action: /^(?:start|run|launch)(?:\s+(?:the))?\s+(?:dev(?:elopment)?\s+server|server|app(?:lication)?)$/i,
    command: new RegExp(`^${PACKAGE_RUNNERS}\\s+(?:dev|start|serve)$`, "i"),
  },
]

const ANAPHORIC_OPENING =
  /^(?:(?:please|always|never|do\s+not|don['’]t)\s+)*(?:this|that|these|those|it|they|them|such)\b/i
const ANAPHORIC_TRANSITION =
  /^(?:otherwise|therefore|hence|thus|accordingly|if\s+so|in\s+that\s+case|for\s+this(?:\s+reason)?|(?:with|for|in)\s+(?:this|that|these|those)\b)/i
const ANAPHORIC_OBJECT =
  /^(?:(?:please|always|then|first,?|finally,?|next,?|never|do\s+not|don['’]t)\s+)*(?:make\s+sure|be\s+sure|check\s+that|ensure(?:\s+that)?|[a-z]+(?:\s+(?:to|for|with|on|in|about|doing|using|running))?)\s+(?:this|that|these|those|it|them|one(?:\s+of\s+(?:these|those|them))?)\b/i
const BACKWARD_REFERENCE =
  /\b(?:see\s+above|the\s+above|mentioned\s+above|listed\s+above|described\s+above|(?:rules|guidelines|steps|instructions|format|conventions?)\s+above|the\s+same\s+(?:format|style|convention|prefix|pattern|rule|approach|structure))\b/i
const UNQUALIFIED_REFERENT =
  /^(?:(?:please|always|never|do\s+not|don['’]t)\s+)*(?:use|add|include|follow|keep|apply|prefer|stick\s+to|choose|pick|provide|specify)\s+(?:a|an|the)\s+(?:prefix|scope|format|convention|style|standard|pattern|syntax|template|spec(?:ification)?|guideline|guidelines|rule|rules)\s*[.!]?$/i

function splitBlockSentences(block: string): string[] {
  return block
    .replace(LIST_ITEM_PREFIX, "")
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+(?=[A-Z`*"])/)
    .filter((sentence) => sentence !== "")
}

/**
 * Splits a page into contiguous context groups of sentences.
 *
 * Headings, horizontal rules, un-inlined code blocks, and separate list items begin a new group so
 * preceding-context attachment never crosses unrelated sections or list entries.
 */
export function splitSentenceGroups(pageText: string): string[][] {
  const prepared = pageText
    .replace(/\u0000/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/:[ \t]*\n+(?=[ \t]*(?:`{3,}|~{3,}))/g, ":\n")
    .replace(FENCED_BLOCK, (_block: string, _fence: string, body: string, offset: number, page: string) => {
      const commands = body
        .split("\n")
        .map((line) => line.replace(/^\s*\$\s+/, "").trim())
        .filter((line) => line !== "" && !line.startsWith("#"))
      const isAnnounced = page.slice(0, offset).endsWith(":\n")
      return isAnnounced && commands.length <= MAX_INLINED_COMMANDS
        ? commands.map((command) => `\`${command}\``).join(", ")
        : `\n\n${SECTION_BREAK}\n\n`
    })
    .replace(/^#{1,6} .*$/gm, `\n\n${SECTION_BREAK}\n\n`)
    .replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, `\n\n${SECTION_BREAK}\n\n`)

  const groups: string[][] = []
  for (const section of prepared.split(SECTION_BREAK)) {
    let proseGroup: string[] = []
    const flushProse = (): void => {
      if (proseGroup.length > 0) {
        groups.push(proseGroup)
        proseGroup = []
      }
    }
    for (const block of section.split(/\n\s*\n|\n(?=\s*(?:[-*+]|\d+[.)])\s)/)) {
      const trimmed = block.trim()
      if (!trimmed) continue
      const sentences = splitBlockSentences(block)
      if (sentences.length === 0) continue
      if (LIST_ITEM_PREFIX.test(block)) {
        flushProse()
        groups.push(sentences)
      } else {
        proseGroup.push(...sentences)
      }
    }
    flushProse()
  }
  return groups
}

/** The sentences and list items of a page; the commands of a short code block join the sentence that announces them. */
export function splitSentences(pageText: string): string[] {
  return splitSentenceGroups(pageText).flat()
}

function stripMarkup(sentence: string): string {
  return sentence.replace(/^(?:\[[ x]\]\s*)?[*_]*/, "").replace(/[*_]+$/, "")
}

/** True when a colon introduces a forward list or command ("Use this command: `npm ci`"), not a URL or inline code. */
function hasCataphoricColon(sentence: string): boolean {
  const withoutCodeAndUrls = sentence.replace(/`[^`]*`/g, "").replace(/\bhttps?:\/\/\S+/gi, "")
  return /:\s|:$/.test(withoutCodeAndUrls)
}

function unwrapBackticks(text: string): string {
  return text.trim().replace(/^`([^`]+)`$/, "$1").trim()
}

/** Says whether a sentence opens with an order: "Run the tests". */
export function opensAsImperative(sentence: string): boolean {
  const plain = stripMarkup(sentence)
  return !NO_INSTRUCTION.test(plain) && IMPERATIVE_START.test(plain)
}

/** Says whether a sentence tells the reader to do something, with or without a binding word. */
export function isInstruction(sentence: string): boolean {
  const plain = stripMarkup(sentence)
  return opensAsImperative(sentence) || (!NO_INSTRUCTION.test(plain) && OBLIGATION.test(plain))
}

/**
 * Says whether a sentence is a self-referential command tautology that merely tells the caller to
 * run a standard install/build/test/lint/dev command without adding a constraint, flag,
 * prerequisite, or caveat.
 */
export function isCommandTautology(sentence: string): boolean {
  const body = stripMarkup(sentence).trim().replace(/[.!]+$/, "").replace(LEADING_STEP_OPENER, "").trim()
  if (!body || body.length > MAX_TAUTOLOGY_CHARS) return false
  if (ACTIONABLE_CONSTRAINT.test(body) || CLI_FLAG.test(body) || ENV_ASSIGNMENT.test(body) || MULTI_COMMAND.test(body)) {
    return false
  }

  const actionWithCmd = /^(.+?)\s*(?:\b(?:with|using|via|by\s+running)\s+|:\s*)(`[^`]+`|.+)$/i.exec(body)
  if (actionWithCmd) {
    const action = actionWithCmd[1]!.trim()
    const command = unwrapBackticks(actionWithCmd[2]!)
    if (TAUTOLOGY_CATEGORIES.some((category) => category.action.test(action) && category.command.test(command))) {
      return true
    }
  }

  const purposeThenCmd = /^to\s+(.+?),\s*(?:please\s+)?(?:run|execute|type|use)\s+(`[^`]+`|.+)$/i.exec(body)
  if (purposeThenCmd) {
    const action = purposeThenCmd[1]!.trim()
    const command = unwrapBackticks(purposeThenCmd[2]!)
    if (TAUTOLOGY_CATEGORIES.some((category) => category.action.test(action) && category.command.test(command))) {
      return true
    }
  }

  const runCmd = /^(?:run|execute|type|use)\s+(`[^`]+`|.+?)(?:\s+to\s+(.+))?$/i.exec(body)
  if (runCmd) {
    const command = unwrapBackticks(runCmd[1]!)
    const purpose = runCmd[2]?.trim()
    if (
      TAUTOLOGY_CATEGORIES.some(
        (category) => category.command.test(command) && (purpose === undefined || category.action.test(purpose)),
      )
    ) {
      return true
    }
  }

  const toolUse = /^(?:we\s+)?use\s+(`[^`]+`|\S+)\s+to\s+(.+)$/i.exec(body)
  if (toolUse) {
    const tool = unwrapBackticks(toolUse[1]!)
    const purpose = toolUse[2]!.trim()
    if (TAUTOLOGY_CATEGORIES.some((category) => category.tool?.test(tool) === true && category.action.test(purpose))) {
      return true
    }
  }

  return false
}

/**
 * Says whether an extracted instruction starts anaphorically or relies on the immediately preceding
 * sentence for its referent (for example "Please use a prefix." after "We use Conventional Commits.").
 */
export function needsPrecedingContext(sentence: string): boolean {
  const plain = stripMarkup(sentence).trim()
  if (BACKWARD_REFERENCE.test(plain) || UNQUALIFIED_REFERENT.test(plain) || ANAPHORIC_TRANSITION.test(plain)) {
    return true
  }
  if (hasCataphoricColon(plain)) return false
  return ANAPHORIC_OPENING.test(plain) || ANAPHORIC_OBJECT.test(plain)
}
