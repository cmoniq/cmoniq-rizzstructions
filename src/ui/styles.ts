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
  .brand-mark { display: block; width: 32px; height: 32px; flex: 0 0 auto; }
  .badge { display: none; }
  .badge.dirty { display: inline-flex; }
  .actions { display: flex; gap: var(--space-2); align-items: center; flex-wrap: wrap; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .lc-button[hidden], .lc-count[hidden] { display: none; }
  .cockpits-list { display: grid; gap: var(--space-3); }
  .cockpits-group { display: grid; gap: var(--space-1); }
  .cockpits-dialog { width: min(520px, calc(100vw - 24px)); }
  .cockpits-dialog-body { display: grid; gap: var(--space-3); }
  .cockpits-dialog-foot { justify-content: flex-start; }
  .studio-specimen-stack { display: grid; gap: var(--space-2); inline-size: 100%; }
  .studio-specimen-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
  nav.tabs { display: flex; gap: var(--space-2); padding: var(--space-2) var(--space-5) 0; flex-wrap: wrap; }
  main { max-width: 1160px; margin: 0 auto; padding: var(--space-5); min-height: 100dvh; }
  .studio-footer { max-width: 1160px; margin: 0 auto; padding: 0 var(--space-5) var(--space-5); }
  .config-path-value { overflow-wrap: anywhere; }
  .studio-card { margin-bottom: var(--space-3); }
  .row { display: flex; gap: var(--space-3); align-items: center; flex-wrap: wrap; }
  .card-actions { display: inline-flex; align-items: center; gap: var(--space-2); flex-wrap: nowrap; margin-inline-start: auto; flex-shrink: 0; }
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
  .test-bar-single { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--space-2); align-items: end; }
  .out { margin: var(--space-2) 0 0; }
  .spacer { flex: 1; }
  .skill-pills { display: flex; gap: var(--space-2); flex-wrap: wrap; margin-top: var(--space-2); }
  .domain-pills { display: flex; gap: var(--space-2); flex-wrap: wrap; align-items: center; }
  .view-only-note { margin: var(--space-3) var(--space-5); }
  .save-error-box { margin: var(--space-3) var(--space-5); }
  .save-error-box:not([hidden]) { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
  .ro-section { margin-bottom: var(--space-4); }
  .ro-card { margin-bottom: var(--space-2); }
  .ro-head { display: flex; align-items: baseline; gap: var(--space-2); flex-wrap: wrap; margin-bottom: var(--space-2); }
  .ro-row { display: grid; grid-template-columns: 140px minmax(0, 1fr); gap: var(--space-3); padding: 2px 0; }
  .ro-value { white-space: pre-wrap; overflow-wrap: anywhere; }
  .ro-form { margin: var(--space-2) 0; }
  .ro-pre { margin: 2px 0 0; }
  .prompt-forms { margin: var(--space-2) 0; }
  .match-fields-fold { margin-top: var(--space-2); }
  .skills-workbench { display: grid; grid-template-columns: minmax(240px, 320px) minmax(0, 1fr); gap: var(--space-3); align-items: start; }
  .skills-master { min-width: 0; }
  .skills-list { max-block-size: 72vh; overflow-y: auto; }
  .skill-list-item { width: 100%; text-align: left; }
  .skills-detail { min-width: 0; }
  .rizzdecks-toolbar { justify-content: space-between; }
  .rizzdecks-workbench { display: grid; grid-template-columns: minmax(240px, 280px) minmax(0, 1fr); gap: var(--space-3); align-items: start; }
  .rizzdecks-master, .rizzdecks-detail { min-width: 0; }
  .rizzdecks-list { max-block-size: 72vh; overflow-y: auto; }
  .rizzdecks-group-head { padding: var(--space-2) var(--space-3); }
  .rizzdeck-list-item { width: 100%; text-align: left; }
  .rizzdecks-deck-head { gap: var(--space-2); }
  .rizzdecks-inner-tabs { flex-wrap: nowrap; overflow-x: auto; }
  .rizzdecks-inner-tabs .lc-win-tab { flex: 0 0 auto; white-space: nowrap; }
  .rizzdeck-entry-body { display: grid; gap: var(--space-2); min-inline-size: 0; }
  .rizzdeck-slice-row { align-items: center; }
  .rizzdeck-slice-pick { flex: 1 1 180px; min-inline-size: 0; text-align: start; display: grid; gap: 2px; }
  .rizzdeck-slice-editor { margin-top: var(--space-2); }
  .rizzdecks-slice-area { min-block-size: 150px; }
  .rizzdecks-preview-pre { margin: 0; max-block-size: 460px; overflow: auto; }
  .skill-triggers-list { margin-top: var(--space-2); }
  .skill-trigger-row { display: grid; grid-template-columns: minmax(0, 1fr); justify-content: stretch; gap: var(--space-2); align-items: stretch; }
  .prompt-matrix-table { table-layout: fixed; width: 100%; }
  .prompt-matrix-table th, .prompt-matrix-table td { overflow-wrap: anywhere; word-break: break-word; }
  .matrix-cell-val { min-inline-size: 0; overflow-wrap: anywhere; word-break: break-word; }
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
  @media (max-width: 880px) {
    header.lc-top-bar { padding: var(--space-2) var(--space-3); gap: var(--space-2); }
    nav.tabs { padding: var(--space-2) var(--space-3) 0; gap: var(--space-1); flex-wrap: nowrap; overflow-x: auto; overscroll-behavior-x: contain; }
    nav.tabs .lc-win-tab { padding: var(--space-2) var(--space-3); display: inline-flex; align-items: center; flex: 0 0 auto; white-space: nowrap; }
    main { padding: var(--space-3); }
    .studio-footer { padding: 0 var(--space-3) var(--space-4); }
    .view-only-note, .save-error-box { margin: var(--space-2) var(--space-3); }
    .test-bar, .test-bar-single { grid-template-columns: minmax(0, 1fr); }
    .skills-workbench, .rizzdecks-workbench { grid-template-columns: minmax(0, 1fr); }
    .skills-list, .rizzdecks-list { max-block-size: 260px; }
  }
  .master-back-btn { display: none; }
  @media (max-width: 760px) {
    .skills-workbench.is-detail-focus .skills-master,
    .rizzdecks-workbench.is-detail-focus .rizzdecks-master { display: none; }
    .skills-workbench.is-detail-focus .master-back-btn,
    .rizzdecks-workbench.is-detail-focus .master-back-btn { display: inline-flex; }
  }
  [data-embed="pane"] .skills-workbench.is-detail-focus .skills-master,
  [data-embed="pane"] .rizzdecks-workbench.is-detail-focus .rizzdecks-master { display: none; }
  [data-embed="pane"] .skills-workbench.is-detail-focus .master-back-btn,
  [data-embed="pane"] .rizzdecks-workbench.is-detail-focus .master-back-btn { display: inline-flex; }
  @media (pointer: coarse) {
    nav.tabs .lc-win-tab,
    .lc-button,
    .rizzdecks-inner-tabs .lc-win-tab { min-block-size: 44px; }
  }
  @media (max-width: 640px) {
    .field-narrow, .field-id, .field-id-wide, .field-select { max-width: 100%; flex: 1 1 160px; }
    .ro-row { grid-template-columns: minmax(0, 1fr); gap: var(--space-1); }
  }
`

export const STUDIO_STYLES = `${loadSharedStyles()}\n${STUDIO_LAYOUT_STYLES}`
