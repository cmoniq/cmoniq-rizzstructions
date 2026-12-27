/**
 * The styles of the studio: canonical tokens.css + core.css + components.css plus layout-only rules.
 *
 * All visual surfaces, borders, typography, and tones live in the shared design-system copies
 * shipped under `design-system/`. This module adds only page layout and spacing.
 */
import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

function resolveDesignDir(): string {
  for (const rel of ["../../../../design-system", "../../../design-system", "../../design-system"]) {
    const candidate = fileURLToPath(new URL(rel, import.meta.url))
    if (existsSync(`${candidate}/tokens.css`)) return candidate
  }
  throw new Error("rizzstructions design-system stylesheets not found.")
}

function loadSharedStyles(): string {
  const dir = resolveDesignDir()
  return ["tokens.css", "core.css", "components.css"]
    .map((file) => readFileSync(`${dir}/${file}`, "utf8"))
    .join("\n")
}

// Layout-only rules for rizzstructions studio (zero look properties; all component styles live in components.css).
const STUDIO_LAYOUT_STYLES = `
  header.lc-top-bar { position: sticky; top: 0; z-index: 20; display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-3) var(--space-5); flex-wrap: wrap; }
  .brand { display: flex; align-items: center; gap: var(--space-3); min-width: 0; flex-wrap: wrap; }
  .badge { display: none; }
  .badge.dirty { display: inline-flex; }
  .actions { display: flex; gap: var(--space-2); align-items: center; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .cockpits-anchor { position: relative; display: inline-flex; }
  .cockpits-popover { position: absolute; top: calc(100% + 8px); right: 0; z-index: 50; width: 290px; display: grid; gap: var(--space-2); }
  .cockpits-popover[hidden] { display: none; }
  .cockpits-popover-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
  .cockpits-popover-head .mix-heading { margin: 0; }
  .cockpits-list { display: grid; gap: var(--space-1); }
  .cockpits-dialog { width: min(520px, calc(100vw - 24px)); }
  .cockpits-dialog-body { display: grid; gap: var(--space-3); }
  nav.tabs { display: flex; gap: var(--space-2); padding: var(--space-2) var(--space-5) 0; flex-wrap: wrap; }
  main { max-width: 1160px; margin: 0 auto; padding: var(--space-5); }
  .studio-card { margin-bottom: var(--space-3); }
  .row { display: flex; gap: var(--space-3); align-items: center; flex-wrap: wrap; }
  .row-gap { margin-bottom: var(--space-2); }
  .row-top { margin-top: var(--space-3); }
  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3); }
  @media (max-width: 820px) { .grid-2 { grid-template-columns: 1fr; } }
  .field-narrow { max-width: 260px; }
  .field-id { max-width: 180px; }
  .field-id-wide { max-width: 300px; }
  .field-short { max-width: 110px; }
  .field-select { max-width: 220px; }
  .pill-bar { display: flex; gap: var(--space-2); flex-wrap: wrap; margin-bottom: var(--space-4); align-items: center; }
  .test-bar { display: grid; grid-template-columns: 2fr 1.5fr auto; gap: var(--space-2); align-items: end; }
  .out { margin: var(--space-2) 0 0; }
  .spacer { flex: 1; }
  .skill-pills { display: flex; gap: var(--space-2); flex-wrap: wrap; margin-top: var(--space-2); }
  .domain-pills { display: flex; gap: var(--space-2); flex-wrap: wrap; align-items: center; }
  .view-only-note { margin: var(--space-3) var(--space-5); }
  .ro-section { margin-bottom: var(--space-4); }
  .ro-card { margin-bottom: var(--space-2); }
  .ro-head { display: flex; align-items: baseline; gap: var(--space-2); flex-wrap: wrap; margin-bottom: var(--space-2); }
  .ro-row { display: grid; grid-template-columns: 140px minmax(0, 1fr); gap: var(--space-3); padding: 2px 0; }
  .ro-value { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ro-form { margin: var(--space-2) 0; }
  .ro-pre { margin: 2px 0 0; }
  .prompt-forms { margin: var(--space-2) 0; }
  .sessions-panel { position: relative; }
  .sessions-row { margin-bottom: var(--space-3); }
  .sessions-row select { width: auto; min-width: 0; max-width: 100%; }
  .session-tooltip { position: fixed; z-index: 40; pointer-events: none; max-width: 320px; white-space: pre-wrap; }
  .mix-body { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: var(--space-3); align-items: start; }
  .mix-canvas-frame { padding: 0; overflow: hidden; }
  #mixCanvas { width: 100%; height: 420px; display: block; }
  .mix-side { padding: var(--space-3); }
  .mix-heading { margin: 0 0 var(--space-2); }
  .mix-list { list-style: none; margin: 0; padding: 0; max-height: 420px; overflow: auto; display: grid; gap: var(--space-1); }
  .mix-line { width: 100%; text-align: left; white-space: normal; }
  .mix-detail { margin-top: var(--space-3); max-height: 360px; overflow: auto; }
  .mix-detail-heading { margin-bottom: var(--space-2); }
  .mix-deliveries { list-style: none; margin: 0 0 var(--space-2); padding: 0; display: grid; gap: var(--space-1); }
  .mix-delivery { width: 100%; text-align: left; white-space: normal; }
  .mix-delivery-body { margin-top: var(--space-2); padding-top: var(--space-2); white-space: pre-wrap; }
  .swimlane-panel { margin-top: var(--space-4); }
  .swimlane-row { margin-bottom: var(--space-2); }
  .swimlane-row input[type=range] { width: auto; flex: 1; min-width: 120px; }
  #swimlaneCanvas { width: 100%; display: block; }
  #swimlaneOverview { width: 100%; height: 44px; display: block; cursor: crosshair; }
  .swimlane-overview-wrap { margin-top: var(--space-2); padding: 0; overflow: hidden; }
  .swimlane-hint { margin: var(--space-3) 0 2px; }
  .lane-list { list-style: none; margin: var(--space-2) 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-2); }
  @media (max-width: 900px) {
    .mix-body { grid-template-columns: minmax(0, 1fr); }
    #mixCanvas { height: 320px; }
    .mix-list { max-height: 260px; }
  }
`

export const STUDIO_STYLES = `${loadSharedStyles()}\n${STUDIO_LAYOUT_STYLES}`
