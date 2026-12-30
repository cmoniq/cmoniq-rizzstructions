/**
 * Self-documenting in-app Info Dialog (`lc-info-dialog`) for `rizzstructions studio` (`SRQ-HRN-109`).
 *
 * Implements Cmoniq's v1.4.0 flat-by-ID Flavor Registry with full breadcrumbs starting with
 * `rizzstructions studio`, Left live specimen / Right explanation & clickable Parts split, and
 * two-way `data-part` hover-linking using pure DOM construction (zero `innerHTML`).
 */

export interface StudioInfoFlavorMeta {
  readonly id: string
  readonly project: "rizzstructions studio"
  readonly kind: "section" | "component" | "leaf"
  readonly coreComponent: string
  readonly name: string
  readonly summary: string
  readonly explanation: string
  readonly anchor: string
  readonly children?: readonly string[]
}

export const STUDIO_INFO_FLAVORS: readonly StudioInfoFlavorMeta[] = [
  {
    id: "rizzstructions.studio",
    project: "rizzstructions studio",
    kind: "section",
    coreComponent: "lc-panel",
    name: "Studio Workbench",
    summary: "Authoring and live-inspection studio for reminders, handbooks, craft domains, rizzdecks, and session mixes.",
    explanation:
      "rizzstructions studio organizes every rule that shapes coding-agent sessions into focused tabs. Edit reminders, handbooks, and skills on the left, dry-run triggers against real prompts, inspect what live sessions receive in Live Mix, and save atomically when ready.",
    anchor: "#app",
    children: [
      "rizzstructions.tabs",
      "rizzstructions.handbooks",
      "rizzstructions.rizzdecks",
      "rizzstructions.live-mix",
      "rizzstructions.save-flow",
    ],
  },
  {
    id: "rizzstructions.tabs",
    project: "rizzstructions studio",
    kind: "leaf",
    coreComponent: "lc-window-tabs",
    name: "Studio Sections",
    summary: "Folder-style workspace tabs separating always-on rules, scoped handbooks, skills, and live sessions.",
    explanation:
      "Each folder tab opens one layer of your agent rulebook: General holds always-on reminders, Handbooks & Manuals scopes project/host rules, Craft Domains and Prompt Matrix map guidance to moments, Rizzdecks and Skills hold reusable bundles, and Live Mix tails active sessions.",
    anchor: "#tabGeneral",
  },
  {
    id: "rizzstructions.handbooks",
    project: "rizzstructions studio",
    kind: "leaf",
    coreComponent: "lc-card",
    name: "Handbooks & Craft Domains",
    summary: "Per-target and per-domain rule cards with signal matching and dry-run prompt testing.",
    explanation:
      "Scoped handbooks activate only when a prompt matches their signals (paths, hosts, keywords, or focus abilities). Use the inline dry-run tester to confirm which handbook wins and why before saving changes to targets.json.",
    anchor: "#tabTargets",
  },
  {
    id: "rizzstructions.rizzdecks",
    project: "rizzstructions studio",
    kind: "leaf",
    coreComponent: "lc-row",
    name: "Rizzdecks & Skills",
    summary: "Master-detail editors for modular rule decks, triggers, and skill definitions.",
    explanation:
      "Rizzdecks package tool-owned slices with their own triggers and checks, while Skills list loadable procedure briefs. Selecting an item in the left list opens its editable slices or read-only preview on the right without leaving the tab.",
    anchor: "#tabRizzdecks",
  },
  {
    id: "rizzstructions.live-mix",
    project: "rizzstructions studio",
    kind: "leaf",
    coreComponent: "lc-telemetry-tag",
    name: "Live Session Mix",
    summary: "Real-time inspection of active agent sessions, injected instructions, and adherence marks.",
    explanation:
      "Live Mix streams active sessions from the rizzstructions service so you can verify exactly which reminders, domains, and conditional instructions were delivered to an agent turn — and jump straight to sibling cockpits for deep links.",
    anchor: "#tabSessions",
  },
  {
    id: "rizzstructions.save-flow",
    project: "rizzstructions studio",
    kind: "leaf",
    coreComponent: "lc-button-primary",
    name: "Save, Apply & Cockpits",
    summary: "Atomic CSRF-protected Save & Apply alongside the live Cmoniq cockpit switcher (Ctrl+K).",
    explanation:
      "Edits stay in draft until you click Save & Apply (shown with an amber unsaved badge while dirty; hidden in view-only mode). Saving validates and writes targets.json atomically. Use the top-left brandmark switcher or Ctrl+K to jump across live Cmoniq cockpits.",
    anchor: "#cockpitsAnchor",
  },
]

