import type { PromptPriority } from "../core/prompt.js"
import type { ConditionalInstruction } from "../core/types.js"
import { conceptById, readOntology, type OntologyConcept } from "../requirements/ontology.js"

/**
 * The facts about the requirements of the workspace, published with the contract state.
 *
 * Structurally compatible with `request-contract-attorney`'s `ContractRequirementFacts`
 * (zero hard dependency between packages).
 */
export interface ContractRequirementFacts {
  /** The workspace registers its requirements in reqcoon. */
  readonly registered: boolean
  /** A requirement search ran in the turn that is open. */
  readonly searched: boolean
  /** The reqcoon projects of the workspace. */
  readonly projects: readonly string[]
  /** The claimed task of the session, with its project when known (SRQ-RIZ-075). */
  readonly claimedTask?: { readonly id: string; readonly project?: string }
  /** The requirement context of the claimed task of the session, with its freshness. */
  readonly context?: ContractRequirementContext
}

/**
 * The requirement context of the claimed task, as the service reads it (SRQ-RIZ-075).
 *
 * The context names the requirements that govern the task and the concepts of its ontology, and
 * the freshness says whether the wording of those requirements still is the wording the context
 * was taken from.
 */
export interface ContractRequirementContext {
  /** The ids of the requirements that govern the task, with the text hash each had. */
  readonly governing: readonly { readonly id: string; readonly textHash?: string }[]
  /** The ids of the ontology concepts of the context. */
  readonly concepts: readonly string[]
  /** Whether every governing requirement still carries the text hash of the context. */
  readonly fresh: boolean
  /** The ids of the requirements whose wording changed since the context was taken. */
  readonly changed: readonly string[]
  /** Where the context comes from. */
  readonly source: string
}

/** The part of the contract state this conditional instruction reads. */
export interface RequirementOpeningSnapshot {
  readonly phase: string
  readonly isChatOnly: boolean
  readonly requirements?: ContractRequirementFacts
}

export const REQUIREMENT_STATE_NAMESPACE = "contract"

/**
 * The instruction that makes the agent identify the requirements of the work.
 *
 * The point is not to make the agent paste the hits of a search: the instruction asks it to
 * look at the candidates and to name the ones that really govern the work. A search that
 * returns everything and a citation of everything are the same failure - the requirements
 * that do not apply are noise that hides the ones that do.
 *
 * A claimed task that holds a fresh requirement context makes the search needless: the context
 * names the requirements that govern the work, and the ontology of the workspace says what the
 * concepts of the context mean.
 */
export function renderRequirementIdentification(
  snapshot: RequirementOpeningSnapshot | undefined,
  concepts: readonly OntologyConcept[] = [],
): string | undefined {
  if (!snapshot) return undefined
  const facts = snapshot.requirements
  if (!facts || !facts.registered) return undefined
  // A chat message raises no task: there is no work whose requirements could be named.
  if (snapshot.isChatOnly) return undefined
  // The conditional instruction belongs to the phase in which the reading is written - afterwards the reading
  // is on record and the requirements are cited in it.
  if (snapshot.phase !== "reading") return undefined

  const context = facts.context
  // A fresh context answers the question the search would answer, so the search is left out.
  if (context?.fresh) return contextInstruction(context, concepts)
  // A stale context names the changed governing requirements to show again.
  if (context) return staleContextInstruction(facts, context)
  // Untasked sessions omit the requirement-search prompt; write-time gating handles tracked edits (SRQ-RIZ-075).
  if (!facts.claimedTask) return undefined
  return searchInstruction(facts)
}

/**
 * The instruction that asks the agent to search the requirements of the claimed task's project.
 */
function searchInstruction(facts: ContractRequirementFacts): string {
  const targetProject = facts.claimedTask?.project?.trim()
  const projectLine = targetProject
    ? `- Search the requirements of project \`${targetProject}\` with \`reqcoon search --project ${targetProject} [--path <file>] <query>\`.`
    : `- The requirements of this workspace live in reqcoon - the projects: ${facts.projects.length > 0 ? facts.projects.join(", ") : "(the projects of this workspace)"}.`
  const searched = facts.searched
    ? "A lookup already ran in this turn - name the requirements that govern the work, not every hit."
    : "The claimed task of this session has no requirement context yet."
  const lines = [
    `Requirement identification (before the reading is recorded):`,
    `- ${searched}`,
    projectLine,
    ...(targetProject
      ? []
      : ['- 1. Use `reqcoon search --project <id> [--path <file>] <query>` with short keywords or an exact concept or alias.']),
    '- Inspect candidates with `reqcoon show <ID> --chain --tests` for full wording and evidence.',
    '- Record the governing IDs in `requests[].requirements` as a flat array, for example ["SRQ-RAT-002"].',
    `- Cite only what governs the work - never every hit of the search. Leave the list empty only if no requirement applies.`,
  ]
  return lines.join("\n")
}

