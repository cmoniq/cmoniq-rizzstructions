import type { ConditionalInstruction } from "./types.js"

/**
 * The focus of a session.
 *
 * The focus names the abilities the work of the session needs. A session without a focus is
 * delivered what it would get without one; a session with a focus is delivered only what the
 * focus names, and the rizzes it no longer names leave the session.
 */
export interface FocusState {
  /** The abilities the work of the session needs, as `<kind>:<id>`. */
  readonly abilities: readonly string[]
  /**
   * Whether the session's focus was explicitly unloaded (e.g. after concluding the final step,
   * closing a task, or releasing a task). Distinct from `undefined` (never focused): an
   * explicitly unloaded focus withdraws craft domains, reminders, and skills immediately instead
   * of delivering everything.
   */
  readonly unloaded?: boolean
}

/** The state namespace the focus of a session lives in. */
export const FOCUS_STATE_NAMESPACE = "focus"

/** The context of a prompt: the state of its session. */
export interface FocusContext {
  /** The state of the session under a namespace. */
  readonly state: <T>(namespace: string) => T | undefined
}

/**
 * The ability a prompt needs, or `undefined` when the focus does not govern it.
 *
 * A craft domain is an ability of its own: naming it brings all its rizzes. A reminder of the
 * general layer is an ability of its own. The rules of a project handbook and of a usage manual
 * are not governed by the focus - the changed paths and the tool calls of the session select
 * them - and neither are the rules a governed tool owns.
 */
export function abilityOfPrompt(instruction: ConditionalInstruction): string | undefined {
  const scope = instruction.scope ?? "general"
  if (scope.startsWith("domain:")) return scope
  if (scope.startsWith("target:")) return undefined
  if (instruction.id.startsWith("reminder:")) return instruction.id
  return undefined
}

/**
 * Whether the focus allows the scope of a prompt.
 *
 * A session without a focus is delivered everything; a session with a focus is delivered only
 * the scopes it names.
 */
export function focusAllowsScope(ctx: FocusContext, ability: string): boolean {
  const focus = ctx.state<FocusState>(FOCUS_STATE_NAMESPACE)
  if (!focus) return true
  if (focus.unloaded) return false
  return focus.abilities.includes(ability)
}

/**
 * Whether the focus allows the prompt to be delivered.
 *
 * A session without a focus is delivered everything; a session with a focus is delivered only
 * the prompts whose ability it names.
 */
export function focusAllowsPrompt(
  instruction: ConditionalInstruction,
  focus: FocusState | undefined,
): boolean {
  if (!focus) return true
  const ability = abilityOfPrompt(instruction)
  if (!ability) return true
  if (focus.unloaded) return false
  return focus.abilities.includes(ability)
}

/**
 * The skills a focus allows.
 *
 * A skill is allowed when the focus names the skill itself or names the craft domain that
 * holds it - a domain is a craft with all its rizzes.
 */
export function skillsOfFocus(
  focus: FocusState | undefined,
  skillsOfDomain: (domainId: string) => readonly string[],
): Set<string> | undefined {
  if (!focus) return undefined
  if (focus.unloaded) return new Set<string>()
  const allowed = new Set<string>()
  for (const ability of focus.abilities) {
    if (ability.startsWith("skill:")) {
      allowed.add(ability.slice("skill:".length))
      continue
    }
    if (ability.startsWith("domain:")) {
      for (const skill of skillsOfDomain(ability.slice("domain:".length))) allowed.add(skill)
    }
  }
  return allowed
}
