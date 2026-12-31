/**
 * The shell of the studio: the drawing of the page, the theme toggle, the save button,
 * and the deep link that opens the editor of a project handbook or a craft domain.
 */
export const STUDIO_CLIENT_SHELL = `const THEME_STORAGE_KEY = "rizzstructions-studio-theme";
const EMBED_PANE_VALUE = "pane";
const NARROW_MASTER_BREAKPOINT_PX = 760;
var detailFocusMode = false;

function isEmbeddedPane() {
  try {
    return new URLSearchParams(window.location.search || "").get("embed") === EMBED_PANE_VALUE;
  } catch {
    return false;
  }
}

function isCompactDetailPane() {
  if (isEmbeddedPane()) return true;
  return typeof window !== "undefined" && typeof window.innerWidth === "number" && window.innerWidth > 0 && window.innerWidth < NARROW_MASTER_BREAKPOINT_PX;
}

function buildFullStudioUrl() {
  try {
    const parsed = new URL(window.location.href);
    parsed.searchParams.delete("embed");
    return parsed.toString();
  } catch {
    return "/";
  }
}

function syncEmbedPaneChrome() {
  if (isEmbeddedPane()) {
    document.documentElement.setAttribute("data-embed", EMBED_PANE_VALUE);
  } else {
    document.documentElement.removeAttribute("data-embed");
  }
  const openFull = document.getElementById("openFullLink");
  if (openFull) openFull.href = buildFullStudioUrl();
}

function readActiveStudioTheme() {
  return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
}

function stripStudioThemeQueryParam() {
  try {
    const parsed = new URL(window.location.href);
    if (!parsed.searchParams.has("theme")) return;
    parsed.searchParams.delete("theme");
    const qs = parsed.searchParams.toString();
    const next = (parsed.pathname || "/") + (qs ? "?" + qs : "") + (parsed.hash || "");
    history.replaceState(null, "", next);
  } catch {
    /* optional history cleanup */
  }
}

function syncStudioCockpitThemeLinks(theme) {
  const nextTheme = theme === "light" ? "light" : "dark";
  if (typeof document.querySelectorAll !== "function") return;
  for (const anchor of document.querySelectorAll("a[data-cockpit-link]")) {
    try {
      const parsed = new URL(anchor.href);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      parsed.searchParams.set("theme", nextTheme);
      anchor.href = parsed.toString();
    } catch {
      /* ignore malformed anchors */
    }
  }
}

function applyStudioTheme(theme) {
  const next = theme === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  const toggle = document.getElementById("themeToggleBtn");
  if (toggle) {
    const isDark = next === "dark";
    toggle.setAttribute("aria-checked", isDark ? "true" : "false");
    toggle.setAttribute("aria-label", isDark ? "Switch to light theme" : "Switch to dark theme");
  }
  syncStudioCockpitThemeLinks(next);
  window.dispatchEvent(new CustomEvent("rizz-theme-change", { detail: { theme: next } }));
}

(function initStudioTheme() {
  let saved = "dark";
  try {
    const queryTheme = new URLSearchParams(window.location.search || "").get("theme");
    if (queryTheme === "light" || queryTheme === "dark") {
      saved = queryTheme;
      try {
        localStorage.setItem(THEME_STORAGE_KEY, queryTheme);
      } catch {
        /* ignore storage failures */
      }
      stripStudioThemeQueryParam();
    } else {
      const stored = localStorage.getItem(THEME_STORAGE_KEY);
      if (stored === "light" || stored === "dark") saved = stored;
    }
  } catch {
    /* ignore storage failures */
  }
  applyStudioTheme(saved);
  syncEmbedPaneChrome();
  document.getElementById("themeToggleBtn")?.addEventListener("click", () => {
    const current = readActiveStudioTheme();
    const next = current === "dark" ? "light" : "dark";
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* ignore storage failures */
    }
    applyStudioTheme(next);
  });
})();

function render() {
  applyTabState();
  document.getElementById("app").innerHTML = studioTabContent();
  bindEvents();
}

bindTabs();

document.getElementById("saveErrorDismiss")?.addEventListener("click", () => {
  clearSaveError();
});

document.getElementById("saveBtn")?.addEventListener("click", async () => {
  clearSaveError();
  try {
    if (window.STUDIO_RIZZDECKS) {
      const deckOut = await window.STUDIO_RIZZDECKS.persist();
      if (!deckOut || !deckOut.ok) {
        showSaveError((deckOut && deckOut.error) || "Rizzdeck save failed.");
        return;
      }
    }
    const res = await fetch("/api/save", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": CSRF },
      body: JSON.stringify({ registry: state.registry, governed: state.governed || [] }),
    });
    const out = await res.json();
    if (!res.ok || !out.ok) {
      showSaveError(out.error || "Save failed.");
      return;
    }
    // The bodies of the skills are files: they are written with the registry, so that the
    // agent reads a whole rule and never half a skill.
    if (window.STUDIO_SKILLS) {
      const skillOut = await window.STUDIO_SKILLS.persist();
      if (!skillOut || !skillOut.ok) {
        showSaveError((skillOut && skillOut.error) || "The skill files could not be written.");
        return;
      }
    }
    clearSaveError();
    dirty = false;
    document.getElementById("dirtyBadge")?.classList.remove("dirty");
    showToast("Saved & reloaded (" + (out.reloaded || []).length + " plugin(s) touched).", "ok");
    await loadState();
  } catch (err) {
    showSaveError(String(err));
  }
});

function replaceStudioHash(key, id) {
  if (!id) return;
  try {
    const search = window.location.search || "";
    history.replaceState(null, "", search + "#" + key + "=" + encodeURIComponent(id));
  } catch {
    // The hash is a convenience: a browser that refuses the history API must not stop the editor.
  }
  syncEmbedPaneChrome();
}

function setHashTarget(id) { replaceStudioHash("target", id); }
function setHashDomain(id) { replaceStudioHash("domain", id); }
function setHashRizzdeck(id) { replaceStudioHash("rizzdeck", id); }
function setHashSkill(id) { replaceStudioHash("skill", id); }

function applyDeepLink() {
  syncEmbedPaneChrome();
  const hash = window.location.hash || "";

  const rizzdeckMatch = /^#rizzdeck=([^&]+)$/.exec(hash);
  if (rizzdeckMatch) {
    const deckId = decodeURIComponent(rizzdeckMatch[1]).trim();
    if (!deckId) return;
    activeTab = "rizzdecks";
    detailFocusMode = isCompactDetailPane();
    if (typeof RIZZDECKS !== "undefined") {
      RIZZDECKS.scopeFilter = "all";
      RIZZDECKS.pendingDeepLink = deckId;
    }
    render();
    if (typeof loadRizzdecks === "function" && typeof RIZZDECKS !== "undefined" && RIZZDECKS.tools === null) {
      void loadRizzdecks(false);
    }
    return;
  }

  const skillMatch = /^#skill=([^&]+)$/.exec(hash);
  if (skillMatch) {
    const skillId = decodeURIComponent(skillMatch[1]).trim();
    if (!skillId) return;
    activeTab = "skills";
    detailFocusMode = isCompactDetailPane();
    if (typeof skillsState !== "undefined") {
      skillsState.selectedId = skillId;
    }
    render();
    if (typeof loadSkills === "function" && typeof skillsState !== "undefined" && !skillsState.loaded) {
      void loadSkills();
    }
    return;
  }

  const sessionMatch = /^#session=([^&]+)$/.exec(hash);
  if (sessionMatch) {
    const raw = decodeURIComponent(sessionMatch[1]).trim();
    if (!raw) return;
    activeTab = "sessions";
    detailFocusMode = false;
    if (window.STUDIO_SESSIONS && typeof window.STUDIO_SESSIONS.request === "function") {
      window.STUDIO_SESSIONS.request(raw);
    }
    render();
    return;
  }

  const domainMatch = /^#domain=([^&]+)$/.exec(hash);
  if (domainMatch) {
    const domainId = decodeURIComponent(domainMatch[1]);
    if (!state.registry.domains || !state.registry.domains[domainId]) return;
    activeTab = "domains";
    selectedDomain = domainId;
    detailFocusMode = false;
    render();
    document.getElementById("domain-editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }

  const match = /^#target=([^&]+)$/.exec(hash);
  if (!match) return;
  const id = decodeURIComponent(match[1]);
  if (!state.registry.targets || !state.registry.targets[id]) return;
  activeTab = "targets";
  selectedTarget = id;
  detailFocusMode = false;
  render();
  document.getElementById("target-editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

window.addEventListener("hashchange", applyDeepLink);

loadState().then(applyDeepLink);
`
