/**
 * Detects the programming languages of a directory for `rizzstructions onboard` (`SRQ-RIZ-077`).
 *
 * The guide speaks about source code, tests and builds only when a language is found, so a
 * directory of scripts or of several projects has to count as source code too.
 */
import { readdirSync, type Dirent } from "node:fs"
import { extname, join } from "node:path"

/** How many levels below the directory the search goes. */
export const SEARCH_DEPTH = 3
/** How many directories the search reads at most, so that a home directory stays quick. */
export const SEARCH_DIRECTORIES = 500

/** The manifests that stand for a language, in the order in which the guide names the languages. */
const MANIFEST_LANGUAGES: ReadonlyMap<string, string> = new Map([
  ["tsconfig.json", "typescript"],
  ["package.json", "javascript"],
  ["pyproject.toml", "python"],
  ["setup.py", "python"],
  ["Cargo.toml", "rust"],
  ["go.mod", "go"],
  ["pom.xml", "java"],
  ["build.gradle", "java"],
  ["build.gradle.kts", "java"],
  ["Gemfile", "ruby"],
  ["composer.json", "php"],
  ["CMakeLists.txt", "c/c++"],
])

/** The endings of the source files of each language. */
const SOURCE_ENDINGS: Readonly<Record<string, readonly string[]>> = {
  typescript: [".ts", ".tsx", ".mts", ".cts"],
  javascript: [".js", ".jsx", ".mjs", ".cjs"],
  python: [".py"],
  rust: [".rs"],
  go: [".go"],
  java: [".java"],
  kotlin: [".kt", ".kts"],
  scala: [".scala"],
  ruby: [".rb"],
  php: [".php"],
  "c/c++": [".c", ".h", ".cc", ".cpp", ".cxx", ".hpp"],
  "c#": [".cs"],
  swift: [".swift"],
  dart: [".dart"],
  lua: [".lua"],
  perl: [".pl"],
  r: [".r"],
  julia: [".jl"],
  elixir: [".ex", ".exs"],
  erlang: [".erl"],
  haskell: [".hs"],
  clojure: [".clj"],
  zig: [".zig"],
  shell: [".sh", ".bash", ".zsh"],
  powershell: [".ps1"],
}
const LANGUAGE_BY_ENDING: ReadonlyMap<string, string> = new Map(
  Object.entries(SOURCE_ENDINGS).flatMap(([language, endings]) => endings.map((ending) => [ending, language] as const)),
)

function languageOfSourceFile(path: string): string | undefined {
  return LANGUAGE_BY_ENDING.get(extname(path).toLowerCase())
}

function readEntries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => !entry.name.startsWith("."))
  } catch {
    // A directory that cannot be read names no language; the scan goes on with the others.
    return []
  }
}

/** Searches level by level and names the languages of the first level that holds any. */
function findLanguagesBelow(projectDir: string, ignoredDirs: ReadonlySet<string>): string[] {
  let level = [projectDir]
  let directoriesLeft = SEARCH_DIRECTORIES
  for (let depth = 0; depth <= SEARCH_DEPTH && level.length > 0; depth += 1) {
    const found = new Set<string>()
    const nextLevel: string[] = []
    for (const dir of level.slice(0, directoriesLeft)) {
      for (const entry of readEntries(dir)) {
        if (entry.isDirectory()) {
          if (!ignoredDirs.has(entry.name)) nextLevel.push(join(dir, entry.name))
          continue
        }
        const language = MANIFEST_LANGUAGES.get(entry.name) ?? languageOfSourceFile(entry.name)
        if (language) found.add(language)
      }
    }
    if (found.size > 0) return [...found].sort()
    directoriesLeft = Math.max(0, directoriesLeft - level.length)
    level = nextLevel
  }
  return []
}

/**
 * Names the languages of `projectDir`: those of the manifests at its root and of one sample file.
 * When no manifest names a language, the files below the directory do. An empty list means that the
 * directory holds no source code.
 */
export function detectLanguages(
  projectDir: string,
  manifests: readonly string[],
  sampleFilePath: string | null,
  ignoredDirs: ReadonlySet<string>,
): string[] {
  const found = new Set<string>()
  for (const [manifest, language] of MANIFEST_LANGUAGES) {
    if (manifests.includes(manifest)) found.add(language)
  }
  const below = found.size > 0 ? [] : findLanguagesBelow(projectDir, ignoredDirs)
  const ofSample = sampleFilePath ? languageOfSourceFile(sampleFilePath) : undefined
  for (const language of ofSample ? [ofSample, ...below] : below) found.add(language)
  return [...found]
}
