import type { AdherenceRizzSpec } from "../adherence/catalog.js"
import { createHostRoutedGuidanceInstruction } from "../conditional-instructions/host-routed-guidance.js"
import { isLegacyRuleSuperseded } from "../contributions/contribution-catalogue.js"
import type { ConditionalInstruction } from "../core/types.js"
import { readCmoniqToolEntry } from "../service/cmoniq-tools.js"
import type {
  CompanionCatalogueContribution,
  CompanionCatalogueInput,
  CompanionPolicy,
} from "./companion-boundary.js"

/**
 * Live-state companion policies registered at the companion boundary (`t-7d04da`).
 *
 * Quotapus, Rattorney, and Reqcoon live guidance now runs strictly through compiled owner
 * contributions (`POST /state` with `contribute`), leaving only the generic host-routed
 * guidance transport bridge for Wotter's per-IDE stale MCP warnings.
 */

const WOTTER_COMPANION_POLICY: CompanionPolicy = {
  name: "wotter",
  compileCatalogueEntries: ({ env }) => {
    if (readCmoniqToolEntry("wotter", env)?.enabled === false) return []
    return [
      {
        instruction: createHostRoutedGuidanceInstruction({
          id: "stale-mcp-server",
          owner: "wotter",
          label: "stale MCP server",
          namespace: "mcp-servers",
          priority: "high",
        }),
        lifetime: "while-eligible",
      },
    ]
  },
  adherenceSpecs: () => [{ id: "stale-mcp-server", source: "builtin", hasWorkUntil: false }],
}

/** Ordered live-state companion policies contributing to the runtime catalogue and adherence catalog. */
export const COMPANION_POLICIES: readonly CompanionPolicy[] = [WOTTER_COMPANION_POLICY]

function withLegacySupersessionGuard(instruction: ConditionalInstruction): ConditionalInstruction {
  const originalWhen = instruction.when
  return {
    ...instruction,
    when: (ctx) => {
      if (isLegacyRuleSuperseded(ctx, instruction.id)) return false
      return originalWhen ? originalWhen(ctx) : true
    },
  }
}

/** Compile all enabled live-state companion instructions in deterministic order. */
export function compileCompanionCatalogueEntries(
  input: CompanionCatalogueInput,
): CompanionCatalogueContribution[] {
  const entries: CompanionCatalogueContribution[] = []
  for (const policy of COMPANION_POLICIES) {
    if (!policy.compileCatalogueEntries) continue
    for (const item of policy.compileCatalogueEntries(input)) {
      entries.push({ ...item, instruction: withLegacySupersessionGuard(item.instruction) })
    }
  }
  return entries
}

/** Collect all adherence specs owned by live-state companions. */
export function companionAdherenceSpecs(): AdherenceRizzSpec[] {
  const specs: AdherenceRizzSpec[] = []
  for (const policy of COMPANION_POLICIES) {
    if (!policy.adherenceSpecs) continue
    specs.push(...policy.adherenceSpecs())
  }
  return specs
}
