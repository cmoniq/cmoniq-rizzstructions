/**
 * The skills of the registry, as the studio sees them, and the files they live in.
 *
 * The studio is the place where a skill is managed: its three forms, its priority, the
 * conditions under which it is needed and the place it belongs to. This module holds the
 * model of that work - what the studio lists, what it writes and where - apart from the
 * traffic of the server and the page, so that the same rules hold whether the studio
 * writes the files or only shows them.
 */
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { normalizeDomain, normalizeTargetScopes } from "../targets/registry.js"
import type { TargetRegistry } from "../targets/types.js"
import {
  SKILL_STORE_DIR,
  allSkillFilePaths,
  estimateTokens,
  subdirectoryNames,
  type SkillBody,
} from "../skills/registry.js"
import { readSkill } from "../targets/helpers.js"
import {
  DEFAULT_SKILL_PRIORITY,
  type SkillFormKind,
  type SkillPriority,
  type SkillScope,
  type SkillTrigger,
} from "../skills/types.js"

/** Where the text of a form comes from — no silent fallbacks. */
export type StudioFormSource = "registry" | "body" | "none"

/** One form of a skill, with the place its text comes from. */
export interface StudioForm {
  readonly text: string
  /**
   * The source of the text.
   *
   * `body` is the full skill file on disk, `registry` is an explicit form in targets.json,
   * and `none` marks a required form that is missing.
   */
  readonly source: StudioFormSource
  readonly tokens: number
}

/** One skill of the registry, with everything the studio shows about it. */
export interface StudioSkill {
  readonly id: string
  /** The place the skill belongs to. */
  readonly scope: SkillScope
  /** The other places the registry names the skill. */
  readonly alsoIn: readonly SkillScope[]
  /** The path of the body file, relative to the config dir (empty when there is none). */
  readonly path: string
  readonly description: string
  readonly priority: SkillPriority
  readonly triggers: readonly SkillTrigger[]
  readonly forms: Readonly<Record<SkillFormKind, StudioForm>>
  /** Required forms that are currently missing (empty when valid). */
  readonly missingForms: readonly SkillFormKind[]
  /** True when the registry names the skill nowhere: the file exists, the rule does not. */
  readonly orphan: boolean
}

/** The file the studio writes for a skill. */
export interface StudioSkillFile {
  readonly id: string
  readonly scope: SkillScope
  readonly description: string
  readonly content: string
}

/**
 * Two places are the same when they name the same owner and the same role.
 *
 * The general layer has no owner and no role: two scopes of it are the same place.
 */
function sameScope(a: SkillScope, b: SkillScope): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === "general" && b.kind === "general") return true
  if (a.kind === "domain" && b.kind === "domain") return a.owner === b.owner
  if (a.kind === "target" && b.kind === "target") {
    return a.owner === b.owner && (a.role ?? "") === (b.role ?? "")
  }
  return false
}

/**
 * Every place the registry names the skills.
 *
 * The order of the places is the order of the layers: the general layer first, then the
 * project handbook that is worked on, then the usage manuals, then the domains. The first
 * place of a skill is the place it is edited in; the others are shown as well, because a
 * skill that several scopes carry is carried by all of them.
 */
function declaredScopes(registry: TargetRegistry): Map<string, SkillScope[]> {
  const out = new Map<string, SkillScope[]>()
  const add = (id: string, scope: SkillScope): void => {
    const list = out.get(id) ?? []
    if (!list.some((known) => sameScope(known, scope))) list.push(scope)
    out.set(id, list)
  }

  for (const id of registry.general?.alwaysSkills ?? []) add(id, { kind: "general" })
  // The skills of the general layer that a trigger brings into a session: the registry names
  // them, so they are not orphans.
  for (const id of registry.general?.skills ?? []) add(id, { kind: "general" })
  for (const [targetId, spec] of Object.entries(registry.targets ?? {})) {
    const scopes = normalizeTargetScopes(spec)
    for (const id of scopes.develop.skills) add(id, { kind: "target", owner: targetId, role: "develop" })
    for (const id of scopes.use?.skills ?? []) add(id, { kind: "target", owner: targetId, role: "use" })
  }
  for (const [domainId, spec] of Object.entries(registry.domains ?? {})) {
    for (const id of normalizeDomain(spec).skills) add(id, { kind: "domain", owner: domainId })
  }
  return out
}

/**
 * The skills that exist as a file, whether the registry names them or not.
 *
 * A file that no scope carries is a skill nobody gets: the studio shows it, so that the
 * developer sees the skill that is written but not used.
 */
function discoverScopes(configDir: string): Map<string, SkillScope[]> {
  const out = new Map<string, SkillScope[]>()
  const add = (id: string, scope: SkillScope): void => {
    const list = out.get(id) ?? []
    if (!list.some((known) => sameScope(known, scope))) list.push(scope)
    out.set(id, list)
  }

  for (const id of subdirectoryNames(join(configDir, SKILL_STORE_DIR))) add(id, { kind: "general" })
  for (const owner of subdirectoryNames(join(configDir, "targets"))) {
    for (const id of subdirectoryNames(join(configDir, "targets", owner, "skills"))) {
      add(id, { kind: "target", owner, role: "develop" })
    }
  }
  for (const owner of subdirectoryNames(join(configDir, "domains"))) {
    for (const id of subdirectoryNames(join(configDir, "domains", owner, "skills"))) {
      add(id, { kind: "domain", owner })
    }
  }
  return out
}

