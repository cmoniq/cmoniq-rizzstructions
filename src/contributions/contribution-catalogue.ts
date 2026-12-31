/**
 * Generic runtime catalogue adapter compiling rizzplay `contributions[]` into standard engine
 * `ConditionalInstruction` entries (`SRQ-RIZ-109`, `SRQ-RIZ-110`, `SRQ-RIZ-111`).
 *
 * Isolates broken/corrupt rizzplays per owner so one failing contribution never affects other
 * owners, built-in rules, or playbook instructions.
 */
import type { RizzplayContribution } from "@cmoniq/cmoniq-rizzler"
import { extractStepFacts } from "../core/lifecycle-policy.js"
import type { ConditionalInstruction, InstructionContext } from "../core/types.js"
import { filesOfTool, pickSurface, readStoredRizzplay, toolNames } from "../rizzplays/store.js"
import { sessionSurface } from "../rizzplays/surface.js"
import { readCmoniqToolEntry, readCmoniqToolsRegistry } from "../service/cmoniq-tools.js"
import { matchesContributionSession, renderContributionForms } from "./contribution-matcher.js"
import { isContributionOwnerDisabled, type ContributionStore } from "./contribution-store.js"
import {
  CONTRIBUTION_EFFECT_KIND,
  CONTRIBUTION_SESSION_STATE_NAMESPACE,
  type ContributionSessionSnapshot,
} from "./contribution-types.js"

/** One compiled contribution paired with the rizzplay file path and surface it came from. */
export interface LoadedCompiledContribution {
  readonly compiled: RizzplayContribution
  readonly source: string
  readonly surface: string
}

/**
 * Load all compiled rizzplay `contributions[]` from the rizzplay store for `program`.
 *
 * Respects `cmoniq-tools.json` (`enabled: false` and `governedBy: "self"` skip that tool) while
 * allowing standalone/fixture rizzplays present in the store when not registered as disabled.
 * Corrupt files are isolated per tool so healthy neighbours continue uninterrupted.
 */
export function loadCompiledContributions(
  env: NodeJS.ProcessEnv,
  program: string,
): Map<string, LoadedCompiledContribution> {
  const result = new Map<string, LoadedCompiledContribution>()
  const registry = readCmoniqToolsRegistry(env)
  if (registry.enabled === false) return result

  for (const tool of toolNames(env)) {
    try {
      const entry = readCmoniqToolEntry(tool, env)
      if (entry?.enabled === false) continue
      if (entry?.governedBy !== undefined && entry.governedBy !== "rizzstructions") continue
      const surface = sessionSurface(program, tool, env)
      const files = filesOfTool(env, tool)
      const file = pickSurface(files, surface) ?? files[0]
      if (!file) continue
      const stored = readStoredRizzplay(file)
      if (!stored?.rizzplay?.contributions?.length) continue
      for (const compiled of stored.rizzplay.contributions) {
        if (!compiled || typeof compiled.ref !== "string" || typeof compiled.digest !== "string") continue
        if (compiled.owner !== tool || compiled.ref !== `${tool}/${compiled.id}`) continue
        result.set(compiled.ref, { compiled, source: file, surface })
      }
    } catch {
      // Fault isolation: one broken or corrupt rizzplay never blocks other owners.
    }
  }
  return result
}

/** Map `RizzplayContribution.on` canonical events to `RizzstructionsEngine` event names. */
function engineEventsOf(compiled: RizzplayContribution): readonly string[] {
  const mapped = new Set<string>()
  for (const ev of compiled.on) {
    if (ev === "compaction.after") mapped.add("compaction")
    else mapped.add(ev)
  }
  return [...mapped]
}

/** Whether a legacy built-in rule is currently superseded by an active generic contribution. */
export function isLegacyRuleSuperseded(ctx: InstructionContext, ruleId: string): boolean {
  const snapshot = ctx.state<ContributionSessionSnapshot>(CONTRIBUTION_SESSION_STATE_NAMESPACE)
  return snapshot?.supersededLegacyRuleIds.has(ruleId) === true
}

/**
 * Combine a migrating generic contribution with the legacy built-in rule that shares its stable
 * historical `wireId`, ensuring active contributions take precedence with zero double emission
 * while withdrawal or absence cleanly falls back to the legacy built-in rule.
 */
