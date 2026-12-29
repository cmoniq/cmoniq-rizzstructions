/** Finds the placeholders of the templates that are still in a project handbook (`SRQ-RIZ-096`). */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { readSkillBody } from "../skills/registry.js"
import { normalizeTargetScopes } from "../targets/registry.js"
import type { TargetRegistry } from "../targets/types.js"
import { PLACEHOLDERS } from "./build-templates.js"

/** A placeholder that is left, with every file that holds it and the parts of the file. */
export interface LeftPlaceholder {
  readonly placeholder: string
  readonly places: readonly string[]
}

/** The texts of one part of a handbook, and the file in which the author changes them. */
interface HandbookPart {
  readonly file: string
  /** What holds the texts in a file with many parts. */
  readonly name?: string
  readonly texts: readonly (string | undefined)[]
}

/** The rules, the skills and the conditional instructions of a handbook. */
function listParts(registry: TargetRegistry, configDir: string, id: string): HandbookPart[] {
  const playbook = join(configDir, "targets.json")
  const { rules, rulesBrief, rulesNudge, skills, conditionalInstructions } = normalizeTargetScopes(registry.targets![id]!).develop
  const rulesFile = rules ? join(configDir, rules) : undefined
  return [
    ...(rulesFile && existsSync(rulesFile) ? [{ file: rulesFile, texts: [readFileSync(rulesFile, "utf8")] }] : []),
    { file: playbook, name: `"rulesBrief" and "rulesNudge" of "${id}"`, texts: [rulesBrief, rulesNudge] },
    ...skills.flatMap((skillId) => {
      const entry = registry.skills?.[skillId]
      const body = readSkillBody(configDir, skillId, { kind: "target", owner: id }) ?? readSkillBody(configDir, skillId)
      return [
        { file: playbook, name: `the skill "${skillId}"`, texts: [entry?.situation, entry?.brief, entry?.nudge] },
        ...(body ? [{ file: body.path, texts: [body.content] }] : []),
      ]
    }),
    ...conditionalInstructions.map(({ id: instructionId, label, trigger, forms }) => ({
      file: playbook,
      name: `the conditional instruction "${instructionId}"`,
      texts: [label, trigger?.followUpAction, forms.full, forms.brief, forms.nudge],
    })),
  ]
}

/** A placeholder stays one when its line is wrapped or a sentence begins with it. */
const normalize = (text: string): string => text.replace(/\s+/g, " ").toLowerCase()

/** The placeholders that the project handbooks `ids` still hold, each with all of its places. */
export function findPlaceholders(registry: TargetRegistry, configDir: string, ids: readonly string[]): LeftPlaceholder[] {
  const parts = ids.flatMap((id) => listParts(registry, configDir, id))
  return Object.values(PLACEHOLDERS).flatMap((placeholder) => {
    const holding = parts.filter(({ texts }) => texts.some((text) => text && normalize(text).includes(normalize(placeholder))))
    const files = [...new Set(holding.map(({ file }) => file))]
    if (files.length === 0) return []
    const places = files.map((file) => {
      const names = holding.flatMap((part) => (part.file === file && part.name ? [part.name] : []))
      return names.length > 0 ? `${file} (${names.join(", ")})` : file
    })
    return [{ placeholder, places }]
  })
}
