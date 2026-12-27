/**
 * The `skill` command: the skills of the registry.
 *
 * A skill has two parts: the body file that the agent reads and the entry of the registry
 * that says how the skill is served. The command writes both, through the same helpers the
 * studio uses.
 */
import { rmSync } from "node:fs"
import { readFlag } from "../cli-levels.js"
import { defaultConfigDir } from "../config-dir.js"
import { CLI_REFUSED } from "../logging/events.js"
import { printResult, reportRefusal } from "../logging/output.js"
import type { SkillRegistryEntry } from "../skills/types.js"
import { registryWithoutSkill } from "../adopt/skill-scope.js"
import type { TargetRegistry } from "../targets/types.js"
import { allSkillFilePaths } from "../skills/registry.js"
import { listStudioSkills, writeStudioSkillFiles } from "../ui/skills.js"
import { refuseGovernedId } from "./governance.js"
import { checkRegistry, printJson, readDocument, readRegistryOf, refuseMissingId, saveRegistry } from "./manage-io.js"

/** The `skill` command: list, set, remove. */
export async function runSkillCommand(args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  const configDir = readFlag(args, "--config") ?? defaultConfigDir()
  switch (sub) {
    case "list":
      return listSkills(configDir, args.includes("--json"))
    case "set":
      return setSkill(configDir, rest[0], rest)
    case "remove":
      return removeSkill(configDir, rest[0], args.includes("--json"))
    default:
      reportRefusal(
        `REFUSED: the skill command "${sub ?? ""}" was not run: rizzstructions skill has no command by that name.\n` +
          `  The word was: ${sub ?? ""}\n` +
          "  commands of this level: list, set, remove\n" +
          "  The way out: rizzstructions skill <command>",
        CLI_REFUSED,
      )
      return 2
  }
}

/** The skills of the registry. */
function listSkills(configDir: string, asJson: boolean): number {
  const read = readRegistryOf(configDir)
  if (!read.ok) {
    reportRefusal(read.error, CLI_REFUSED)
    return 1
  }
  const skills = listStudioSkills(configDir, read.registry)
  if (asJson) {
    printJson({ command: "skill list", skills })
    return 0
  }
  if (skills.length === 0) {
    printResult("No skills in the registry.")
    return 0
  }
  for (const skill of skills) {
    printResult(`- ${skill.id} (${skill.scope.kind}): ${skill.description}`)
  }
  return 0
}

/** Write the body of a skill and the entry the registry holds about it. */
function setSkill(configDir: string, id: string | undefined, args: readonly string[]): number {
  if (!id) return refuseMissingId("rizzstructions skill set")
  const governed = refuseGovernedId(id, true)
  if (governed !== 0) return governed
  const document = readDocument(args, "rizzstructions skill set")
  if (!document.ok) {
    reportRefusal(document.error, CLI_REFUSED)
    return 2
  }
  const body = toSkillBody(id, document.document)
  if (!body.ok) {
    reportRefusal(body.error, CLI_REFUSED)
    return 2
  }
  const read = readRegistryOf(configDir)
  if (!read.ok) {
    reportRefusal(read.error, CLI_REFUSED)
    return 1
  }
  const registry = read.registry
  const next: TargetRegistry = { ...registry, skills: { ...registry.skills, [id]: body.entry } }
  if (!checkRegistry(next)) return 1
  const files = writeStudioSkillFiles(configDir, [
    { id, scope: { kind: "general" }, description: body.description, content: body.content },
  ])
  const saved = saveRegistry(configDir, next)
  if (!saved.ok) return 1
  printJson({ command: "skill set", id, skill: body.entry, files, path: saved.path })
  return 0
}

/**
 * Take a skill out of the registry and delete its body file.
 *
 * The body goes last: a registry that still needs the skill refuses the removal, and the skill
 * must not lose its body then.
 */
