import { existsSync, readFileSync, realpathSync } from "node:fs"
import { dirname, join } from "node:path"

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

export function defaultWrapText(text: string, width = 34): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let current = ""
  for (const w of words) {
    if (!current) current = w
    else if (current.length + 1 + w.length <= width) current = `${current} ${w}`
    else {
      lines.push(current)
      current = w
    }
  }
  if (current) lines.push(current)
  return lines.length > 0 ? lines : [""]
}

export function readSkill(path: string): { name: string; description: string; content: string } | undefined {
  if (!existsSync(path)) return undefined
  try {
    const raw = readFileSync(path, "utf8")
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
    if (!match) return { name: "", description: "", content: raw }
    const front = match[1]
    const field = (key: string) => front.match(new RegExp(`^${key}:\\s*(.*)$`, "m"))?.[1]?.trim() ?? ""
    return { name: field("name"), description: field("description"), content: match[2] }
  } catch {
    return undefined
  }
}

export function domainSourceOf(source: string | undefined): "project" | "match" | "llm" {
  if (source === "project" || source === "match" || source === "llm") return source
  return "match"
}

export function repositoryRoot(configDir: string): string | undefined {
  let dir = configDir
  try {
    dir = realpathSync(dir)
  } catch {
    // Continue walk even if symlink target is missing.
  }
  for (let depth = 0; depth < 6; depth++) {
    if (existsSync(join(dir, "02_configs"))) return dir
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
  return undefined
}

export function readGitRemoteHint(dir: string | undefined): string | undefined {
  if (!dir) return undefined
  let cur = dir
  for (let i = 0; i < 6; i++) {
    const cfg = join(cur, ".git", "config")
    if (existsSync(cfg)) {
      try {
        const text = readFileSync(cfg, "utf8")
        const urlMatch = text.match(/^\s*url\s*=\s*(.+)$/m)
        return urlMatch ? `${cur} ${urlMatch[1].trim()}` : cur
      } catch {
        return cur
      }
    }
    const parent = dirname(cur)
    if (parent === cur) break
    cur = parent
  }
  return undefined
}
