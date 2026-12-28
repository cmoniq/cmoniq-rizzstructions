/**
 * The tabs of the studio: the list of them and the rules of their switching.
 *
 * The tabs live in their own module because the page of the studio has a budget of lines
 * and the tabs grow with every view that is added. The module holds the list of the tabs
 * once — the page draws the buttons from it and the script switches with it — so that a
 * new tab is one entry and not two places to forget.
 */

/** One tab of the studio. */
export interface StudioTab {
  /** The key the page knows the tab by. */
  readonly key: string
  /** The id of the button of the tab. */
  readonly id: string
  /** The name the button carries. */
  readonly label: string
  /** The name of the function that draws the content of the tab. */
  readonly render: string
}

/** The tabs of the studio, in the order they are shown. */
const STUDIO_TABS: readonly StudioTab[] = [
  { key: "general", id: "tabGeneral", label: "General", render: "renderGeneral" },
  { key: "targets", id: "tabTargets", label: "Handbooks & Manuals", render: "renderTargets" },
  { key: "domains", id: "tabDomains", label: "Craft Domains", render: "renderDomains" },
  { key: "matrix", id: "tabMatrix", label: "Prompt Matrix", render: "renderPromptMatrix" },
  { key: "rizzdecks", id: "tabRizzdecks", label: "Rizzdecks", render: "renderRizzdecks" },
  { key: "skills", id: "tabSkills", label: "Skills", render: "renderSkillsTab" },
  { key: "sessions", id: "tabSessions", label: "Live Mix", render: "renderSessionsTab" },
]

/** The buttons of the tabs, as the browser sees them. */
export const STUDIO_TABS_HTML = STUDIO_TABS.map(
  (tab) =>
    `  <button id="${tab.id}" class="lc-win-tab${tab.key === "general" ? " active" : ""}" type="button" role="tab" aria-selected="${tab.key === "general" ? "true" : "false"}">${tab.label.replace(/&/g, "&amp;")}</button>`,
).join("\n")

/**
 * The rules of the tabs, as the browser sees them.
 *
 * The rules are in the script of the page, so that they reach the functions that draw the
 * content of the tabs and the function that draws the page again.
 */
export const STUDIO_TABS_VIEW = `
const STUDIO_TABS = ${JSON.stringify(STUDIO_TABS)};

/**
 * The content of the tab that is open.
 *
 * The read-only variant of the editing tabs comes from the server: in the view-only
 * studio the tab holds plain text, and the page holds no control to draw.
 */
function studioTabContent() {
  const tab = STUDIO_TABS.find((entry) => entry.key === activeTab) || STUDIO_TABS[0];
  const readOnly = READ_ONLY_TABS[tab.key];
  if (typeof readOnly === "string") return readOnly;
  const draw = window[tab.render];
  return typeof draw === "function" ? draw() : "";
}

/** The button of the open tab is the one that is marked. */
function applyTabState() {
  for (const tab of STUDIO_TABS) {
    const button = document.getElementById(tab.id);
    if (button) {
      const open = activeTab === tab.key;
      button.classList.toggle("active", open);
      button.setAttribute("aria-selected", open ? "true" : "false");
    }
  }
}

/**
 * Every tab opens when its button is clicked.
 *
 * A tab that is left closes its stream: a session that is followed from a tab that is
 * not on the screen would keep a connection open for nothing.
 */
function bindTabs() {
  for (const tab of STUDIO_TABS) {
    document.getElementById(tab.id)?.addEventListener("click", () => {
      if (tab.key !== "sessions" && window.STUDIO_SESSIONS && typeof window.STUDIO_SESSIONS.close === "function") {
        window.STUDIO_SESSIONS.close();
      }
      activeTab = tab.key;
      if (typeof detailFocusMode !== "undefined") detailFocusMode = false;
      render();
    });
  }
}
`
