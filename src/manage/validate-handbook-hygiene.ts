/**
 * Deterministic handbook hygiene checks for `rizzstructions validate --project-dir <dir>`:
 *   1. Repo-path existence check: verifies backticked repo-relative paths cited in project
 *      handbooks (`AGENTS.md`) and attached skills actually exist under `projectDir`.
 *   2. Post-edit bloat check: refuses unfiltered whole-repo build/test/lint commands inside
 *      `rulesBrief`, `rulesNudge`, skill short forms, and `tool.after` conditional instructions.
 */
import { existsSync, readFileSync } from "node:fs"
import { basename, join, resolve } from "node:path"
import { skillBodyCandidates } from "../skills/registry.js"
import type { TargetRegistry, TargetSpec } from "../targets/types.js"

/** One cited path in a handbook or skill that does not exist in `projectDir`. */
export interface MissingPathFinding {
  readonly owner: string
  readonly path: string
}

/** One unfiltered whole-repo command inside a short form or `tool.after` hook. */
export interface PostEditBloatFinding {
  readonly owner: string
  readonly field: string
  readonly matched: string
}

/** Aggregated deterministic hygiene report for `validate --project-dir`. */
export interface HandbookHygieneReport {
  readonly ok: boolean
  readonly projectDir: string
  readonly checkedPaths: number
  readonly missingPaths: readonly MissingPathFinding[]
  readonly postEditBloat: readonly PostEditBloatFinding[]
}

/** Universal cross-ecosystem root manifests and standard repo docs (no repo-specific tool configs). */
const STANDARD_ROOT_FILES = new Set([
  "package.json",
  "tsconfig.json",
  "pyproject.toml",
  "setup.py",
  "pytest.ini",
  "Cargo.toml",
  "go.mod",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "Gemfile",
  "composer.json",
  "CMakeLists.txt",
  "Makefile",
  "Dockerfile",
  "CONTRIBUTING.md",
  "README.md",
  "AGENTS.md",
  "CLAUDE.md",
  "pnpm-workspace.yaml",
  "turbo.json",
  "nx.json",
])

/** Generic root config filename pattern (e.g. `vitest.config.ts`, `eslint.config.js`, `karma.conf.js`). */
const ROOT_CONFIG_FILE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:config|conf)\.(?:[cm]?[jt]s|json|ya?ml|toml)$/

/** Bare dot-extension pair notation in prose (e.g. `.ts/.tsx`, `.js/.mjs`, `.c/.h`), never a repo path. */
const EXTENSION_PAIR_PATTERN = /^\.[a-z0-9]{1,8}(?:\/\.[a-z0-9]{1,8})+$/i

const GENERATED_DIR_PREFIX = /^(?:dist|build|out|target|coverage|node_modules|\.next|\.nuxt|\.cache|__pycache__)\b/
const PACKAGE_OUTPUT_PREFIX = /^(?:packages|apps|libs|crates|modules|services)\/[^/]+\/(?:lib|dist|build|out|target)(?:\/|$)/
const PLACEHOLDER_PATTERN = /(?:X\.Y\.Z|\bfoo\b|\bbar\b|\bxyz\b|^path\/to\/|\.\.\/)/

/** A token immediately following a command that indicates a scoped flag, `-- <arg>`, path, or filename argument. */
const SCOPED_ARG = String.raw`(?:\s+(?:--\s+\S|--?\w|['"<./]|[a-zA-Z0-9._-]+\/[a-zA-Z0-9._/-]*|[a-zA-Z0-9._-]+\.(?:[cm]?[jt]sx?|py|rs|go|java|kt|rb|php)))`

/** Cross-ecosystem unfiltered whole-repo commands that trigger edit-verify bloat loops in hooks/briefs. */
const WHOLE_REPO_BLOAT_PATTERNS: readonly RegExp[] = [
  new RegExp(String.raw`\b(?:npm|pnpm)\s+test\b(?!${SCOPED_ARG})`, "i"),
  new RegExp(String.raw`\byarn\s+test\b(?!${SCOPED_ARG})`, "i"),
  new RegExp(String.raw`\b(?:npm|pnpm)\s+run\s+(?:build|lint|check)\b(?!:|${SCOPED_ARG})`, "i"),
  new RegExp(String.raw`\byarn\s+(?:build|lint|check)\b(?!:|${SCOPED_ARG})`, "i"),
  new RegExp(String.raw`(?<![A-Z0-9_]+=\S+\s)\bmake\s+(?:test|lint|check)\b(?!-|${SCOPED_ARG})`, "i"),
  new RegExp(String.raw`\bpytest\b(?!${SCOPED_ARG})`, "i"),
  new RegExp(String.raw`\bcargo\s+(?:test|check|clippy)\b(?!${SCOPED_ARG})`, "i"),
  /\bgo\s+test\s+\.\/\.\.\.(?!\s+-run\b)/i,
  /\b(?:\.\/mvnw|mvn)\s+(?:test|verify)\b(?!\s+-D(?:test|it\.test)=)/i,
  /\b(?:\.\/gradlew|gradle)\s+(?:test|check)\b(?!\s+--tests\b)/i,
]

