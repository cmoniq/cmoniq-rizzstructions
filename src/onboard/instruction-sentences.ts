/** Splits a page into sentences and recognises the instructions among them by their wording alone (`SRQ-RIZ-087`). */

const FENCED_BLOCK = /^[ \t]*(`{3,}|~{3,})[^\n]*\n([\s\S]*?)^[ \t]*\1.*$/gm
/** A longer block is an example, not the command of the sentence before it. */
const MAX_INLINED_COMMANDS = 3
/** First words that open an instruction in a contribution guide or a release page. */
const IMPERATIVE_START = new RegExp(
  "^(?:please |always |then |first,? |finally,? |next,? )*(?:" +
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

/** The sentences and list items of a page; the commands of a short code block join the sentence that announces them. */
export function splitSentences(pageText: string): string[] {
  return pageText
    .replace(/\r\n/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/:[ \t]*\n+(?=[ \t]*(?:`{3,}|~{3,}))/g, ":\n")
    .replace(FENCED_BLOCK, (_block: string, _fence: string, body: string, offset: number, page: string) => {
      const commands = body
        .split("\n")
        .map((line) => line.replace(/^\s*\$\s+/, "").trim())
        .filter((line) => line !== "" && !line.startsWith("#"))
      const isAnnounced = page.slice(0, offset).endsWith(":\n")
      return isAnnounced && commands.length <= MAX_INLINED_COMMANDS ? commands.map((command) => `\`${command}\``).join(", ") : ""
    })
    .replace(/^#{1,6} .*$/gm, "")
    .split(/\n\s*\n|\n(?=\s*(?:[-*+]|\d+[.)])\s)/)
    .map((block) => block.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").replace(/\s+/g, " ").trim())
    .flatMap((block) => block.split(/(?<=[.!?])\s+(?=[A-Z`*"])/))
    .filter((sentence) => sentence !== "")
}

function stripMarkup(sentence: string): string {
  return sentence.replace(/^(?:\[[ x]\]\s*)?[*_]*/, "")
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