/**
 * The instruction for a claimed task whose requirement context is stale (SRQ-RIZ-075).
 */
function staleContextInstruction(
  facts: ContractRequirementFacts,
  context: ContractRequirementContext,
): string {
  const changed = context.changed
  const targetProject = facts.claimedTask?.project?.trim()
  const lines = [
    `Requirement identification (before the reading is recorded):`,
    ...(changed.length > 0
      ? [
          `- The requirement context of the claimed task of this session is not fresh - these requirements changed since the context was taken: ${changed.join(", ")}.`,
          `- Show each changed requirement again with \`reqcoon show <ID> --chain --tests\` before you cite it or edit tracked files.`,
        ]
      : [
          `- The requirement context of the claimed task of this session is not fresh.`,
          targetProject
            ? `- Re-check project \`${targetProject}\` with \`reqcoon search --project ${targetProject} <query>\`.`
            : '- Re-check governing requirements with `reqcoon search --project <id> <query>`.',
        ]),
    '- Record the governing IDs in `requests[].requirements` as a flat array.',
  ]
  return lines.join("\n")
}

/**
 * The instruction that names the requirements of a fresh requirement context.
 *
 * The context is the answer, so the search is left out: the agent cites the governing ids and
 * writes with the concepts of the context - each concept with its label, its definition and the
 * words it asks to avoid.
 */
function contextInstruction(
  context: ContractRequirementContext,
  concepts: readonly OntologyConcept[],
): string {
  const governing = context.governing.map((entry) => entry.id)
  const known = context.concepts
    .map((id) => conceptById(concepts, id))
    .filter((concept): concept is OntologyConcept => concept !== undefined)
  const lines = [
    `Requirement identification (before the reading is recorded):`,
    `- The claimed task of this session holds a fresh requirement context - the requirements that govern the work are known, and no search is needed.`,
    ...(governing.length > 0
      ? [`- The governing requirements: ${governing.join(", ")}.`]
      : [`- The requirement context names no requirement - no requirement governs the work.`]),
    ...(known.length > 0 ? [`- The ontology concepts of the context:`] : []),
    ...known.map((concept) => `  - ${concept.id} (${concept.label}): ${conceptLine(concept)}`),
    '- Record the governing IDs in `requests[].requirements` as a flat array - the context names them, and the search would only add noise.',
  ]
  return lines.join("\n")
}

/** What a concept of the ontology says: its definition and the words it asks to avoid. */
function conceptLine(concept: OntologyConcept): string {
  const definition = concept.definition ?? "the ontology holds no definition for this concept"
  const avoid = concept.avoid ?? []
  if (avoid.length === 0) return definition
  const words = avoid.map((word) => `"${word}"`).join(", ")
  return `${definition} Words to avoid: ${words}.`
}

/**
 * Create the conditional instruction that asks the agent to identify the requirements of the work.
 *
 * It speaks while the contract is in the reading phase and the workspace registers its
 * requirements — the window is the turn, so the instruction costs one block per turn and not one
 * block per model call.
 *
 * The ontology of the workspace is read when the instruction is rendered: the file is the only
 * source of what a concept of a requirement context means, and a concept that the file lost is
 * not named.
 */
export function createRequirementIdentificationInstruction(opts?: {
  owner?: string
  namespace?: string
  priority?: PromptPriority
  /** The root of the workspace whose ontology holds the concepts of a requirement context. */
  workspace?: string
}): ConditionalInstruction {
  const owner = opts?.owner ?? "request-contract"
  const namespace = opts?.namespace ?? REQUIREMENT_STATE_NAMESPACE

  return {
    id: "requirement-identification",
    owner,
    label: "requirement identification",
    purpose:
      "Makes the agent search the requirements of the workspace and name the ones that govern the work before the reading is recorded.",
    surface: "contract",
    on: "prompt",
    priority: opts?.priority ?? "critical",
    trigger: {
      when: {},
      followUpAction: "Search the requirements that govern the work and name them before you answer.",
    },
    until: "turn-end",
    when: (ctx) => Boolean(renderRequirementIdentification(ctx.state<RequirementOpeningSnapshot>(namespace))),
    render: (ctx) => {
      const snap = ctx.state<RequirementOpeningSnapshot>(namespace)
      const text = renderRequirementIdentification(snap, readOntology(opts?.workspace))
      if (!text) return undefined
      const target = snap?.requirements?.claimedTask?.project
      const projects = target ? [target] : (snap?.requirements?.projects ?? [])
      return {
        forms: {
          full: text,
          brief: `Identify governing requirements for ${projects.join(", ") || "active project(s)"} before recording the request reading.`,
          nudge: `Name governing requirements (${projects.join(", ") || "workspace"}) before proceeding.`,
        },
        detail: projects.join(", "),
        summary: `Requirement identification (projects: ${projects.join(", ") || "none"}).`,
      }
    },
  }
}
