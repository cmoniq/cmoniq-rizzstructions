/**
 * The shell of the studio: the drawing of the page, the two buttons of the header and the deep
 * link that opens the editor of a project handbook or a craft domain.
 */
export const STUDIO_CLIENT_SHELL = `function render() {
  applyTabState();
  document.getElementById("app").innerHTML = studioTabContent();
  bindEvents();
}

bindTabs();

document.getElementById("saveBtn")?.addEventListener("click", async () => {
  try {
    const res = await fetch("/api/save", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": CSRF },
      body: JSON.stringify({ registry: state.registry, governed: state.governed || [] }),
    });
    const out = await res.json();
    if (!res.ok || !out.ok) return showToast(out.error || "Save failed", "err");
    // The bodies of the skills are files: they are written with the registry, so that the
    // agent reads a whole rule and never half a skill.
    if (window.STUDIO_SKILLS) await window.STUDIO_SKILLS.persist();
    dirty = false;
    document.getElementById("dirtyBadge").classList.remove("dirty");
    showToast("Saved & reloaded (" + (out.reloaded || []).length + " plugin(s) touched).", "ok");
    await loadState();
  } catch (err) {
    showToast(String(err), "err");
  }
});

document.getElementById("closeBtn")?.addEventListener("click", async () => {
  await fetch("/api/shutdown", { method: "POST", headers: { "X-CSRF-Token": CSRF } }).catch(() => {});
  showToast("Studio server stopped. You can close this tab.", "ok");
});

// The deep links of sibling cockpits: "#target=<id>" opens the editor of that project handbook,
// "#domain=<id>" opens the editor of that domain, and "#session=<id>" opens Live Context Mix
// focused on that session (optionally "#session=<program>|<id>").
function setHashTarget(id) {
  if (!id) return;
  try {
    history.replaceState(null, "", "#target=" + encodeURIComponent(id));
  } catch {
    // The hash is a convenience: a browser that refuses the history API must not stop the editor.
  }
}

function setHashDomain(id) {
  if (!id) return;
  try {
    history.replaceState(null, "", "#domain=" + encodeURIComponent(id));
  } catch {
    // The hash is a convenience: a browser that refuses the history API must not stop the editor.
  }
}

function applyDeepLink() {
  const hash = window.location.hash || "";

  const sessionMatch = /^#session=([^&]+)$/.exec(hash);
  if (sessionMatch) {
    const raw = decodeURIComponent(sessionMatch[1]).trim();
    if (!raw) return;
    activeTab = "sessions";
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
  render();
  document.getElementById("target-editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

window.addEventListener("hashchange", applyDeepLink);

loadState().then(applyDeepLink);
`