function removeSkill(configDir: string, id: string | undefined, asJson: boolean): number {
  if (!id) return refuseMissingId("rizzstructions skill remove")
  const governed = refuseGovernedId(id, asJson)
  if (governed !== 0) return governed
  const read = readRegistryOf(configDir)
  if (!read.ok) {
    reportRefusal(read.error, CLI_REFUSED)
    return 1
  }
  const registry = read.registry
  const skills = registry.skills ?? {}
  if (!skills[id]) {
    reportRefusal(
      `REFUSED: the skill "${id}" was not removed: it is not a skill of the registry.\n` +
        `  The id was: ${id}\n` +
        `  The skills of the registry: ${Object.keys(skills).join(", ")}\n` +
        "  The way out: rizzstructions skill remove <id>",
      CLI_REFUSED,
    )
    return 1
  }
  const saved = saveRegistry(configDir, registryWithoutSkill(registry, id))
  if (!saved.ok) return 1
  const removed: string[] = []
  for (const file of allSkillFilePaths(configDir, id)) {
    rmSync(file, { force: true })
    removed.push(file)
  }
  if (asJson) {
    printJson({ command: "skill remove", id, removed, path: saved.path })
    return 0
  }
  printResult(`Skill "${id}" is removed.`)
  return 0
}

/** The body and the entry of a skill, or the refusal that says why the document is not one. */
function toSkillBody(
  id: string,
  document: Record<string, unknown>,
): { ok: true; description: string; content: string; entry: SkillRegistryEntry } | { ok: false; error: string } {
  const description = document.description
  if (typeof description !== "string" || !description.trim()) {
    return {
      ok: false,
      error:
        `REFUSED: the skill was not written: it needs a description.\n` +
        `  The skill was: "${id}"\n` +
        `  The way out: rizzstructions skill set ${id} --json {"description": "..."}.`,
    }
  }
  const content = document.content
  if (typeof content !== "string" || !content.trim()) {
    return {
      ok: false,
      error:
        `REFUSED: the skill was not written: it needs its body.\n` +
        `  The skill was: "${id}"\n` +
        `  The way out: rizzstructions skill set ${id} --json {"content": "..."}.`,
    }
  }
  const brief = document.brief
  if (typeof brief !== "string" || !brief.trim()) {
    return {
      ok: false,
      error:
        `REFUSED: the skill was not written: it needs its brief.\n` +
        `  The skill was: "${id}"\n` +
        `  The way out: rizzstructions skill set ${id} --json {"brief": "..."}.`,
    }
  }
  const nudge = document.nudge
  if (typeof nudge !== "string" || !nudge.trim()) {
    return {
      ok: false,
      error:
        `REFUSED: the skill was not written: it needs its nudge.\n` +
        `  The skill was: "${id}"\n` +
        `  The way out: rizzstructions skill set ${id} --json {"nudge": "..."}.`,
    }
  }
  const priority = document.priority
  if (priority !== undefined && priority !== "critical" && priority !== "high" && priority !== "normal" && priority !== "low") {
    return {
      ok: false,
      error:
        `REFUSED: the skill was not written: its priority is not a priority of a skill.\n` +
        `  The skill was: "${id}"\n` +
        "  the priorities of a skill: critical, high, normal, low\n" +
        `  The way out: rizzstructions skill set ${id} --json {"priority": "..."}.`,
    }
  }
  const triggers = document.triggers
  if (triggers !== undefined && !Array.isArray(triggers)) {
    return {
      ok: false,
      error:
        `REFUSED: the skill was not written: its triggers are not an array.\n` +
        `  The skill was: "${id}"\n` +
        `  The way out: rizzstructions skill set ${id} --json {"triggers": [...]}.`,
    }
  }
  const entry: SkillRegistryEntry = {
    brief,
    nudge,
    ...(priority ? { priority } : {}),
    // The registry refuses a situation that is no text or that no trigger answers to.
    ...(document.situation !== undefined ? { situation: document.situation as string } : {}),
    ...(Array.isArray(triggers) ? { triggers: triggers as SkillRegistryEntry["triggers"] } : {}),
  }
  return { ok: true, description, content, entry }
}
