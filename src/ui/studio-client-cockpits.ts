/**
 * Live-probed top-bar `Cockpits` switcher and `Ctrl+K` quick-jump palette for Rizzstructions Studio.
 *
 * Auto-expands when sibling UIs come online and shrinks to hidden when none are running.
 * Navigates in the same tab (2B); Ctrl/middle-click opens a new tab natively.
 */
export const STUDIO_CLIENT_COCKPITS = `(function initStudioCockpits() {
  const menuBtn = document.getElementById("cockpitsMenuBtn");
  const countEl = document.getElementById("cockpitsCount");
  const popoverEl = document.getElementById("cockpitsPopover");
  const listEl = document.getElementById("cockpitLinks");
  const openPaletteBtn = document.getElementById("cockpitsPaletteBtn");
  const dialogEl = document.getElementById("cockpitsPalette");
  const searchEl = document.getElementById("cockpitsPaletteSearch");
  const paletteListEl = document.getElementById("cockpitsPaletteList");
  const paletteEmptyEl = document.getElementById("cockpitsPaletteEmpty");
  const closePaletteBtn = document.getElementById("cockpitsPaletteClose");
  if (!menuBtn || !countEl || !popoverEl || !listEl || !dialogEl || !searchEl || !paletteListEl || !paletteEmptyEl) return;

  let available = [];
  let entries = [];
  let selectedIdx = 0;
  let previousFocus = null;

  function safeHttpHref(rawUrl) {
    try {
      const parsed = new URL(String(rawUrl || "").trim());
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
      if (typeof isEmbeddedPane === "function" && isEmbeddedPane() && !parsed.searchParams.has("embed")) {
        parsed.searchParams.set("embed", "pane");
      }
      const theme = typeof readActiveStudioTheme === "function"
        ? readActiveStudioTheme()
        : (document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark");
      parsed.searchParams.set("theme", theme);
      if (parsed.pathname === "") parsed.pathname = "/";
      return parsed.toString();
    } catch {
      return null;
    }
  }

  function formatHost(rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      const path = parsed.pathname === "/" ? "" : parsed.pathname;
      return parsed.host + path;
    } catch {
      return String(rawUrl || "");
    }
  }

  const SIBLING_BRAND_SLUGS = [
    "tracehound-pro",
    "rizzstructions",
    "benchhound",
    "converseal",
    "tracehound",
    "rattorney",
    "reqcoon",
    "wotter",
  ];

  function resolveSiblingBrandSlug(tool, label) {
    const rawTool = String(tool || "").trim().toLowerCase();
    const key = rawTool + " " + String(label || "").trim().toLowerCase();
    if (rawTool === "tracehound-ui" || rawTool === "tracehound-pro" || key.includes("tracehound pro")) {
      return "tracehound-pro";
    }
    for (const slug of SIBLING_BRAND_SLUGS) {
      if (rawTool === slug || key.includes(slug)) return slug;
    }
    return null;
  }

  function makeRow(item, active) {
    const href = safeHttpHref(item.url);
    if (!href) return null;
    const label = item.label || item.tool;
    const a = document.createElement("a");
    a.className = active ? "lc-row cockpits-row selected" : "lc-row cockpits-row";
    a.href = href;
    a.setAttribute("data-cockpit-link", "1");
    if (active) a.setAttribute("aria-current", "true");
    const body = document.createElement("span");
    body.className = "lc-row-main cockpits-row-body";
    const slug = resolveSiblingBrandSlug(item.tool, label);
    if (slug) {
      const brandWrap = document.createElement("span");
      brandWrap.className = "lc-brand-switcher-row-brand";
      const lockup = document.createElement("span");
      lockup.className = "lc-brand-lockup";
      const darkImg = document.createElement("img");
      darkImg.className = "lc-brand-lockup-img is-dark";
      darkImg.src = "/brands/lockup-" + slug + "-dark.svg";
      darkImg.alt = label;
      darkImg.height = 24;
      const lightImg = document.createElement("img");
      lightImg.className = "lc-brand-lockup-img is-light";
      lightImg.src = "/brands/lockup-" + slug + "-light.svg";
      lightImg.alt = label;
      lightImg.height = 24;
      let fellBack = false;
      const fallbackToText = () => {
        if (fellBack) return;
        fellBack = true;
        const fallbackName = document.createElement("span");
        fallbackName.className = "lc-row-name cockpits-row-name";
        fallbackName.textContent = label;
        brandWrap.replaceWith(fallbackName);
      };
      darkImg.addEventListener("error", fallbackToText);
      lightImg.addEventListener("error", fallbackToText);
      lockup.appendChild(darkImg);
      lockup.appendChild(lightImg);
      brandWrap.appendChild(lockup);
      body.appendChild(brandWrap);
    } else {
      const name = document.createElement("span");
      name.className = "lc-row-name cockpits-row-name";
      name.textContent = label;
      body.appendChild(name);
    }
    const host = document.createElement("span");
    host.className = "lc-row-detail muted";
    host.textContent = formatHost(item.url);
    body.appendChild(host);
    const dot = document.createElement("span");
    dot.className = "lc-dot dot dot-success";
    dot.setAttribute("data-tone", "good");
    dot.setAttribute("aria-hidden", "true");
    a.appendChild(body);
    a.appendChild(dot);
    return a;
  }

  function closePopover() {
    popoverEl.hidden = true;
    menuBtn.setAttribute("aria-expanded", "false");
  }

  function closePalette() {
    if (dialogEl.open) dialogEl.close();
    if (previousFocus && typeof previousFocus.focus === "function") {
      previousFocus.focus();
      previousFocus = null;
    }
  }

  function renderPopover() {
    listEl.replaceChildren();
    const hasSiblings = available.length > 0;
    menuBtn.disabled = !hasSiblings;
    if (hasSiblings) {
      menuBtn.title = "Switch live Cmoniq cockpit (Ctrl+K)";
      menuBtn.setAttribute("aria-label", "Rizzstructions studio — switch live Cmoniq cockpit");
    } else {
      menuBtn.removeAttribute("title");
      menuBtn.removeAttribute("aria-label");
    }
    countEl.textContent = String(available.length);
    countEl.hidden = !hasSiblings;
    if (!hasSiblings) {
      closePopover();
      return;
    }
    for (const item of available) {
      const row = makeRow(item, false);
      if (row) listEl.appendChild(row);
    }
  }

  function renderPalette() {
    const q = searchEl.value.trim().toLowerCase();
    const matchedCockpits = q
      ? available.filter((item) =>
          String(item.label || "").toLowerCase().includes(q) ||
          String(item.tool || "").toLowerCase().includes(q) ||
          String(item.url || "").toLowerCase().includes(q),
        )
      : available.slice();
    const matchedActions = (typeof collectStudioPaletteActions === "function" ? collectStudioPaletteActions() : []).filter((act) =>
      !q || act.label.toLowerCase().includes(q) || act.detail.toLowerCase().includes(q) || act.keywords.includes(q),
    );
    entries = [...matchedCockpits.map((item) => ({ kind: "cockpit", item })), ...matchedActions];
    if (selectedIdx >= entries.length) selectedIdx = Math.max(0, entries.length - 1);
    paletteListEl.replaceChildren();
    paletteEmptyEl.hidden = entries.length > 0;
    if (entries.length === 0) {
      paletteEmptyEl.textContent = q
        ? 'No cockpit or action matches "' + searchEl.value.trim() + '".'
        : "No cockpits or actions available.";
      return;
    }
    let idx = 0;
    if (matchedCockpits.length > 0) {
      const group = document.createElement("div");
      group.className = "cockpits-group";
      const lbl = document.createElement("p");
      lbl.className = "lc-group-label";
      lbl.textContent = "Live cockpits";
      const nav = document.createElement("nav");
      nav.className = "lc-row-list";
      nav.setAttribute("aria-label", "Live cockpits");
      for (const item of matchedCockpits) {
        const row = makeRow(item, idx === selectedIdx);
        if (row) nav.appendChild(row);
        idx += 1;
      }
      group.appendChild(lbl);
      group.appendChild(nav);
      paletteListEl.appendChild(group);
    }
    if (matchedActions.length > 0) {
      const group = document.createElement("div");
      group.className = "cockpits-group";
      const lbl = document.createElement("p");
      lbl.className = "lc-group-label";
      lbl.textContent = "Quick actions";
      const list = document.createElement("div");
      list.className = "lc-row-list";
      for (const act of matchedActions) {
        list.appendChild(buildStudioPaletteActionRow(act, idx === selectedIdx, (chosen) => {
          closePalette();
          chosen.run();
        }));
        idx += 1;
      }
      group.appendChild(lbl);
      group.appendChild(list);
      paletteListEl.appendChild(group);
    }
    paletteListEl.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }

  async function refreshCockpits(force) {
    try {
      const res = await fetch(force ? "/api/cockpits?refresh=1" : "/api/cockpits", { cache: "no-store" });
      if (!res.ok) return;
      const payload = await res.json();
      available = Array.isArray(payload.available) ? payload.available : [];
      renderPopover();
      if (dialogEl.open) renderPalette();
    } catch {
      /* fail open */
    }
  }

  function openPalette() {
    closePopover();
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    searchEl.value = "";
    selectedIdx = 0;
    renderPalette();
    if (!dialogEl.open) dialogEl.showModal();
    searchEl.focus();
    void refreshCockpits(true);
  }

  menuBtn.addEventListener("click", (evt) => {
    if (menuBtn.disabled) return;
    evt.stopPropagation();
    const opening = popoverEl.hidden;
    popoverEl.hidden = !opening;
    menuBtn.setAttribute("aria-expanded", opening ? "true" : "false");
    if (opening) void refreshCockpits(true);
  });

  openPaletteBtn?.addEventListener("click", () => openPalette());
  closePaletteBtn?.addEventListener("click", () => closePalette());
  dialogEl.addEventListener("cancel", (evt) => {
    evt.preventDefault();
    closePalette();
  });
  dialogEl.addEventListener("click", (evt) => {
    if (evt.target === dialogEl) closePalette();
  });

  searchEl.addEventListener("input", () => {
    selectedIdx = 0;
    renderPalette();
  });
  searchEl.addEventListener("keydown", (evt) => {
    if (evt.key === "ArrowDown") {
      evt.preventDefault();
      if (entries.length > 0) {
        selectedIdx = (selectedIdx + 1) % entries.length;
        renderPalette();
      }
    } else if (evt.key === "ArrowUp") {
      evt.preventDefault();
      if (entries.length > 0) {
        selectedIdx = (selectedIdx - 1 + entries.length) % entries.length;
        renderPalette();
      }
    } else if (evt.key === "Enter") {
      const chosen = entries[selectedIdx];
      if (!chosen) return;
      evt.preventDefault();
      if (chosen.kind === "action") {
        closePalette();
        chosen.run();
        return;
      }
      const href = safeHttpHref(chosen.item.url);
      // ajax-reload-allow: cross-tool-navigation — jumps to a sibling Cmoniq cockpit on another origin/port
      if (href) window.location.assign(href);
    }
  });

  document.addEventListener("click", (evt) => {
    if (!popoverEl.hidden && !popoverEl.contains(evt.target)) closePopover();
  });
  window.addEventListener("keydown", (evt) => {
    if ((evt.ctrlKey || evt.metaKey) && !evt.altKey && evt.key.toLowerCase() === "k") {
      evt.preventDefault();
      if (dialogEl.open) closePalette();
      else openPalette();
      return;
    }
    if (evt.key === "Escape" && !popoverEl.hidden) {
      evt.preventDefault();
      closePopover();
      menuBtn.focus();
    }
  });
  window.addEventListener("focus", () => void refreshCockpits(true));
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void refreshCockpits(true);
  });

  void refreshCockpits(false);
})();
`
