import { refusalOfWindow } from "../core/prompt-conditions.js"
import {
  formsOrRefusal,
  matchesEnvFilter,
  resolvePromptForms,
  selectPromptForm,
  type PromptFormKind,
  type PromptPriority,
} from "../core/prompt.js"
import type { ConditionalInstruction } from "../core/types.js"
import { normalizeDomain, normalizeTargetScopes } from "./registry.js"
import type { TargetInstructionSpec, TargetRegistry, TargetSessionSnapshot } from "./types.js"
import { scopesOfSession } from "./session-scopes.js"

/** The priority a conditional instruction has when the registry does not name one. */
export const DEFAULT_INSTRUCTION_PRIORITY: PromptPriority = "normal"

/**
 * The text of a conditional instruction of the registry, in one of its forms.
 *
 * Validates that all three forms exist and that the requested form is known, then appends
 * the trigger's follow-up action when present.
 */
export function promptText(spec: TargetInstructionSpec, form: PromptFormKind): string {
  const text = selectPromptForm(resolvePromptForms(spec.forms, spec.id), form, spec.id)
  const action = spec.trigger?.followUpAction
  if (!action) return text
  return `${text}\n\n**Follow-up action:** ${action}`
}

/**
 * The text of a conditional instruction of the registry: its three forms, or the refusal of one that
 * lacks a form or that names an unknown condition.
 */
function textOf(spec: TargetInstructionSpec) {
  return formsOrRefusal(() => {
    const refusal = refusalOfWindow(spec, `the conditional instruction "${spec.id}"`)
    if (refusal) throw new Error(refusal)
    return {
      full: promptText(spec, "full"),
      brief: promptText(spec, "brief"),
      nudge: promptText(spec, "nudge"),
    }
  })
}

/** The snapshot a general conditional instruction is matched against when no project handbook is worked on. */
function generalSnapshot(): TargetSessionSnapshot {
  return {
    handbooks: [],
    derived: false,
    unmatched: false,
    skills: [],
    lastPrompt: "",
  }
}

/**
 * Compile the conditional instructions of the registry into prompts.
 *
 * Every conditional instruction is scoped to the layer it belongs to: the general layer holds in
 * every session, the conditional instruction of a project handbook speaks while that project
 * handbook is worked on, the one of a usage manual while that manual is one of the overlays of the
 * session, and the one of a craft domain while that domain is.
 *
 * A prompt that stops belonging leaves the session with a withdrawal notice: the engine takes care
 * of it, because the scope predicate is the same for every program.
 */
export function compileTargetInstructions(
  registry: TargetRegistry,
  owner = "project-handbooks",
  machineEnv: readonly string[] = [],
): ConditionalInstruction[] {
  const compiled: ConditionalInstruction[] = []

  for (const instructionSpec of registry.general?.conditionalInstructions ?? []) {
    if (instructionSpec.enabled === false) continue
    compiled.push({
      id: `general:${instructionSpec.id}`,
      owner,
      scope: "general",
      label: instructionSpec.label,
      purpose: instructionSpec.purpose ?? "General conditional instruction.",
      surface: instructionSpec.surface ?? "sidebar",
      on: instructionSpec.on,
      ...textOf(instructionSpec),
      priority: instructionSpec.priority ?? DEFAULT_INSTRUCTION_PRIORITY,
      cadence: instructionSpec.cadence ?? { kind: "budgeted" },
      trigger: instructionSpec.trigger,
      until: instructionSpec.until,
      env: instructionSpec.env,
      when: (ctx) => {
        const target = ctx.state<TargetSessionSnapshot>("target")
        return Boolean(target ?? generalSnapshot())
      },
    })
  }

  for (const [targetId, spec] of Object.entries(registry.targets ?? {})) {
    const scopes = normalizeTargetScopes(spec)
    // A scope that does not belong to this machine carries no prompt of its own.
    const developBelongs = matchesEnvFilter(scopes.develop.env ?? spec.env, machineEnv)
    const useBelongs = matchesEnvFilter(scopes.use?.env ?? spec.env, machineEnv)

    for (const instructionSpec of scopes.develop.conditionalInstructions) {
      if (instructionSpec.enabled === false) continue
      if (!developBelongs) continue
      compiled.push({
        id: `${targetId}:${instructionSpec.id}`,
        owner,
        scope: `target:${targetId}`,
        label: instructionSpec.label,
        purpose: instructionSpec.purpose ?? `Conditional instruction of the project handbook ${targetId}.`,
        surface: instructionSpec.surface ?? "sidebar",
        on: instructionSpec.on,
        ...textOf(instructionSpec),
        priority: instructionSpec.priority ?? DEFAULT_INSTRUCTION_PRIORITY,
        cadence: instructionSpec.cadence ?? { kind: "budgeted" },
        trigger: instructionSpec.trigger,
        until: instructionSpec.until,
        env: instructionSpec.env,
        when: (ctx) => scopesOfSession(ctx).handbooks.includes(targetId),
      })
    }

    for (const instructionSpec of scopes.use?.conditionalInstructions ?? []) {
      if (instructionSpec.enabled === false) continue
      if (!useBelongs) continue
      compiled.push({
        id: `${targetId}:use:${instructionSpec.id}`,
        owner,
        scope: `target:${targetId}:use`,
        label: instructionSpec.label,
        purpose: instructionSpec.purpose ?? `Conditional instruction of the usage manual of ${targetId}.`,
        surface: instructionSpec.surface ?? "sidebar",
        on: instructionSpec.on,
        ...textOf(instructionSpec),
        priority: instructionSpec.priority ?? DEFAULT_INSTRUCTION_PRIORITY,
        cadence: instructionSpec.cadence ?? { kind: "budgeted" },
        trigger: instructionSpec.trigger,
        until: instructionSpec.until,
        env: instructionSpec.env,
        when: (ctx) => scopesOfSession(ctx).useTargets.includes(targetId),
      })
    }
  }

  for (const [domainId, spec] of Object.entries(registry.domains ?? {})) {
    if (!matchesEnvFilter(spec.env, machineEnv)) continue
    for (const instructionSpec of normalizeDomain(spec).conditionalInstructions) {
      if (instructionSpec.enabled === false) continue
      compiled.push({
        id: `domain:${domainId}:${instructionSpec.id}`,
        owner,
        scope: `domain:${domainId}`,
        label: instructionSpec.label,
        purpose: instructionSpec.purpose ?? `Conditional instruction of the craft domain ${domainId}.`,
        surface: instructionSpec.surface ?? "sidebar",
        on: instructionSpec.on,
        ...textOf(instructionSpec),
        priority: instructionSpec.priority ?? DEFAULT_INSTRUCTION_PRIORITY,
        cadence: instructionSpec.cadence ?? { kind: "budgeted" },
        trigger: instructionSpec.trigger,
        until: instructionSpec.until,
        env: instructionSpec.env,
        when: (ctx) => scopesOfSession(ctx).domains.includes(domainId),
      })
    }
  }

  return compiled
}
