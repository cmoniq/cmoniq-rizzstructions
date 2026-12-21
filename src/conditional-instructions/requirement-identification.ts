import type { PromptPriority } from "../core/prompt.js"
import type { ConditionalInstruction } from "../core/types.js"

/**
 * The facts about the requirements of the workspace, published with the contract state.
 *
 * Structurally compatible with `request-contract-attorney`'s `ContractRequirementFacts`
 * (zero hard dependency between packages).
 */
export interface ContractRequirementFacts {
  /** The workspace registers its requirements in Reqcoon. */
  readonly registered: boolean
  /** A requirement search ran in the turn that is open. */
  readonly searched: boolean
  /** The Reqcoon projects of the workspace. */
  readonly projects: readonly string[]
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
 */
export function renderRequirementIdentification(snapshot: RequirementOpeningSnapshot | undefined): string | undefined {
  if (!snapshot) return undefined
  const facts = snapshot.requirements
  if (!facts || !facts.registered) return undefined
  // A chat message raises no task: there is no work whose requirements could be named.
  if (snapshot.isChatOnly) return undefined
  // The conditional instruction belongs to the phase in which the reading is written - afterwards the reading
  // is on record and the requirements are cited in it.
  if (snapshot.phase !== "reading") return undefined

  const projects = facts.projects.length > 0 ? facts.projects.join(", ") : "(the projects of this workspace)"
  const searched = facts.searched
    ? "A search already ran in this turn - name the requirements that govern the work, not the hits of the search."
    : "No requirement search ran in this turn yet."

  return [
    `Requirement identification (before the reading is recorded):`,
    `- ${searched}`,
    `- The requirements of this workspace live in Reqcoon - the projects: ${projects}.`,
    '- 1. Use `reqcoon search --project <id> [--path <file>] <query>` with short keywords or an exact concept or alias.',
    '- 2. Inspect candidates with `reqcoon show <ID>`. Add `--chain --tests` for context and evidence.',
    '- 3. Record the governing IDs in `requests[].requirements` as a flat array, for example ["SRQ-RAT-002"].',
    `- Cite only what governs the work - never every hit of the search. Leave the list empty only if no requirement applies.`,
  ].join("\n")
}

/**
 * Create the conditional instruction that asks the agent to identify the requirements of the work.
 *
 * It speaks while the contract is in the reading phase and the workspace registers its
 * requirements — the window is the turn, so the instruction costs one block per turn and not one
 * block per model call.
 */
export function createRequirementIdentificationInstruction(opts?: {
  owner?: string
  namespace?: string
  priority?: PromptPriority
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
      const text = renderRequirementIdentification(snap)
      if (!text) return undefined
      const projects = snap?.requirements?.projects ?? []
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