export const STUDIO_CLIENT_INFO = `
(() => {
  const triggerBtn = document.getElementById("infoOpenBtn");
  const layer = document.getElementById("infoModalLayer");
  const scrim = document.getElementById("infoModalScrim");
  const backBtn = document.getElementById("infoBackBtn");
  const closeBtn = document.getElementById("infoCloseBtn");
  const crumbsNav = document.getElementById("infoBreadcrumbs");
  const body = document.getElementById("infoDialogBody");
  if (!triggerBtn || !layer || !scrim || !backBtn || !closeBtn || !crumbsNav || !body) return;

  const FLAVOR_LIST = ${JSON.stringify(STUDIO_INFO_FLAVORS)};
  const FLAVORS = new Map(FLAVOR_LIST.map((entry) => [entry.id, entry]));

  function mk(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === "class") node.className = String(v);
        else node.setAttribute(k, String(v));
      }
    }
    if (children) {
      for (const child of children) {
        if (child === undefined || child === null || child === false) continue;
        node.append(typeof child === "string" ? document.createTextNode(child) : child);
      }
    }
    return node;
  }

  function tagBadge(label, stateClass) {
    return mk("span", { class: "lc-telemetry-tag " + stateClass }, [
      mk("span", { class: "lc-telemetry-led", "aria-hidden": "true" }),
      label,
    ]);
  }

  const SPECIMENS = {
    "rizzstructions.studio": () =>
      mk("div", { class: "studio-specimen-stack" }, [
        mk("div", { class: "studio-specimen-row", "data-part": "rizzstructions.tabs" }, [
          mk("span", { class: "lc-win-tab active", "aria-selected": "true" }, ["General"]),
          mk("span", { class: "lc-win-tab" }, ["Handbooks"]),
          mk("span", { class: "lc-win-tab" }, ["Live Mix"]),
        ]),
        mk("article", { class: "lc-card is-compact", "data-part": "rizzstructions.handbooks" }, [
          mk("div", { class: "lc-card-head" }, [mk("h4", {}, ["target:my-workspace"]), tagBadge("MATCHED", "st-aligned")]),
          mk("p", { class: "lc-small-print" }, ["Scoped handbook rules & dry-run signal checks"]),
        ]),
        mk("div", { class: "lc-row", "data-part": "rizzstructions.rizzdecks" }, [
          mk("span", { class: "lc-row-main" }, [
            mk("span", { class: "lc-row-name" }, ["Rizzdecks & Skills"]),
            mk("span", { class: "lc-row-detail" }, ["Modular slices, triggers, and loadable procedures"]),
          ]),
        ]),
        mk("div", { class: "studio-specimen-row", "data-part": "rizzstructions.live-mix" }, [
          tagBadge("LIVE MIX", "st-aligned"),
          mk("span", { class: "lc-meta-chip" }, [mk("strong", {}, ["Session"]), mk("span", {}, ["injected rules"])]),
        ]),
        mk("div", { class: "studio-specimen-row", "data-part": "rizzstructions.save-flow" }, [
          mk("span", { class: "lc-button lc-button-small lc-button-primary", tabindex: "-1" }, ["Save & Apply"]),
          tagBadge("unsaved edits", "st-stale"),
        ]),
      ]),
    "rizzstructions.tabs": () =>
      mk("div", { class: "studio-specimen-row" }, [
        mk("span", { class: "lc-win-tab active", "aria-selected": "true" }, ["General"]),
        mk("span", { class: "lc-win-tab" }, ["Handbooks & Manuals"]),
        mk("span", { class: "lc-win-tab" }, ["Craft Domains"]),
        mk("span", { class: "lc-win-tab" }, ["Live Mix"]),
      ]),
    "rizzstructions.handbooks": () =>
      mk("article", { class: "lc-card is-compact" }, [
        mk("div", { class: "lc-card-head" }, [mk("h4", {}, ["domain:web-design"]), tagBadge("ACTIVE", "st-aligned")]),
        mk("p", { class: "lc-small-print" }, ["Triggers on UI layout, CSS tokens, or page templates"]),
      ]),
    "rizzstructions.rizzdecks": () =>
      mk("div", { class: "lc-row-list" }, [
        mk("div", { class: "lc-row" }, [
          mk("span", { class: "lc-row-main" }, [mk("span", { class: "lc-row-name" }, ["rattorney-governance"]), mk("span", { class: "lc-row-detail" }, ["4 slices · compiled"])]),
        ]),
        mk("div", { class: "lc-row" }, [
          mk("span", { class: "lc-row-main" }, [mk("span", { class: "lc-row-name" }, ["reqcoon-requirements"]), mk("span", { class: "lc-row-detail" }, ["3 slices · compiled"])]),
        ]),
      ]),
    "rizzstructions.live-mix": () =>
      mk("div", { class: "studio-specimen-stack" }, [
        mk("div", { class: "studio-specimen-row" }, [tagBadge("CONNECTED", "st-aligned"), mk("span", { class: "lc-meta-chip" }, [mk("strong", {}, ["Focus"]), mk("span", {}, ["3 abilities"])])]),
        mk("div", { class: "lc-explain-box" }, [mk("p", {}, ["Inspect every conditional rule injected into an active session turn."])]),
      ]),
    "rizzstructions.save-flow": () =>
      mk("div", { class: "studio-specimen-row" }, [
        mk("span", { class: "lc-button lc-button-small lc-button-primary", tabindex: "-1" }, ["Save & Apply"]),
        tagBadge("unsaved edits", "st-stale"),
        mk("kbd", { class: "lc-kbd" }, ["Ctrl+K"]),
      ]),
  };

  const MINIS = {
    "rizzstructions.tabs": () => mk("span", { class: "lc-win-tab active" }, ["Tabs"]),
    "rizzstructions.handbooks": () => tagBadge("SCOPED", "st-aligned"),
    "rizzstructions.rizzdecks": () => mk("span", { class: "lc-meta-chip" }, [mk("strong", {}, ["Decks"])]),
    "rizzstructions.live-mix": () => tagBadge("LIVE", "st-aligned"),
    "rizzstructions.save-flow": () => mk("span", { class: "lc-button lc-button-small lc-button-primary" }, ["Save"]),
  };

  let trail = ["rizzstructions.studio"];
  let lastTrigger = triggerBtn;

  function setLinkedHover(partId) {
    for (const n of body.querySelectorAll(".is-linked-hover")) n.classList.remove("is-linked-hover");
    if (!partId) return;
    for (const n of body.querySelectorAll('[data-part="' + partId + '"], [data-drill-id="' + partId + '"]')) {
      n.classList.add("is-linked-hover");
    }
  }

  function render() {
    const active = FLAVORS.get(trail[trail.length - 1] || "rizzstructions.studio") || FLAVORS.get("rizzstructions.studio");
    if (!active) return;
    backBtn.hidden = trail.length <= 1;
    crumbsNav.replaceChildren();
    const rootBtn = mk("button", { class: "lc-info-crumb", type: "button" }, [active.project]);
    rootBtn.addEventListener("click", () => { trail = ["rizzstructions.studio"]; render(); });
    crumbsNav.append(rootBtn);

    trail.forEach((id, idx) => {
      const entry = FLAVORS.get(id);
      if (!entry) return;
      crumbsNav.append(mk("span", { class: "lc-info-crumb-sep", "aria-hidden": "true" }, ["/"]));
      const isCurrent = idx === trail.length - 1;
      const crumb = mk("button", {
        class: isCurrent ? "lc-info-crumb is-current" : "lc-info-crumb",
        type: "button",
        "aria-current": isCurrent ? "page" : undefined,
      }, [entry.name]);
      if (!isCurrent) {
        crumb.addEventListener("click", () => { trail = trail.slice(0, idx + 1); render(); });
      }
      crumbsNav.append(crumb);
    });

    const buildSpec = SPECIMENS[active.id] || SPECIMENS["rizzstructions.studio"];
    const stage = mk("div", { class: "lc-specimen-stage lc-specimen-stage-large" }, [buildSpec()]);
    for (const region of stage.querySelectorAll("[data-part]")) {
      const partId = region.getAttribute("data-part");
      if (!partId || !FLAVORS.has(partId)) continue;
      region.addEventListener("mouseenter", () => setLinkedHover(partId));
      region.addEventListener("mouseleave", () => setLinkedHover(null));
      region.addEventListener("click", (evt) => {
        evt.stopPropagation();
        trail = [...trail, partId];
        render();
      });
    }

    const explain = mk("div", { class: "lc-info-explain-pane" }, [
      mk("div", { class: "lc-info-meta-row" }, [
        mk("span", { class: "lc-specimen-core" }, [active.coreComponent]),
        mk("span", { class: "lc-specimen-anchor" }, [active.anchor]),
      ]),
      mk("p", { class: "lc-info-prose" }, [active.explanation]),
    ]);

    const children = (active.children || []).map((id) => FLAVORS.get(id)).filter(Boolean);
    if (children.length > 0) {
      explain.append(mk("h3", { class: "lc-parts-heading" }, ["Parts inside " + active.name]));
      const list = mk("ul", { class: "lc-parts-list" });
      for (const child of children) {
        const buildMini = MINIS[child.id] || SPECIMENS[child.id];
        const link = mk("button", { class: "lc-part-link", type: "button", "data-drill-id": child.id }, [
          mk("span", { class: "lc-part-mini", "aria-hidden": "true" }, [buildMini ? buildMini() : child.name]),
          mk("span", { class: "lc-part-copy" }, [
            mk("span", { class: "lc-part-head" }, [
              mk("span", { class: "lc-part-name" }, [child.name]),
              mk("span", { class: "lc-specimen-core" }, [child.coreComponent]),
            ]),
            mk("span", { class: "lc-part-role" }, [child.summary]),
          ]),
          mk("span", { class: "lc-part-go", "aria-hidden": "true" }, ["›"]),
        ]);
        link.addEventListener("mouseenter", () => setLinkedHover(child.id));
        link.addEventListener("mouseleave", () => setLinkedHover(null));
        link.addEventListener("focus", () => setLinkedHover(child.id));
        link.addEventListener("blur", () => setLinkedHover(null));
        link.addEventListener("click", () => { trail = [...trail, child.id]; render(); });
        list.append(mk("li", {}, [link]));
      }
      explain.append(list);
    }

    body.replaceChildren(
      mk("div", { class: "lc-info-split" }, [
        mk("div", { class: "lc-info-specimen-pane" }, [
          stage,
          mk("p", { class: "lc-specimen-hint" }, [
            children.length > 0
              ? "Hover or click a part in the preview or list to inspect it."
              : "Live Ligne Claire component rendered with production tokens.",
          ]),
        ]),
        explain,
      ]),
    );
  }

  function close() {
    layer.hidden = true;
    triggerBtn.setAttribute("aria-expanded", "false");
    if (lastTrigger && typeof lastTrigger.focus === "function") lastTrigger.focus();
  }

  function open(flavorId) {
    if (document.activeElement instanceof HTMLElement) lastTrigger = document.activeElement;
    trail = !flavorId || flavorId === "rizzstructions.studio" ? ["rizzstructions.studio"] : ["rizzstructions.studio", flavorId];
    render();
    layer.hidden = false;
    triggerBtn.setAttribute("aria-expanded", "true");
    closeBtn.focus();
  }

  backBtn.addEventListener("click", () => {
    if (trail.length > 1) {
      trail = trail.slice(0, -1);
      render();
    }
  });
  closeBtn.addEventListener("click", close);
  scrim.addEventListener("click", close);
  triggerBtn.addEventListener("click", () => open("rizzstructions.studio"));
  window.addEventListener("keydown", (evt) => {
    if (evt.key === "Escape" && !layer.hidden) {
      evt.preventDefault();
      evt.stopImmediatePropagation();
      close();
    }
  }, true);
})();
`
