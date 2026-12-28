/**
 * Finds the contribution guides of a project and the sentences in them that read as binding,
 * by their wording alone and without a language model (`SRQ-RIZ-077`, `SRQ-RIZ-087`).
 */
import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { isInstruction, splitSentences } from "./instruction-sentences.js"
import { RELEASE_NAME } from "./project-procedures.js"

const GUIDE_FOLDERS = ["", "docs", ".github"] as const
/** Projects with several contribution pages keep them here. */
const GUIDE_BOOK_FOLDER = "docs/contributing"
const GUIDE_BOOK_PAGE = /\.(?:md|mdx|rst|adoc|txt)$/i
const GUIDE_NAME = /^contributing(\.(md|mdx|rst|adoc|txt))?$/i
/** More binding rules than this would bury the handbook template; the rest are listed as instructions. */
const MAX_RULES_PER_GUIDE = 12
const BINDING_WORDING = /\b(must|shall|required?|requires|mandatory|do not|don['’]t|never|not (?:allowed|accepted|permitted)|will be (?:declined|closed|rejected))\b/i
/** Conversational reassurances and non-obligations that use "don't"/"do not" without stating a rule. */
const NON_BINDING_CONVERSATIONAL =
  /\b(?:don['’]t|do\s+not)\s+(?:worry|take\s+this\s+personally|get\s+(?:too\s+)?stressed|have\s+to|always\s+need|need\s+to|involve|hesitate|be\s+afraid)\b/i
/** A rule about AI concerns the reader of the onboarding whatever its wording; `AI` counts only in capitals. */
const AI_WORDING = /\b(?:AI|LLMs?|[Ll]anguage [Mm]odels?|[Gg]enerative|Copilot|ChatGPT|Claude)\b/

/** One contribution guide with the sentences that read as binding, rules about AI first. */
export interface ContributionGuide {
  /** Path from the project directory, so a guide above a nested project starts with `../`. */
  readonly path: string
  readonly bindingRules: readonly string[]
  /** Binding sentences beyond the ones in `bindingRules`; they open `instructions`. */
  readonly omittedRules: number
  /** Every other instruction of the guide, also without a binding word. */
  readonly instructions: readonly string[]
}

function readGuide(projectDir: string, guidePath: string): ContributionGuide {
  const sentences = splitSentences(readFileSync(guidePath, "utf8"))
  const aboutAi = sentences.filter((sentence) => AI_WORDING.test(sentence))
  const otherBinding = sentences.filter(
    (sentence) => !AI_WORDING.test(sentence) && BINDING_WORDING.test(sentence) && !NON_BINDING_CONVERSATIONAL.test(sentence),
  )
  const rules = [...aboutAi, ...otherBinding]
  return {
    path: relative(projectDir, guidePath).replace(/\\/g, "/"),
    bindingRules: rules.slice(0, MAX_RULES_PER_GUIDE),
    omittedRules: Math.max(0, rules.length - MAX_RULES_PER_GUIDE),
    instructions: [
      ...rules.slice(MAX_RULES_PER_GUIDE),
      ...sentences.filter(
        (sentence) => !rules.includes(sentence) && isInstruction(sentence) && !NON_BINDING_CONVERSATIONAL.test(sentence),
      ),
    ],
  }
}

/** The guides in one folder: a page named after contributing, and in `docs/contributing` every page but the release page. */
function listGuides(dir: string, isGuide: (name: string) => boolean): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && isGuide(entry.name))
      .map((entry) => join(dir, entry.name))
      .sort()
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return []
    throw error
  }
}

/** Reads the guides of the project and, for a nested project, those of its repository. */
export function readContributionGuides(projectDir: string, repoRoot: string | null): ContributionGuide[] {
  const roots = [...new Set([projectDir, repoRoot ?? projectDir])]
  return roots
    .flatMap((root) => [
      ...GUIDE_FOLDERS.flatMap((folder) => listGuides(join(root, folder), (name) => GUIDE_NAME.test(name))),
      ...listGuides(join(root, GUIDE_BOOK_FOLDER), (name) => GUIDE_BOOK_PAGE.test(name) && !RELEASE_NAME.test(name)),
    ])
    .map((guidePath) => readGuide(projectDir, guidePath))
}
