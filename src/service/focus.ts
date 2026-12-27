import { readFocus } from "@cmoniq/cmoniq-ide-adapter"
import { FOCUS_STATE_NAMESPACE, type FocusState } from "../core/focus.js"
import type { RizzstructionsEngine } from "../core/engine.js"
import { hasProjectHandbook, hasUsageManual } from "../targets/registry.js"
import { MANUALS_STATE_NAMESPACE, manualsUnderFocus } from "../targets/session-scopes.js"
import type { TargetRegistry } from "../targets/types.js"

/**
 * The focus of the session, as the contract snapshot carries it.
 *
 * With rattorney the focus travels with the contract: the publisher of rattorney sends the
 * contract state on every change of it, and the state carries the focus. Without rattorney the
 * focus is in the store of the module, because rizzstructions serves the tool itself.
 */
export function focusOfContract(contract: unknown): FocusState | undefined {
  if (typeof contract !== "object" || contract === null) return undefined
  const focus = (contract as { focus?: { abilities?: unknown; unloaded?: unknown } }).focus
  if (!focus || typeof focus !== "object") return undefined
  if (focus.unloaded === true) return { abilities: [], unloaded: true }
  if (!Array.isArray(focus.abilities)) return undefined
  const abilities = focus.abilities.filter((ability): ability is string => typeof ability === "string")
  if (abilities.length === 0) return { abilities: [], unloaded: true }
  return { abilities }
}

/**
 * The focus of the session, as the store of the module holds it.
 *
 * The focus lives in the state directory and not in the memory of a process: the tool that sets
 * it and the service that delivers the instructions are short-lived processes of their own.
 */
export function focusOfSession(
  sessionId: string,
  env: NodeJS.ProcessEnv = process.env,
): FocusState | undefined {
  const focus = readFocus(sessionId, env)
  if (!focus) return undefined
  if (focus.abilities.length === 0) return { abilities: [], unloaded: true }
  return { abilities: focus.abilities }
}

/** The focus of the session: the contract carries it, and without rattorney the store of the module does. */
export function currentFocus(
  sessionId: string,
  contract?: unknown,
  env: NodeJS.ProcessEnv = process.env,
): FocusState | undefined {
  return focusOfContract(contract) ?? focusOfSession(sessionId, env)
}

/** The focus of the session, published in the state of the engine. */
export function publishFocus(
  engine: RizzstructionsEngine,
  key: string,
  sessionId: string,
  contract?: unknown,
  env: NodeJS.ProcessEnv = process.env,
): FocusState | undefined {
  const focus = currentFocus(sessionId, contract, env)
  engine.setState(key, FOCUS_STATE_NAMESPACE, focus)
  return focus
}

/**
 * The usage manuals of a session with a focus, published in the state of the engine.
 *
 * The prompts of the engine and the badge of the program read them there. A session without a
 * focus publishes none: the words of the work select its usage manuals.
 */
export function publishManuals(
  engine: RizzstructionsEngine,
  key: string,
  focus: FocusState | undefined,
  calledManuals: readonly string[],
): void {
  engine.setState(key, MANUALS_STATE_NAMESPACE, focus && manualsUnderFocus(focus, calledManuals))
}

/**
 * The abilities the registry holds: every scope and every rizz.
 *
 * The catalog is what the tool of the focus checks a name against: a name that is not in it is
 * a name the agent made up.
 */
export function abilitiesOfRegistry(
  registry: TargetRegistry | undefined,
  extraSkillIds: readonly string[] = [],
  extraReminderIds: readonly string[] = [],
): string[] {
  if (!registry) return []
  const abilities: string[] = []
  for (const id of Object.keys(registry.domains ?? {})) abilities.push(`domain:${id}`)
  for (const [id, spec] of Object.entries(registry.targets ?? {})) {
    if (hasProjectHandbook(spec)) abilities.push(`target:${id}`)
    if (hasUsageManual(spec)) abilities.push(`use:${id}`)
  }
  for (const reminder of registry.general?.reminders ?? []) {
    if (reminder.situation !== undefined) abilities.push(`reminder:${reminder.id}`)
  }
  for (const id of extraReminderIds) abilities.push(`reminder:${id}`)
  for (const id of registry.general?.alwaysSkills ?? []) abilities.push(`skill:${id}`)
  for (const id of registry.general?.skills ?? []) abilities.push(`skill:${id}`)
  for (const id of Object.keys(registry.skills ?? {})) abilities.push(`skill:${id}`)
  for (const domain of Object.values(registry.domains ?? {})) {
    for (const skill of domain.skills ?? []) abilities.push(`skill:${skill}`)
  }
  for (const id of extraSkillIds) {
    if (id.trim()) abilities.push(`skill:${id}`)
  }
  return [...new Set(abilities)]
}
