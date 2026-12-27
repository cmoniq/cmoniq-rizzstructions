/**
 * Finds the contribution guides of a project and the sentences in them that read as binding,
 * by their wording alone and without a language model (`SRQ-RIZ-077`).
 */
import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"

const GUIDE_FOLDERS = ["", "docs", ".github"] as const
const GUIDE_NAME = /^contributing(\.(md|mdx|rst|adoc|txt))?$/i
/** More rules than this would bury the onboarding; the guide itself is named for the rest. */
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
  /** Binding sentences beyond the ones listed. */
  readonly omittedRules: number
}

function splitSentences(guideText: string): string[] {
  const withoutCode = guideText
    .replace(/\r\n/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^[ \t]*(`{3,}|~{3,})[\s\S]*?^[ \t]*\1.*$/gm, "")
  return withoutCode
    .replace(/^#{1,6} .*$/gm, "")
    .split(/\n\s*\n|\n(?=\s*(?:[-*+]|\d+[.)])\s)/)
    .map((block) => block.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").replace(/\s+/g, " ").trim())
    .flatMap((block) => block.split(/(?<=[.!?])\s+(?=[A-Z`*"])/))
    .filter((sentence) => sentence !== "")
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
  }
}

/** Reads the guides of the project and, for a nested project, those of its repository. */
export function readContributionGuides(projectDir: string, repoRoot: string | null): ContributionGuide[] {
  const roots = [...new Set([projectDir, repoRoot ?? projectDir])]
  return roots.flatMap((root) =>
    GUIDE_FOLDERS.flatMap((folder) => {
      const dir = join(root, folder)
      let entries
      try {
        entries = readdirSync(dir, { withFileTypes: true })
      } catch (error) {
        if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return []
        throw error
      }
      return entries
        .filter((entry) => entry.isFile() && GUIDE_NAME.test(entry.name))
        .map((entry) => readGuide(projectDir, join(dir, entry.name)))
    }),
  )
}
