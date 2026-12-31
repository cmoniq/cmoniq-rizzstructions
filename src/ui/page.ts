/**
 * Self-contained single-page HTML/CSS/JS studio for `rizzstructions ui` (MVP).
 * Zero external dependencies — works offline over loopback `127.0.0.1`.
 */
import type { TargetRegistry } from "../targets/types.js"
import { STUDIO_STYLES } from "./styles.js"
import { GENERAL_VIEW } from "./general-view.js"
import { INSTRUCTION_CARD_VIEW } from "./conditional-instruction-card-view.js"
import { GOVERNED_VIEW } from "./governed-view.js"
import { readOnlyTabsScript } from "./read-only-view.js"
import type { StudioSkill } from "./skills.js"
import { PROMPT_MATRIX_VIEW } from "./prompt-matrix.js"
import { RIZZDECKS_VIEW } from "./rizzdecks-view.js"
import { SKILLS_VIEW } from "./skills-view.js"
import { SESSIONS_PANEL_VIEW } from "./sessions-panel.js"
import { STUDIO_TABS_HTML, STUDIO_TABS_VIEW } from "./studio-tabs.js"
import { STUDIO_CLIENT_COCKPITS } from "./studio-client-cockpits.js"
import { STUDIO_CLIENT_INFO } from "./studio-client-info.js"
import { STUDIO_CLIENT_PALETTE_ACTIONS } from "./studio-client-palette-actions.js"
import { STUDIO_CLIENT_DOMAINS } from "./studio-client-domains.js"
import { STUDIO_CLIENT_EVENTS } from "./studio-client-events.js"
import { STUDIO_CLIENT_SCOPE_CARD, STUDIO_CLIENT_SCOPE_VALUES } from "./studio-client-scopes.js"
import { STUDIO_CLIENT_SHELL } from "./studio-client-shell.js"
import { studioClientState } from "./studio-client-state.js"
import { STUDIO_CLIENT_TARGETS } from "./studio-client-targets.js"

/** How the page is to behave. */
export interface StudioPageOptions {
  /**
   * The page shows the rules and offers no way to change anything.
   *
   * The server refuses every request that changes something in this mode; the page
   * does not offer it either. A button that is offered and then refused is a button
   * that lies about what the studio does.
   */
  readonly viewOnly?: boolean
  /** The registry and the skills the view-only studio shows as plain text. */
  readonly registry?: TargetRegistry
  readonly skills?: readonly StudioSkill[]
  /** Discovered sibling cockpit UI base URLs from `cmoniq-tools.json`. */
  readonly cockpits?: Readonly<Record<string, string>>
  /** True when opened with `?embed=pane` inside an IDE side-pane browser. */
  readonly embedPane?: boolean
}

