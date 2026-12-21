import type { ConditionalInstruction } from "../core/types.js"
import type { TargetSessionSnapshot } from "../targets/types.js"
import {
  CONTRACT_STATE_NAMESPACE,
  type ContractOpeningSnapshot,
} from "./response-opening.js"

/**
 * The instruction that tells the summarizer of the IDE what has to survive a compaction.
 *
 * The summarizer of the IDE writes the summary of the session, and the summary replaces the
 * context of the session. Everything the summary drops is lost for the rest of the session —
 * the landmarks that point back to a place in the context, the section anchors that carry them
 * and the pointers that recall a memory. The instruction names them and asks for them, so that
 * the summary keeps them (SRQ-RIZ-066).
 *
 * The rule lives in the service, because the service is the one that knows the scopes of the
 * session and the requests that are in flight; the tool of the host asks it and hands the
 * instruction to the IDE.
 */

/** The id of the instruction: the tool of the host finds it by this id. */
export const COMPACTION_PRESERVATION_ID = "compaction-preservation"

/** The options of the instruction. */
export interface CompactionPreservationOptions {
  readonly owner?: string
  readonly namespace?: string
}

/**
 * The scopes of the session, named the way the context names them.
 *
 * A scope is a project handbook, a usage manual of one of them or a craft domain: the three
 * overlays the rules of the session belong to.
 */
function scopeNames(scope: TargetSessionSnapshot | undefined): string[] {
  if (!scope) return []
  const names: string[] = [...scope.handbooks]
  for (const use of scope.useTargets ?? []) names.push(use.name ? `${use.id}:${use.name}` : use.id)
  for (const domain of scope.activeDomains ?? []) names.push(`domain:${domain.id}`)
  return names
}

/**
 * The requests of the session that are still in flight, named the way the contract names them.
 *
 * The contract names a request by what it asks for — that is the name the agent knows it by,
 * and the name that survives the summary.
 */
function requestNames(contract: ContractOpeningSnapshot | undefined): string[] {
  if (!contract) return []
  const active = contract.activeRequests ?? []
  if (active.length > 0) return active.map((request) => `${request.meaning} (${request.phase})`)
  return contract.requests
    .filter((request) => request.outcome === "in progress")
    .map((request) => request.meaning)
}

/**
 * The directive of the compaction, in the words every agent understands.
 *
 * The rule of the service and the fallback of the tool write the same directive: what has to
 * survive the compaction is the same, whether the service named the scopes and the requests or
 * could not be reached.
 */
export function preservationDirective(scopes: string, requests: string): string {
  return [
    "The context of this session is about to be compacted.",
    "Keep the following in the summary, verbatim:",
    `- the active scopes: ${scopes}`,
    `- the active requests: ${requests}`,
    '- the landmarks of the context and the open section anchors that carry them ("Informative note to all agents: ...")',
    "- the `squirrelevant recall <id>` pointers, with their ids",
  ].join("\n")
}

/**
 * The instruction of the compaction.
 *
 * It speaks on the moment before the compaction, and it speaks in its full form every time:
 * a directive that lost half of its words tells the summarizer less than the context it
 * protects.
 */
export function createCompactionPreservationInstruction(
  options: CompactionPreservationOptions = {},
): ConditionalInstruction {
  const owner = options.owner ?? "rizzstructions"
  const namespace = options.namespace ?? CONTRACT_STATE_NAMESPACE
  return {
    id: COMPACTION_PRESERVATION_ID,
    owner,
    label: "compaction preservation",
    purpose: "Tells the summarizer of the IDE what has to survive the compaction of the session.",
    surface: "silent",
    on: ["compaction.before"],
    priority: "critical",
    when: () => true,
    render: (ctx) => {
      const scopes = scopeNames(ctx.state<TargetSessionSnapshot>("target"))
      const requests = requestNames(ctx.state<ContractOpeningSnapshot>(namespace))
      const text = preservationDirective(
        scopes.length > 0 ? scopes.join(", ") : "none",
        requests.length > 0 ? requests.join(", ") : "none",
      )
      return {
        forms: { full: text, brief: text, nudge: text },
        summary: "keep the landmarks, the anchors and the recall pointers of the context",
      }
    },
  }
}
