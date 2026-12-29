import { existsSync, readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const HERE = dirname(fileURLToPath(import.meta.url))

/**
 * Resolve the canonical 32x32 Rizzstructions brand mark SVG.
 *
 * Uses the monorepo source of truth when present and falls back to the
 * packaged `assets/icon.svg` shipped inside standalone builds/containers.
 */
function resolveBrandMarkPath(): string {
  const candidates = [
    resolve(HERE, "../../../../../05_documentation/00_site/static/img/brand-marks/rizzstructions.svg"),
    resolve(HERE, "../../../../../../05_documentation/00_site/static/img/brand-marks/rizzstructions.svg"),
    resolve(HERE, "../../assets/icon.svg"),
    resolve(HERE, "../../../assets/icon.svg"),
    resolve(HERE, "../../../../assets/icon.svg"),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  throw new Error("rizzstructions brand mark SVG not found.")
}

let cachedBrandMarkSvg: string | null = null
const cachedLockupSvg: Partial<Record<"dark" | "light", string>> = {}
const cachedSiblingLockupSvg = new Map<string, string | null>()
const SAFE_BRAND_SLUG = /^[a-z0-9-]+$/

export function readBrandMarkSvg(): string {
  if (cachedBrandMarkSvg === null) {
    cachedBrandMarkSvg = readFileSync(resolveBrandMarkPath(), "utf8")
  }
  return cachedBrandMarkSvg
}

/**
 * Resolve the canonical theme-reactive Rizzstructions brand lockup SVG (dark or light).
 *
 * Uses the monorepo source of truth when present and falls back to the packaged
 * `design-system/lockup-{dark,light}.svg` shipped inside standalone builds/containers.
 */
function resolveBrandLockupPath(theme: "dark" | "light"): string {
  const candidates = [
    resolve(HERE, `../../../../../05_documentation/00_site/static/img/brand-marks/lockups/${theme}/rizzstructions.svg`),
    resolve(HERE, `../../../../../../05_documentation/00_site/static/img/brand-marks/lockups/${theme}/rizzstructions.svg`),
    resolve(HERE, `../../design-system/lockup-${theme}.svg`),
    resolve(HERE, `../../../design-system/lockup-${theme}.svg`),
    resolve(HERE, `../../../../design-system/lockup-${theme}.svg`),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  throw new Error(`rizzstructions ${theme} brand lockup SVG not found.`)
}

export function readBrandLockupSvg(theme: "dark" | "light"): string {
  const existing = cachedLockupSvg[theme]
  if (existing !== undefined) return existing
  const svg = readFileSync(resolveBrandLockupPath(theme), "utf8")
  cachedLockupSvg[theme] = svg
  return svg
}

/**
 * Load a canonical theme-reactive sibling Cmoniq tool lockup SVG (`lockups/{dark,light}/<slug>.svg`)
 * from the monorepo when present, falling back to `design-system/brands/lockup-<slug>-{dark,light}.svg`
 * shipped inside standalone builds.
 */
export function readSiblingBrandLockupSvg(slug: string, theme: "dark" | "light"): string | null {
  if (!SAFE_BRAND_SLUG.test(slug)) return null
  if (slug === "rizzstructions") return readBrandLockupSvg(theme)
  const key = `${theme}:${slug}`
  if (cachedSiblingLockupSvg.has(key)) return cachedSiblingLockupSvg.get(key) ?? null
  const candidates = [
    resolve(HERE, `../../../../../05_documentation/00_site/static/img/brand-marks/lockups/${theme}/${slug}.svg`),
    resolve(HERE, `../../../../../../05_documentation/00_site/static/img/brand-marks/lockups/${theme}/${slug}.svg`),
    resolve(process.cwd(), `05_documentation/00_site/static/img/brand-marks/lockups/${theme}/${slug}.svg`),
    resolve(HERE, `../../design-system/brands/lockup-${slug}-${theme}.svg`),
    resolve(HERE, `../../../design-system/brands/lockup-${slug}-${theme}.svg`),
    resolve(HERE, `../../../../design-system/brands/lockup-${slug}-${theme}.svg`),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      const svg = readFileSync(candidate, "utf8")
      cachedSiblingLockupSvg.set(key, svg)
      return svg
    }
  }
  cachedSiblingLockupSvg.set(key, null)
  return null
}
