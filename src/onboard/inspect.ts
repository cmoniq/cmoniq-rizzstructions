/**
 * Deterministic, zero-LLM read-only project directory inspector for `rizzstructions onboard`.
 *
 * Works on any existing directory: git repository roots, nested project subdirectories inside
 * a monorepo, and plain non-git folders (`SRQ-RIZ-077`).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { basename, dirname, join, relative, resolve } from "node:path"
import { readTargetRegistry } from "../targets/registry.js"
import { readContributionGuides, type ContributionGuide } from "./contribution-guides.js"

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "target",
  "out",
  "coverage",
  ".venv",
  "venv",
  "__pycache__",
  ".pytest_cache",
  ".next",
  ".cache",
  ".turbo",
])

const KNOWN_MANIFESTS = [
  "package.json",
  "tsconfig.json",
  "pyproject.toml",
  "setup.py",
  "Cargo.toml",
  "go.mod",
  "Makefile",
  "CMakeLists.txt",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "Gemfile",
  "composer.json",
  "Dockerfile",
  ".github/workflows",
  ".forgejo/workflows",
] as const

const KNOWN_DOCS = [
  "README.md",
  "AGENTS.md",
  "CLAUDE.md",
  ".editorconfig",
  ".specify",
] as const

const SOURCE_DIR_NAMES = new Set(["src", "lib", "packages", "apps", "pkg", "cmd", "internal", "components", "core"])
const TEST_DIR_NAMES = new Set(["test", "tests", "__tests__", "spec", "specs", "e2e"])
const GENERIC_NAMES = new Set([
  "workspace", "project", "repo", "repository", "app", "src", "main", "root", "tmp", "temp", "monorepo",
])

/** Git context discovered by walking upward from the target project directory. */
export interface OnboardGitInfo {
  readonly isGitRepo: boolean
  readonly isRepoRoot: boolean
  readonly isNestedProject: boolean
  readonly repoRoot: string | null
  readonly repoName: string | null
  readonly relativePathFromRepoRoot: string | null
}

/** Deterministic signals extracted from the target project directory. */
export interface OnboardProjectSignals {
  readonly manifests: readonly string[]
  readonly docs: readonly string[]
  readonly contributionGuides: readonly ContributionGuide[]
  readonly languages: readonly string[]
  readonly packageName: string | null
  readonly description: string | null
  readonly scripts: Readonly<Record<string, string>>
  readonly testCommands: readonly string[]
  readonly topLevelDirs: readonly string[]
  readonly sourceDirs: readonly string[]
  readonly testDirs: readonly string[]
  readonly sampleFilePath: string | null
}

/** Read-only summary of the active rizzstructions playbook config directory. */
export interface OnboardPlaybookStatus {
  readonly configDir: string
  readonly targetsJsonExists: boolean
  readonly targetAlreadyRegistered: boolean
  readonly registeredDomains: readonly string[]
}

/** Suggested deterministic Layer 1 match hints for `targets.json`. */
export interface OnboardSuggestedMatch {
  readonly paths: readonly string[]
  readonly repos: readonly string[]
  readonly keywords: readonly string[]
}

/** Complete deterministic inspection snapshot of a project directory. */
export interface ProjectInspection {
  readonly projectDir: string
  readonly dirName: string
  readonly projectId: string
  readonly git: OnboardGitInfo
  readonly signals: OnboardProjectSignals
  readonly suggestedMatch: OnboardSuggestedMatch
  readonly playbook: OnboardPlaybookStatus
}

function toSlug(raw: string): string {
  const unscoped = raw.includes("/") ? raw.slice(raw.lastIndexOf("/") + 1) : raw
  const cleaned = unscoped
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/-+$/, "")
  return cleaned || "project"
}

function detectGitInfo(projectDir: string): OnboardGitInfo {
  let cursor = projectDir
  for (let depth = 0; depth < 32; depth += 1) {
    if (existsSync(join(cursor, ".git"))) {
      const repoRoot = cursor
      const isRepoRoot = repoRoot === projectDir
      const rel = isRepoRoot ? null : relative(repoRoot, projectDir).replace(/\\/g, "/")
      return {
        isGitRepo: true,
        isRepoRoot,
        isNestedProject: !isRepoRoot,
        repoRoot,
        repoName: basename(repoRoot) || null,
        relativePathFromRepoRoot: rel,
      }
    }
    const parent = dirname(cursor)
    if (parent === cursor) break
    cursor = parent
  }
  return {
    isGitRepo: false,
    isRepoRoot: false,
    isNestedProject: false,
    repoRoot: null,
    repoName: null,
    relativePathFromRepoRoot: null,
  }
}