/** Every place the body of a skill may live, the first one that exists wins. */
function bodyCandidates(configDir: string, id: string, scopes: readonly SkillScope[]): string[] {
  const out: string[] = []
  const push = (path: string): void => {
    if (!out.includes(path)) out.push(path)
  }
  for (const scope of scopes) {
    if (scope.kind === "target") push(join(configDir, "targets", scope.owner, "skills", id, "SKILL.md"))
    else if (scope.kind === "domain") push(join(configDir, "domains", scope.owner, "skills", id, "SKILL.md"))
    else push(join(configDir, SKILL_STORE_DIR, id, "SKILL.md"))
  }
  // The store is the last resort: a skill that a target carries may still live in the store.
  push(join(configDir, SKILL_STORE_DIR, id, "SKILL.md"))
  return out
}

/** The body of a skill, read from the first place that holds it. */
function findBody(configDir: string, id: string, scopes: readonly SkillScope[]): SkillBody | undefined {
  for (const path of bodyCandidates(configDir, id, scopes)) {
    if (!existsSync(path)) continue
    const skill = readSkill(path)
    if (!skill) continue
    return { path, name: skill.name, description: skill.description, content: skill.content }
  }
  return undefined
}

/** The three forms of a skill as explicitly written, reporting missing forms without fallbacks. */
function resolveStudioForms(
  entry: { readonly brief?: string; readonly nudge?: string } | undefined,
  body: SkillBody | undefined,
): { forms: Record<SkillFormKind, StudioForm>; missingForms: SkillFormKind[] } {
  const full = body?.content?.trim() ? body.content : ""
  const brief = entry?.brief?.trim() ? entry.brief : ""
  const nudge = entry?.nudge?.trim() ? entry.nudge : ""
  const missingForms: SkillFormKind[] = []
  if (!full) missingForms.push("full")
  if (!brief) missingForms.push("brief")
  if (!nudge) missingForms.push("nudge")
  return {
    forms: {
      full: { text: full, source: full ? "body" : "none", tokens: estimateTokens(full) },
      brief: { text: brief, source: brief ? "registry" : "none", tokens: estimateTokens(brief) },
      nudge: { text: nudge, source: nudge ? "registry" : "none", tokens: estimateTokens(nudge) },
    },
    missingForms,
  }
}

/**
 * Every skill the studio shows.
 *
 * The registry says which skills belong where; the files say what they contain. Both are
 * read, so that the studio shows the skill that is used but has no file, and the skill
 * that has a file but is used by nobody.
 */
export function listStudioSkills(configDir: string, registry: TargetRegistry): StudioSkill[] {
  const declared = declaredScopes(registry)
  const discovered = discoverScopes(configDir)
  const ids = [...new Set([...declared.keys(), ...discovered.keys()])].sort()

  return ids.map((id) => {
    const scopes = declared.get(id) ?? discovered.get(id) ?? [{ kind: "general" as const }]
    const scope = scopes[0]
    const alsoIn = scopes.slice(1)
    const entry = registry.skills?.[id]
    const body = findBody(configDir, id, scopes)
    const resolved = resolveStudioForms(entry, body)
    return {
      id,
      scope,
      alsoIn,
      path: body ? relative(configDir, body.path) : "",
      description: body?.description ?? "",
      priority: entry?.priority ?? DEFAULT_SKILL_PRIORITY,
      triggers: entry?.triggers ?? [],
      forms: resolved.forms,
      missingForms: resolved.missingForms,
      orphan: !declared.has(id),
    }
  })
}

/** The path of the body file of a skill, relative to the config dir. */
export function skillFilePath(scope: SkillScope, id: string): string {
  if (scope.kind === "target") return join("targets", scope.owner, "skills", id, "SKILL.md")
  if (scope.kind === "domain") return join("domains", scope.owner, "skills", id, "SKILL.md")
  return join(SKILL_STORE_DIR, id, "SKILL.md")
}

/** The whole file of a skill: the front matter and the body. */
export function renderSkillFile(file: StudioSkillFile): string {
  const description = file.description.replace(/\r?\n/g, " ").trim()
  const content = file.content.startsWith("\n") ? file.content.slice(1) : file.content
  return `---\nname: ${file.id}\ndescription: ${description}\n---\n${content.endsWith("\n") ? content : `${content}\n`}`
}

/**
 * The files the studio writes.
 *
 * Every file is written as a whole (a temporary file and a rename), so that a reader
 * never sees half a skill. A skill that changes its place leaves the old file behind no
 * more: the body follows the scope.
 */
export function writeStudioSkillFiles(
  configDir: string,
  files: readonly StudioSkillFile[],
): { written: string[]; removed: string[] } {
  const written: string[] = []
  const removed: string[] = []

  for (const file of files) {
    const rel = skillFilePath(file.scope, file.id)
    const abs = join(configDir, rel)
    mkdirSync(dirname(abs), { recursive: true })
    const tmp = `${abs}.${process.pid}.tmp`
    writeFileSync(tmp, renderSkillFile(file), "utf8")
    renameSync(tmp, abs)
    written.push(rel)

    for (const other of allSkillFilePaths(configDir, file.id)) {
      if (other === abs) continue
      if (!existsSync(other)) continue
      rmSync(other, { force: true })
      removed.push(relative(configDir, other))
    }
  }

  return { written, removed }
}
