import { writeAbilityCatalog, type FocusProfiles } from "@cmoniq/cmoniq-ide-adapter"
import { rizzplayReminderIds, rizzplaySkillIds } from "../rizzplays/governed-prompts.js"
import type { TargetRegistry } from "../targets/types.js"
import { abilitiesOfRegistry } from "./focus.js"

/**
 * Filter registry focus profiles to those that are non-empty and reference only valid abilities.
 */
function validFocusProfiles(
  raw: TargetRegistry["focusProfiles"],
  validAbilities: ReadonlySet<string>,
): FocusProfiles | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined
  const profiles: Record<string, readonly string[]> = {}
  for (const [name, list] of Object.entries(raw)) {
    if (!Array.isArray(list) || list.length === 0) continue
    if (!list.every((ability) => typeof ability === "string" && validAbilities.has(ability))) continue
    profiles[name] = [...list]
  }
  return Object.keys(profiles).length > 0 ? profiles : undefined
}

/**
 * Publish the abilities and valid focus profiles that exist on this machine.
 *
 * The catalog is the list of the names a focus may carry: rizzstructions holds the registry of
 * the targets and the compiled rizzplays, so rizzstructions writes the list, and every host reads
 * it and refuses a name that is not in it.
 *
 * `undefined` when there is no registry: a machine without a registry has no abilities to name.
 */
export function publishAbilityCatalog(
  registry: TargetRegistry | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (!registry) return undefined
  const abilities = abilitiesOfRegistry(registry, rizzplaySkillIds(env), rizzplayReminderIds(env))
  const profiles = validFocusProfiles(registry.focusProfiles, new Set(abilities))
  return writeAbilityCatalog(abilities, env, profiles)
}