function readPackageJson(projectDir: string): {
  name: string | null
  description: string | null
  scripts: Record<string, string>
} {
  const pkgPath = join(projectDir, "package.json")
  if (!existsSync(pkgPath)) return { name: null, description: null, scripts: {} }
  try {
    const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as Record<string, unknown>
    const name = typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : null
    const description =
      typeof parsed.description === "string" && parsed.description.trim() ? parsed.description.trim() : null
    const scripts: Record<string, string> = {}
    if (parsed.scripts && typeof parsed.scripts === "object" && !Array.isArray(parsed.scripts)) {
      for (const [k, v] of Object.entries(parsed.scripts as Record<string, unknown>)) {
        if (typeof v === "string" && Object.keys(scripts).length < 25) scripts[k] = v
      }
    }
    return { name, description, scripts }
  } catch {
    return { name: null, description: null, scripts: {} }
  }
}

function readTomlName(filePath: string): string | null {
  if (!existsSync(filePath)) return null
  try {
    const raw = readFileSync(filePath, "utf8").slice(0, 8192)
    const match = /^\s*name\s*=\s*["']([^"'\n]+)["']/m.exec(raw)
    return match ? match[1].trim() : null
  } catch {
    return null
  }
}

function readGoModuleName(filePath: string): string | null {
  if (!existsSync(filePath)) return null
  try {
    const raw = readFileSync(filePath, "utf8").slice(0, 4096)
    const match = /^\s*module\s+(\S+)/m.exec(raw)
    return match ? match[1].trim() : null
  } catch {
    return null
  }
}

function findSampleFile(projectDir: string, preferredDirs: readonly string[]): string | null {
  const search = (dir: string, depth: number): string | null => {
    if (depth > 3) return null
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    } catch {
      return null
    }
    for (const entry of entries) {
      if (entry.isFile() && !entry.name.startsWith(".")) return join(dir, entry.name)
    }
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith(".") && !IGNORED_DIRS.has(entry.name)) {
        const found = search(join(dir, entry.name), depth + 1)
        if (found) return found
      }
    }
    return null
  }
  for (const sub of preferredDirs) {
    const found = search(join(projectDir, sub), 0)
    if (found) return found
  }
  return search(projectDir, 0)
}

function detectLanguages(manifests: readonly string[], sampleFilePath: string | null): string[] {
  const langs = new Set<string>()
  if (manifests.includes("tsconfig.json")) langs.add("typescript")
  if (manifests.includes("package.json")) langs.add("javascript")
  if (manifests.includes("pyproject.toml") || manifests.includes("setup.py")) langs.add("python")
  if (manifests.includes("Cargo.toml")) langs.add("rust")
  if (manifests.includes("go.mod")) langs.add("go")
  if (manifests.includes("pom.xml") || manifests.includes("build.gradle") || manifests.includes("build.gradle.kts")) {
    langs.add("java")
  }
  if (manifests.includes("Gemfile")) langs.add("ruby")
  if (manifests.includes("composer.json")) langs.add("php")
  if (manifests.includes("CMakeLists.txt")) langs.add("c/c++")
  if (sampleFilePath) {
    if (sampleFilePath.endsWith(".ts") || sampleFilePath.endsWith(".tsx")) langs.add("typescript")
    else if (sampleFilePath.endsWith(".js") || sampleFilePath.endsWith(".mjs")) langs.add("javascript")
    else if (sampleFilePath.endsWith(".py")) langs.add("python")
    else if (sampleFilePath.endsWith(".rs")) langs.add("rust")
    else if (sampleFilePath.endsWith(".go")) langs.add("go")
  }
  return [...langs]
}

function inferMonorepoName(projectDir: string): string | null {
  const pkgRoot = join(projectDir, "packages")
  if (!existsSync(pkgRoot)) return null
  const counts = new Map<string, number>()
  try {
    for (const entry of readdirSync(pkgRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 40)) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue
      const name = readPackageJson(join(pkgRoot, entry.name)).name
      if (!name) continue
      const raw = name.startsWith("@") && name.includes("/") ? name.slice(1, name.indexOf("/")) : name.includes("-") ? name.slice(0, name.indexOf("-")) : name
      const slug = toSlug(raw)
      if (slug.length >= 3 && !GENERIC_NAMES.has(slug)) counts.set(slug, (counts.get(slug) ?? 0) + 1)
    }
  } catch { return null }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  return ranked[0] && ranked[0][1] >= 2 ? ranked[0][0] : null
}

