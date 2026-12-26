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
<header>
  <div class="brand">
    <h1>rizzstructions studio</h1>
    <span class="path">${safePath}</span>
    <span id="dirtyBadge" class="badge">unsaved edits</span>
  </div>
  <div class="actions">
    ${viewOnly ? "" : '<button id="saveBtn" class="primary">Save &amp; Apply</button>'}
    ${viewOnly ? "" : '<button id="closeBtn">Close Studio</button>'}
  </div>
</header>
${viewOnly ? '<div class="view-only-note">View-only: this studio shows the rules and changes nothing.</div>' : ""}
<nav class="tabs">
${STUDIO_TABS_HTML}
</nav>
<main id="app"></main>
<div id="toast" class="toast"></div>

<script>
${studioClientState(csrfToken, viewOnly, readOnlyTabs)}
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