export function mergeContributionWithLegacyRule(
  contribution: ConditionalInstruction,
  legacy: ConditionalInstruction,
): ConditionalInstruction {
  const on = [...new Set([
    ...(Array.isArray(contribution.on) ? contribution.on : [contribution.on]),
    ...(Array.isArray(legacy.on) ? legacy.on : [legacy.on]),
  ])]
  return {
    ...legacy,
    ...contribution,
    on,
    when: async (ctx) => {
      if (isLegacyRuleSuperseded(ctx, legacy.id)) {
        return contribution.when ? Boolean(await contribution.when(ctx)) : true
      }
      return legacy.when ? Boolean(await legacy.when(ctx)) : true
    },
    render: async (ctx) => {
      if (isLegacyRuleSuperseded(ctx, legacy.id)) {
        return contribution.render ? await contribution.render(ctx) : undefined
      }
      return legacy.render ? await legacy.render(ctx) : undefined
    },
  }
}

/**
 * Compile one `RizzplayContribution` into a generic `ConditionalInstruction` backed by
 * `ContributionStore`.
 *
 * - `when(ctx)` returns `false` only when absent, explicitly withdrawn, or owner-disabled so
 *   explicit withdrawals trigger standard `placedWithdrawals` notices when context held the text.
 * - `render(ctx)` is pure (zero mutation), enforces matching, expiry, settlement, and pacing
 *   allowances, and attaches an immutable `ContributionDeliveryEffect` committed only on
 *   confirmed host handoff.
 */
export function createContributionInstruction(
  loaded: LoadedCompiledContribution,
  store: ContributionStore,
  machineEnv: readonly string[],
  env: NodeJS.ProcessEnv,
): ConditionalInstruction {
  const { compiled, source } = loaded
  const deliveryId = compiled.wireId ?? compiled.ref

  return {
    id: deliveryId,
    owner: compiled.owner,
    label: compiled.label,
    ...(compiled.purpose ? { purpose: compiled.purpose } : {}),
    ...(compiled.cadence === "per-turn" || compiled.cadence === "step"
      ? {
          surface: "contract" as const,
          trigger: {
            when: {},
            followUpAction: compiled.purpose ?? `Follow ${compiled.label}.`,
          },
          until: compiled.cadence === "step" ? ("step-end" as const) : ("turn-end" as const),
        }
      : {}),
    priority: compiled.priority,
    on: engineEventsOf(compiled),
    source,
    governedBy: compiled.owner,
    when: (ctx) => {
      try {
        if (isContributionOwnerDisabled(compiled.owner, env)) return false
        const snapshot = ctx.state<ContributionSessionSnapshot>(CONTRIBUTION_SESSION_STATE_NAMESPACE)
        if (!snapshot) return false
        const stored = store.storedForSession(snapshot.sessionKey, compiled.ref)
        if (!stored || stored.withdrawn) return false
        return stored.content?.digest === compiled.digest
      } catch {
        return false
      }
    },
    render: (ctx) => {
      try {
        const snapshot = ctx.state<ContributionSessionSnapshot>(CONTRIBUTION_SESSION_STATE_NAMESPACE)
        if (!snapshot) return null
        const stored = store.storedForSession(snapshot.sessionKey, compiled.ref)
        if (!stored || stored.withdrawn) return null
        const { sessionFacts } = snapshot
        if (!store.canDeliver(snapshot.sessionKey, compiled, stored, sessionFacts.turn, sessionFacts.nowMs, env)) {
          return null
        }
        const canonicalEvent = ctx.event === "compaction" ? "compaction.after" : ctx.event
        const stepFacts = extractStepFacts(ctx, machineEnv)
        if (!matchesContributionSession(compiled, stored, sessionFacts, canonicalEvent, stepFacts)) {
          return null
        }
        const forms = renderContributionForms(compiled, stored.facts)
        return {
          forms,
          deliveryEffect: {
            kind: CONTRIBUTION_EFFECT_KIND,
            canonicalId: compiled.ref,
            owner: compiled.owner,
            id: compiled.id,
            revision: stored.revision,
            contentDigest: compiled.digest,
            wireId: deliveryId,
            turn: sessionFacts.turn,
          },
        }
      } catch {
        return null
      }
    },
  }
}
