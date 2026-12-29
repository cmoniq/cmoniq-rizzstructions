/**
 * Finds the contribution guides of a project and the sentences in them that read as binding,
 * by their wording alone and without a language model (`SRQ-RIZ-077`, `SRQ-RIZ-087`).
 */
import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import {
  isCommandTautology,
  isInstruction,
  needsPrecedingContext,
  splitSentenceGroups,
} from "./instruction-sentences.js"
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

type RuleBucket = "ai" | "binding" | "instruction"

const BUCKET_PRIORITY: Readonly<Record<RuleBucket, number>> = {
  ai: 3,
  binding: 2,
  instruction: 1,
}

interface ExtractedRule {
  bucket: RuleBucket
  text: string
}

function classifySentence(sentence: string): RuleBucket | undefined {
  if (AI_WORDING.test(sentence)) return "ai"
  if (NON_BINDING_CONVERSATIONAL.test(sentence) || isCommandTautology(sentence)) return undefined
  if (BINDING_WORDING.test(sentence)) return "binding"
  if (isInstruction(sentence)) return "instruction"
  return undefined
}

function extractGuideRules(pageText: string): ExtractedRule[] {
  const extracted: ExtractedRule[] = []
  for (const group of splitSentenceGroups(pageText)) {
    let previousEntry: { readonly index: number; readonly rule: ExtractedRule } | undefined
    for (let i = 0; i < group.length; i += 1) {
      const sentence = group[i]!
      const bucket = classifySentence(sentence)
      if (!bucket) {
        previousEntry = undefined
        continue
      }
      if (i > 0 && needsPrecedingContext(sentence)) {
        if (previousEntry && previousEntry.index === i - 1) {
          // Merge anaphoric follow-ups into the immediately preceding extracted rule to avoid duplication.
          previousEntry.rule.text = `${previousEntry.rule.text} ${sentence}`
          if (BUCKET_PRIORITY[bucket] > BUCKET_PRIORITY[previousEntry.rule.bucket]) {
            previousEntry.rule.bucket = bucket
          }
          previousEntry = { index: i, rule: previousEntry.rule }
          continue
        }
        const rule: ExtractedRule = { bucket, text: `${group[i - 1]!} ${sentence}` }
        extracted.push(rule)
        previousEntry = { index: i, rule }
        continue
      }
      const rule: ExtractedRule = { bucket, text: sentence }
      extracted.push(rule)
      previousEntry = { index: i, rule }
    }
  }
  return extracted
}

function readGuide(projectDir: string, guidePath: string): ContributionGuide {
  const extracted = extractGuideRules(readFileSync(guidePath, "utf8"))
  const aboutAi = extracted.filter((entry) => entry.bucket === "ai").map((entry) => entry.text)
  const otherBinding = extracted.filter((entry) => entry.bucket === "binding").map((entry) => entry.text)
  const otherInstructions = extracted.filter((entry) => entry.bucket === "instruction").map((entry) => entry.text)
  const rules = [...aboutAi, ...otherBinding]
  return {
    path: relative(projectDir, guidePath).replace(/\\/g, "/"),
    bindingRules: rules.slice(0, MAX_RULES_PER_GUIDE),
    omittedRules: Math.max(0, rules.length - MAX_RULES_PER_GUIDE),
    instructions: [...rules.slice(MAX_RULES_PER_GUIDE), ...otherInstructions],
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
