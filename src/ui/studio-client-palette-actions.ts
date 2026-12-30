/**
 * Quick-action collector and row builder for Rizzstructions Studio's unified `Ctrl+K` Command Palette.
 */
export const STUDIO_CLIENT_PALETTE_ACTIONS = `
function collectStudioPaletteActions() {
  const actions = [];
  const themeToggle = document.getElementById("themeToggleBtn");
  if (themeToggle) {
    const isLight = document.documentElement.getAttribute("data-theme") === "light";
    actions.push({
      kind: "action",
      label: isLight ? "Switch to Dark theme" : "Switch to Light theme",
      detail: "Theme · persists across cockpits",
      keywords: "theme light dark mode toggle appearance",
      run: () => themeToggle.click(),
    });
  }
  for (const tab of document.querySelectorAll("nav.tabs button.lc-win-tab")) {
    if (tab.hidden || tab.disabled) continue;
    const title = (tab.textContent || "").trim();
    if (!title) continue;
    actions.push({
      kind: "action",
      label: "Tab: " + title,
      detail: "Studio · switch active tab",
      keywords: ("tab view " + title + " " + (tab.dataset.tab || "")).toLowerCase(),
      run: () => tab.click(),
    });
  }
  const saveBtn = document.getElementById("saveBtn");
  if (saveBtn && !saveBtn.hidden && !saveBtn.disabled) {
    actions.push({
      kind: "action",
      label: "Save & Apply",
      detail: "Action · write registry and reload plugins",
      keywords: "save apply write reload registry",
      run: () => saveBtn.click(),
    });
  }
  const isPane = document.documentElement.getAttribute("data-embed") === "pane";
  if (!isPane) {
    const infoBtn = document.getElementById("infoOpenBtn");
    if (infoBtn && !infoBtn.disabled) {
      actions.push({
        kind: "action",
        label: "Open UI guide",
        detail: "Help · inspect studio sections and tools",
        keywords: "help guide info docs documentation",
        run: () => infoBtn.click(),
      });
    }
  } else {
    const fullAnchor = document.getElementById("openFullLink");
    if (fullAnchor && fullAnchor.href) {
      actions.push({
        kind: "action",
        label: "Open full window",
        detail: "Pane · open in full browser tab",
        keywords: "open full window tab pane popout",
        run: () => window.open(fullAnchor.href, "_blank", "noopener,noreferrer"),
      });
    }
  }
  return actions;
}

function buildStudioPaletteActionRow(act, active, onInvoke) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = active ? "lc-row cockpits-row selected" : "lc-row cockpits-row";
  if (active) btn.setAttribute("aria-current", "true");
  const body = document.createElement("span");
  body.className = "lc-row-main cockpits-row-body";
  const name = document.createElement("span");
  name.className = "lc-row-name cockpits-row-name";
  name.textContent = act.label;
  const detail = document.createElement("span");
  detail.className = "lc-row-detail muted";
  detail.textContent = act.detail;
  body.appendChild(name);
  body.appendChild(detail);
  btn.appendChild(body);
  btn.addEventListener("click", () => onInvoke(act));
  return btn;
}
`