export function renderStudioHtml(
  csrfToken: string,
  configPath: string,
  options?: StudioPageOptions,
): string {
  const safePath = configPath.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  const viewOnly = options?.viewOnly === true
  const embedPane = options?.embedPane === true
  // The read-only tabs are rendered on the server: a control that cannot be used is
  // still a control.
  const readOnlyTabs = viewOnly
    ? readOnlyTabsScript(options?.registry ?? {}, options?.skills ?? [])
    : "{}"
  return `<!doctype html>
<html lang="en" data-theme="dark"${embedPane ? ' data-embed="pane"' : ""}>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>rizzstructions studio</title>
<link rel="icon" type="image/svg+xml" href="/rizzstructions.svg" />
<style>
${STUDIO_STYLES}
</style>
</head>
<body class="${viewOnly ? "view-only" : ""}">
<header class="lc-top-bar">
  <div class="brand" title="Config: ${safePath}">
    <div id="cockpitsAnchor" class="lc-brand-switcher">
      <h1 class="lc-bar-name">
        <button id="cockpitsMenuBtn" class="lc-brand-switcher-trigger" type="button" disabled aria-haspopup="true" aria-expanded="false" aria-controls="cockpitsPopover">
          <span class="lc-brand-lockup">
            <img class="lc-brand-lockup-img is-dark" src="/lockup-dark.svg" alt="Rizzstructions" height="32" />
            <img class="lc-brand-lockup-img is-light" src="/lockup-light.svg" alt="Rizzstructions" height="32" />
          </span>
          <span class="lc-bar-sub">studio</span>
          <span class="lc-brand-switcher-cue" aria-hidden="true">
            <svg class="lc-brand-switcher-caret" viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4.25 6 7.75 9.5 4.25"/></svg>
            <span id="cockpitsCount" class="lc-count" data-tone="accent" hidden>0</span>
          </span>
        </button>
      </h1>
      <div id="cockpitsPopover" class="lc-popover lc-brand-switcher-popover" hidden>
        <div class="lc-brand-switcher-head">
          <span class="lc-group-label mix-heading">Live cockpits</span>
          <button id="cockpitsPaletteBtn" class="lc-text-button" type="button" title="Open command palette (Ctrl+K)"><kbd class="lc-kbd">Ctrl+K</kbd></button>
        </div>
        <nav id="cockpitLinks" class="lc-row-list lc-brand-switcher-list" aria-label="Live Cmoniq cockpits"></nav>
      </div>
    </div>
    <span id="dirtyBadge" class="lc-telemetry-tag st-stale badge">unsaved edits</span>
  </div>
  <div class="actions">
    ${viewOnly ? "" : '<button id="saveBtn" class="lc-button lc-button-primary" type="button">Save &amp; Apply</button>'}
    <a id="openFullLink" class="lc-button lc-button-small lc-pane-only" target="_blank" rel="noopener noreferrer">Open full</a>
    <button id="themeToggleBtn" class="lc-theme-toggle" type="button" role="switch" aria-checked="true" aria-label="Switch to light theme" title="Switch between Dark and Light theme">
      <svg class="lc-theme-ico lc-ico-sun" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
        <circle cx="8" cy="8" r="3"></circle>
        <line x1="8" y1="1.5" x2="8" y2="3"></line><line x1="8" y1="13" x2="8" y2="14.5"></line>
        <line x1="1.5" y1="8" x2="3" y2="8"></line><line x1="13" y1="8" x2="14.5" y2="8"></line>
      </svg>
      <span class="lc-theme-track" aria-hidden="true"><span class="lc-theme-thumb"></span></span>
      <svg class="lc-theme-ico lc-ico-moon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12.5 9.8A5.3 5.3 0 0 1 6.2 3.5a5.5 5.5 0 1 0 6.3 6.3Z"></path>
      </svg>
    </button>
    <button id="infoOpenBtn" class="lc-info-trigger lc-pane-hide" type="button" aria-label="Explain rizzstructions studio" aria-haspopup="dialog" aria-expanded="false" aria-controls="infoModalLayer" title="How to read rizzstructions studio">i</button>
  </div>
</header>
${viewOnly ? '<div class="lc-explain-box open view-only-note"><p>View-only: this studio shows the rules and changes nothing.</p></div>' : '<div id="saveErrorBox" class="lc-explain-box bad save-error-box" role="alert" hidden><p><span class="lc-explain-label">Save failed</span><span id="saveErrorText"></span></p><button id="saveErrorDismiss" class="lc-button lc-button-small" type="button">Dismiss</button></div>'}
<nav class="lc-window-tabs tabs" role="tablist" aria-label="Studio sections">
${STUDIO_TABS_HTML}
</nav>
<main id="app"></main>
<footer class="studio-footer lc-pane-hide">
  <details class="lc-disclosure config-path-disclosure">
    <summary>Config path</summary>
    <div class="lc-disclosure-body"><code class="lc-mono config-path-value">${safePath}</code></div>
  </details>
</footer>
<div id="infoModalLayer" class="lc-modal-layer" hidden>
  <div id="infoModalScrim" class="lc-modal-scrim"></div>
  <section id="infoDialog" class="lc-info-dialog" role="dialog" aria-modal="true" aria-labelledby="infoBreadcrumbs" tabindex="-1">
    <header class="lc-info-dialog-head">
      <div class="lc-info-head-left">
        <button id="infoBackBtn" class="lc-button lc-button-small lc-info-back" type="button" hidden>Back</button>
        <nav id="infoBreadcrumbs" class="lc-info-breadcrumbs" aria-label="Guide location"></nav>
      </div>
      <button id="infoCloseBtn" class="lc-button lc-button-small" type="button">Close</button>
    </header>
    <div id="infoDialogBody" class="lc-info-dialog-body"></div>
  </section>
</div>
<dialog id="cockpitsPalette" class="lc-dialog cockpits-dialog" aria-labelledby="cockpitsPaletteTitle">
  <header class="lc-info-dialog-head cockpits-dialog-head">
    <h2 class="lc-info-dialog-title" id="cockpitsPaletteTitle">Command palette</h2>
    <button id="cockpitsPaletteClose" class="lc-button lc-button-small" type="button">Close</button>
  </header>
  <div class="lc-dialog-body cockpits-dialog-body">
    <label class="sr-only" for="cockpitsPaletteSearch">Filter cockpits and quick actions</label>
    <input id="cockpitsPaletteSearch" class="lc-input" type="search" placeholder="Jump to cockpit or run action…" autocomplete="off" />
    <div id="cockpitsPaletteList" class="cockpits-list" aria-label="Cockpits and quick actions"></div>
    <p id="cockpitsPaletteEmpty" class="lc-small-print muted" hidden></p>
  </div>
  <div class="lc-dialog-foot cockpits-dialog-foot">
    <span class="lc-small-print muted"><kbd class="lc-kbd">↑↓</kbd> select · <kbd class="lc-kbd">↵</kbd> run · <kbd class="lc-kbd">Esc</kbd> close</span>
  </div>
</dialog>

<div id="toast" class="lc-toast" hidden></div>

<script>
${studioClientState(csrfToken, viewOnly, readOnlyTabs, options?.cockpits)}
${STUDIO_CLIENT_SCOPE_VALUES}
${STUDIO_TABS_VIEW}
${INSTRUCTION_CARD_VIEW}
${GENERAL_VIEW}
${GOVERNED_VIEW}
${PROMPT_MATRIX_VIEW}
${RIZZDECKS_VIEW}
${STUDIO_CLIENT_SCOPE_CARD}
${STUDIO_CLIENT_DOMAINS}
${STUDIO_CLIENT_TARGETS}
${STUDIO_CLIENT_EVENTS}
${STUDIO_CLIENT_SHELL}
${STUDIO_CLIENT_PALETTE_ACTIONS}
${STUDIO_CLIENT_COCKPITS}
${STUDIO_CLIENT_INFO}
</script>
<script>
${SKILLS_VIEW}
</script>
<script>
${SESSIONS_PANEL_VIEW}
</script>
</body>
</html>`
}