/** Sentences or clauses forbidding a command ("never run ...", "avoid ...") are not imperatives. */
const NEGATION_CLAUSE = /\b(?:never|do\s+not|don't|avoid|instead\s+of|rather\s+than)\b[^.!;\n]{0,120}/gi

/** Reads `package.json` `exports` subpaths (e.g. `preact/hooks`) so package imports aren't flagged as missing files. */
function readPackageExportSpecifiers(projectDir: string): ReadonlySet<string> {
  const pkgPath = join(projectDir, "package.json")
  const specifiers = new Set<string>()
  if (!existsSync(pkgPath)) return specifiers
  try {
    const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as {
      readonly name?: unknown
      readonly exports?: unknown
    }
    const pkgName = typeof parsed.name === "string" ? parsed.name.trim() : ""
    if (!pkgName || !parsed.exports || typeof parsed.exports !== "object" || Array.isArray(parsed.exports)) {
      return specifiers
    }
    for (const key of Object.keys(parsed.exports as Record<string, unknown>)) {
      if (key.startsWith("./") && !key.includes("*")) {
        specifiers.add(`${pkgName}/${key.slice(2)}`)
      }
    }
  } catch {
    // Ignore malformed package.json during optional specifier scan.
  }
  return specifiers
}

/** Extracts backticked candidate repo-relative paths from Markdown text. */
export function extractCitedRepoPaths(markdown: string, packageExports: ReadonlySet<string> = new Set()): string[] {
  const found = new Set<string>()
  const re = /`([^`\n]{2,140})`/g
  let match: RegExpExecArray | null
  while ((match = re.exec(markdown)) !== null) {
    const raw = match[1]!.trim().replace(/^\.\//, "").replace(/[:#].*$/, "")
    if (!raw || /[\s<>*${}()|;&"'?:=@]/.test(raw)) continue
    if (raw.startsWith("/") || raw.startsWith("~") || raw.startsWith("-") || raw.startsWith("http")) continue
    if (EXTENSION_PAIR_PATTERN.test(raw)) continue
    const isRootFile = STANDARD_ROOT_FILES.has(raw) || ROOT_CONFIG_FILE_PATTERN.test(raw)
    const hasSlash = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._/-]+$/.test(raw) && !raw.startsWith("@") && !/^[a-z-]+\/[a-z-]+$/.test(raw)
    if (!isRootFile && !hasSlash) continue
    if (PLACEHOLDER_PATTERN.test(raw)) continue
    if (GENERATED_DIR_PREFIX.test(raw) || PACKAGE_OUTPUT_PREFIX.test(raw)) continue
    const normalized = raw.replace(/\/$/, "")
    if (packageExports.has(normalized)) continue
    found.add(normalized)
  }
  return [...found].sort()
}

function findBloatMatch(text: string | undefined): string | null {
  if (typeof text !== "string" || !text.trim()) return null
  const stripped = text.replace(NEGATION_CLAUSE, " ")
  for (const pattern of WHOLE_REPO_BLOAT_PATTERNS) {
    const m = pattern.exec(stripped)
    if (m) return m[0]
  }
  return null
}

function targetAppliesToProject(id: string, spec: TargetSpec, projectDir: string): boolean {
  const normDir = resolve(projectDir).replace(/\\/g, "/")
  const dirBase = basename(normDir).toLowerCase()
  const paths = [...(spec.match?.paths ?? []), ...(spec.scopes?.develop?.match?.paths ?? [])]
  if (paths.length > 0) {
    return paths.some((hint) => {
      const normHint = hint.replace(/\\/g, "/").replace(/\/+$/, "")
      return normDir === normHint || normDir.endsWith(`/${normHint}`) || normHint === dirBase
    })
  }
  const repos = [...(spec.match?.repos ?? []), ...(spec.scopes?.develop?.match?.repos ?? [])]
  if (repos.some((repo) => repo.trim().toLowerCase() === dirBase)) return true
  return id.toLowerCase() === dirBase
}

function selectTargetsForProject(
  registry: TargetRegistry,
  projectDir: string,
): readonly (readonly [string, TargetSpec])[] {
  const entries = Object.entries(registry.targets ?? {})
  const matched = entries.filter(([id, spec]) => targetAppliesToProject(id, spec, projectDir))
  return matched.length > 0 ? matched : entries
}

/** Runs deterministic repo-path and post-edit-bloat checks for targets matching `projectDir`. */
export function validateHandbookHygiene(
  registry: TargetRegistry,
  options: { readonly configDir: string; readonly projectDir: string },
): HandbookHygieneReport {
  const projectDir = resolve(options.projectDir)
  const packageExports = readPackageExportSpecifiers(projectDir)
  const targets = selectTargetsForProject(registry, projectDir)
  const missingPaths: MissingPathFinding[] = []
  const postEditBloat: PostEditBloatFinding[] = []
  const seenMissing = new Set<string>()
  let checkedPaths = 0

  const checkMarkdown = (owner: string, markdown: string): void => {
    for (const candidate of extractCitedRepoPaths(markdown, packageExports)) {
      checkedPaths += 1
      if (!existsSync(join(projectDir, candidate))) {
        const key = `${owner}::${candidate}`
        if (!seenMissing.has(key)) {
          seenMissing.add(key)
          missingPaths.push({ owner, path: candidate })
        }
      }
    }
  }

  const checkImperative = (owner: string, field: string, text: string | undefined): void => {
    const hit = findBloatMatch(text)
    if (hit) postEditBloat.push({ owner, field, matched: hit })
  }

  for (const [id, spec] of targets) {
    const dev = spec.scopes?.develop
    const rulesPaths = new Set<string>()
    for (const candidate of [spec.rules, dev?.rules]) {
      if (typeof candidate === "string" && candidate.trim()) rulesPaths.add(candidate.trim())
    }
    for (const relRules of rulesPaths) {
      const rulesFile = join(options.configDir, relRules)
      if (existsSync(rulesFile)) checkMarkdown(`target:${id} (${relRules})`, readFileSync(rulesFile, "utf8"))
    }
    checkImperative(`target:${id}`, "rulesBrief", spec.rulesBrief)
    checkImperative(`target:${id}`, "rulesNudge", spec.rulesNudge)
    if (dev) {
      checkImperative(`target:${id}:develop`, "rulesBrief", dev.rulesBrief)
      checkImperative(`target:${id}:develop`, "rulesNudge", dev.rulesNudge)
    }

    const instructions = [...(spec.conditionalInstructions ?? []), ...(dev?.conditionalInstructions ?? [])]
    for (const ci of instructions) {
      const events = typeof ci.on === "string" ? [ci.on] : Array.isArray(ci.on) ? ci.on : []
      if (!events.includes("tool.after")) continue
      const owner = `target:${id}:${ci.id}`
      checkImperative(owner, "trigger.followUpAction", ci.trigger?.followUpAction)
      checkImperative(owner, "forms.full", ci.forms?.full)
      checkImperative(owner, "forms.brief", ci.forms?.brief)
      checkImperative(owner, "forms.nudge", ci.forms?.nudge)
    }

    const skillIds = new Set([...(spec.skills ?? []), ...(dev?.skills ?? [])])
    for (const skillId of skillIds) {
      const skill = registry.skills?.[skillId]
      if (!skill) continue
      const skillOwner = `skill:${skillId}`
      const candidates = [
        ...skillBodyCandidates(options.configDir, skillId, { kind: "target", owner: id }),
        ...skillBodyCandidates(options.configDir, skillId, { kind: "general" }),
      ]
      const skillFile = candidates.find((p) => existsSync(p))
      if (skillFile) checkMarkdown(skillOwner, readFileSync(skillFile, "utf8"))
      checkImperative(skillOwner, "brief", skill.brief)
      checkImperative(skillOwner, "nudge", skill.nudge)
    }
  }

  return {
    ok: missingPaths.length === 0 && postEditBloat.length === 0,
    projectDir,
    checkedPaths,
    missingPaths,
    postEditBloat,
  }
}
