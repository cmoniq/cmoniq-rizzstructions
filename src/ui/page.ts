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
}

export function renderStudioHtml(
  csrfToken: string,
  configPath: string,
  options?: StudioPageOptions,
): string {
  const safePath = configPath.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  const viewOnly = options?.viewOnly === true
  // The read-only tabs are rendered on the server: a control that cannot be used is
  // still a control.
  const readOnlyTabs = viewOnly
    ? readOnlyTabsScript(options?.registry ?? {}, options?.skills ?? [])
    : "{}"
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>rizzstructions studio</title>
<style>
${STUDIO_STYLES}
</style>
</head>
<body class="${viewOnly ? "view-only" : ""}">
<header class="lc-top-bar">
  <div class="brand">
    <h1 class="lc-bar-name">rizzstructions studio</h1>
    <span class="lc-bar-path">${safePath}</span>
    <span id="dirtyBadge" class="lc-telemetry-tag st-stale badge">unsaved edits</span>
  </div>
  <div class="actions">
    <div class="cockpits-anchor">
      <button id="cockpitsMenuBtn" class="lc-button lc-button-small" type="button" aria-expanded="false" aria-controls="cockpitsPopover" hidden>
        Cockpits <span id="cockpitsCount" class="lc-count cockpits-count" hidden>0</span>
      </button>
      <div id="cockpitsPopover" class="lc-popover cockpits-popover" hidden>
        <div class="cockpits-popover-head">
          <span class="lc-group-label mix-heading">Live cockpits</span>
          <button id="cockpitsPaletteBtn" class="lc-button lc-button-small" type="button" title="Open quick-jump palette (Ctrl+K)"><kbd class="lc-kbd">Ctrl+K</kbd></button>
        </div>
        <nav id="cockpitLinks" class="lc-row-list cockpits-list" aria-label="Live Cmoniq cockpits"></nav>
      </div>
    </div>
    ${viewOnly ? "" : '<button id="saveBtn" class="lc-button lc-button-primary">Save &amp; Apply</button>'}
    ${viewOnly ? "" : '<button id="closeBtn" class="lc-button">Close Studio</button>'}
  </div>
</header>
${viewOnly ? '<div class="lc-explain-box open view-only-note"><p>View-only: this studio shows the rules and changes nothing.</p></div>' : ""}
<nav class="lc-window-tabs tabs">
${STUDIO_TABS_HTML}
</nav>
<main id="app"></main>
<dialog id="cockpitsPalette" class="lc-dialog cockpits-dialog" aria-labelledby="cockpitsPaletteTitle">
  <header class="lc-panel-head cockpits-dialog-head">
    <h2 id="cockpitsPaletteTitle">Jump to cockpit</h2>
    <button id="cockpitsPaletteClose" class="lc-button lc-button-small" type="button">Close</button>
  </header>
  <div class="lc-dialog-body cockpits-dialog-body">
    <label class="sr-only" for="cockpitsPaletteSearch">Filter live cockpits</label>
    <input id="cockpitsPaletteSearch" class="lc-input" type="text" placeholder="Filter live cockpits…" autocomplete="off" />
    <nav id="cockpitsPaletteList" class="lc-row-list cockpits-list" aria-label="Filtered live cockpits"></nav>
    <p id="cockpitsPaletteEmpty" class="lc-small-print muted" hidden></p>
  </div>
  <div class="lc-dialog-foot cockpits-dialog-foot">
    <span class="lc-small-print muted"><kbd class="lc-kbd">↑↓</kbd> select · <kbd class="lc-kbd">↵</kbd> open in tab · <kbd class="lc-kbd">Esc</kbd> close</span>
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
${STUDIO_CLIENT_COCKPITS}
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