function resolveProjectId(explicitId: string | undefined, packageName: string | null, git: OnboardGitInfo, dirName: string, projectDir: string): string {
  if (explicitId) return explicitId
  const candidates = [packageName ? toSlug(packageName) : null, git.isRepoRoot && git.repoName ? toSlug(git.repoName) : null, toSlug(dirName), inferMonorepoName(projectDir)]
  return candidates.find((slug): slug is string => Boolean(slug && !GENERIC_NAMES.has(slug))) ?? toSlug(packageName ?? dirName)
}

function detectTestCommands(manifests: readonly string[], scripts: Readonly<Record<string, string>>): string[] {
  const commands: string[] = []
  if (scripts.test) commands.push(`npm test (${scripts.test})`)
  for (const key of ["typecheck", "lint", "check", "build"]) {
    if (scripts[key]) commands.push(`npm run ${key} (${scripts[key]})`)
  }
  if (manifests.includes("pyproject.toml") || manifests.includes("setup.py")) commands.push("pytest")
  if (manifests.includes("Cargo.toml")) commands.push("cargo test")
  if (manifests.includes("go.mod")) commands.push("go test ./...")
  if (manifests.includes("Makefile") && commands.length === 0) commands.push("make test")
  return commands
}

/** Inspects `projectDir` read-only and returns deterministic project signals and routing hints. */
export function inspectProjectDirectory(
  projectDir: string,
  options: { readonly id?: string; readonly configDir: string },
): ProjectInspection {
  const absDir = resolve(projectDir)
  const dirName = basename(absDir) || "project"
  const git = detectGitInfo(absDir)
  const manifests = KNOWN_MANIFESTS.filter((item) => existsSync(join(absDir, item)))
  const contributionGuides = readContributionGuides(absDir, git.repoRoot)
  const docs = [
    ...KNOWN_DOCS.filter((item) => existsSync(join(absDir, item))),
    ...contributionGuides.map((guide) => guide.path),
  ]

  const pkg = readPackageJson(absDir)
  const packageName =
    pkg.name ??
    readTomlName(join(absDir, "pyproject.toml")) ??
    readTomlName(join(absDir, "Cargo.toml")) ??
    readGoModuleName(join(absDir, "go.mod"))

  let topLevelDirs: string[] = []
  try {
    topLevelDirs = readdirSync(absDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !IGNORED_DIRS.has(e.name))
      .map((e) => e.name)
      .sort()
      .slice(0, 30)
  } catch {
    topLevelDirs = []
  }

  const sourceDirs = topLevelDirs.filter((d) => SOURCE_DIR_NAMES.has(d.toLowerCase()))
  const testDirs = topLevelDirs.filter((d) => TEST_DIR_NAMES.has(d.toLowerCase()))
  const sampleFilePath = findSampleFile(absDir, [...sourceDirs, ...testDirs])
  const languages = detectLanguages(manifests, sampleFilePath)
  const testCommands = detectTestCommands(manifests, pkg.scripts)
  const projectId = resolveProjectId(options.id, packageName, git, dirName, absDir)

  const suggestedPaths =
    git.isNestedProject && git.relativePathFromRepoRoot ? [git.relativePathFromRepoRoot] : [absDir]
  const suggestedRepos =
    git.isRepoRoot && git.repoName && !GENERIC_NAMES.has(git.repoName.toLowerCase()) ? [git.repoName] : []
  const keywordCandidates = [projectId, dirName]
    .map((word) => word.toLowerCase())
    .filter((word) => word.length >= 4 && !GENERIC_NAMES.has(word))
  const suggestedKeywords = [...new Set(keywordCandidates)]

  const registry = readTargetRegistry(options.configDir)
  const playbook: OnboardPlaybookStatus = {
    configDir: resolve(options.configDir),
    targetsJsonExists: existsSync(join(options.configDir, "targets.json")),
    targetAlreadyRegistered: Boolean(registry?.targets?.[projectId]),
    registeredDomains: Object.keys(registry?.domains ?? {}).sort(),
  }

  return {
    projectDir: absDir,
    dirName,
    projectId,
    git,
    signals: {
      manifests,
      docs,
      contributionGuides,
      languages,
      packageName,
      description: pkg.description,
      scripts: pkg.scripts,
      testCommands,
      topLevelDirs,
      sourceDirs,
      testDirs,
      sampleFilePath,
    },
    suggestedMatch: {
      paths: suggestedPaths,
      repos: suggestedRepos,
      keywords: suggestedKeywords,
    },
    playbook,
  }
}
