/**
 * Proposes conditional instructions from the rules of a project that name a command, a path or a
 * moment of the work (`SRQ-RIZ-089`). It only proposes: the developer decides what enters the playbook.
 */
import { existsSync } from "node:fs"
import { join } from "node:path"
import type { ContributionGuide } from "./contribution-guides.js"
import type { ProjectProcedures } from "./project-procedures.js"

/** Moments that a rule names in words, and the command at which each one happens. */
const MOMENTS = [
  { wording: /\b(?:before|when|prior to)\b[^.]*\bcommit(?:s|ting)?\b|\bcommit messages?\b/i, command: "git commit" },
  { wording: /\b(?:before|when|prior to)\b[^.]*\bpush(?:es|ing)?\b|\b(?:never|do not|don['’]t)\s+(?:force[- ])?push\b/i, command: "git push" },
  { wording: /\b(?:before|when|prior to)\b[^.]*\b(?:pull requests?|PRs?)\b/i, command: "gh pr create" },
] as const
const EXECUTABLES =
  /^(?:\.\/\S+|(?:npm|npx|yarn|pnpm|bun|bunx|deno|node|git|gh|make|just|task|cargo|go|python3?|pytest|pip|uv|poetry|tox|nox|hatch|ruff|mvn|gradle|bundle|rake|composer|docker|twine)\s+\S)/
/** At its own command, "Run `npm test`" says nothing new. */
const ONLY_NAMES_COMMAND = /^(?:then |first,? )?(?:run|use|execute|type) (?:the )?(?:tests? (?:with|using) )?`[^`]+`[^`]{0,40}$/i
/** The commands that publish a version; at each one, the whole release page is of use. */
const RELEASE_COMMAND = /\b(?:publish|release|version|upload|tag|--follow-tags)\b/
/** A place for the reader to fill in ends the part of a command that can be matched. */
const PLACEHOLDER = /\s*(?:[<[{$]|\.\.\.|…).*$/

/** One proposal; `instruction` has the shape of an entry of `conditionalInstructions`. */
export interface ProposedInstruction {
  readonly sources: readonly string[]
  readonly instruction: Readonly<Record<string, unknown>>
}

interface Trigger {
  readonly key: string
  readonly on: "tool.before" | "tool.after"
  readonly when: Readonly<Record<string, unknown>>
}

function commandTrigger(command: string): Trigger {
  const pattern = command.replace(/^\.\//, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ +/g, "\\s+")
  return { key: command, on: "tool.before", when: { commandMatches: `(?<![\\w-])${pattern}(?!\\S)` } }
}

/** The points of the work at which one rule applies: its moment, else the commands and paths it names. */
function findTriggers(rule: string, projectDir: string): Trigger[] {
  const moments = MOMENTS.filter((moment) => moment.wording.test(rule))
  if (moments.length > 0) return moments.map((moment) => commandTrigger(moment.command))
  return findNamedPlaces(rule, projectDir)
}

/** The commands and existing paths in backticks. */
function findNamedPlaces(rule: string, projectDir: string): Trigger[] {
  return [...rule.matchAll(/`([^`]+)`/g)].flatMap((match): Trigger[] => {
    const quoted = match[1]!.trim()
    const commands = quoted
      .split(/\s*(?:&&|\|\||[;|])\s*/)
      .map((part) => part.replace(PLACEHOLDER, ""))
      .filter((part) => EXECUTABLES.test(part))
    if (commands.length > 0) return commands.map(commandTrigger)
    const isPath = /^[\w@.-]+(?:\/[\w@.-]+)*\/?$/.test(quoted) && /[/.]/.test(quoted) && existsSync(join(projectDir, quoted))
    return isPath ? [{ key: quoted, on: "tool.after", when: { pathContains: [quoted] } }] : []
  })
}

function toSlug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
}

/** One proposal per command or path, with every rule that belongs there. */
export function proposeInstructions(
  projectId: string,
  projectDir: string,
  guides: readonly ContributionGuide[],
  procedures: ProjectProcedures,
  writeTools: readonly string[],
): ProposedInstruction[] {
  const rules = [
    ...guides.flatMap((guide) =>
      [...guide.bindingRules, ...guide.instructions]
        .filter((text) => !ONLY_NAMES_COMMAND.test(text))
        .map((text) => ({ text, source: guide.path, triggers: findTriggers(text, projectDir) })),
    ),
    ...procedures.releasePages.map((page) => ({
      text: ["Release steps:", ...page.steps.map((step, index) => `${index + 1}. ${step}`)].join("\n"),
      source: page.path,
      triggers: page.steps
        .flatMap((step) => findNamedPlaces(step, projectDir))
        .filter((trigger) => trigger.on === "tool.before" && RELEASE_COMMAND.test(trigger.key)),
    })),
  ]
  const byPlace = new Map<string, { trigger: Trigger; texts: Set<string>; sources: Set<string> }>()
  for (const rule of rules) {
    for (const trigger of rule.triggers) {
      const entry = byPlace.get(trigger.key) ?? { trigger, texts: new Set<string>(), sources: new Set<string>() }
      entry.texts.add(rule.text)
      entry.sources.add(rule.source)
      byPlace.set(trigger.key, entry)
    }
  }
  return [...byPlace.values()].map(({ trigger, texts, sources }) => {
    const isPath = trigger.on === "tool.after"
    return {
      sources: [...sources],
      instruction: {
        id: `${projectId}-at-${toSlug(trigger.key)}`,
        label: `Rules of ${projectId} at ${trigger.key}`,
        on: [trigger.on],
        priority: "normal",
        trigger: {
          when: isPath ? { tools: [...writeTools], ...trigger.when } : trigger.when,
          followUpAction: `Follow the rules of ${projectId} for \`${trigger.key}\`.`,
        },
        until: isPath ? "turn-end" : "step-end",
        forms: {
          full: [...texts].join("\n"),
          brief: [...texts].join(" "),
          nudge: `${projectId}: follow the project rules for \`${trigger.key}\`.`,
        },
      },
    }
  })
}

/** The proposals as Markdown; empty when no rule names a command, a path or a moment. */
export function listProposals(proposals: readonly ProposedInstruction[]): string[] {
  if (proposals.length === 0) return []
  return [
    "### Step 3d — Proposed conditional instructions (ask the developer first)",
    "Show the developer each proposal. Add only the approved ones to `conditionalInstructions` in the JSON of step 3c; leave out the ones that repeat what the command does by itself.",
    "",
    ...proposals.flatMap((proposal) => [
      `From ${proposal.sources.map((source) => `\`${source}\``).join(", ")}:`,
      "```json",
      JSON.stringify(proposal.instruction, null, 2),
      "```",
      "",
    ]),
  ]
}
