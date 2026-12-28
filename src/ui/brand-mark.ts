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
