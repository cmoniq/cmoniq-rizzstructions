# Rizzstructions UI — Structural Design

## 1. Primary user jobs
- **Job 1 (primary):** Inspect and edit agent playbooks (general reminders, project handbooks & usage manuals, craft domains, conditional triggers, and skills) with explicit dirty state, dry-run prompt testing, and one atomic `Save & Apply` action.
- **Job 2 (secondary):** Inspect and edit **rizzdecks** (slices, triggers, conditions, verified pairings, and compiled skill/rizzplay preview) in a dedicated workbench view, plus inspect live session context mixes or browse safely in `view-only` mode.

## 2. Screen archetype
- **Archetype:** `A4 — Rule / Config Workbench` (`05_documentation/06_design/screen-archetypes.md`), `Operate` mode.
- **Why:** Rizzstructions manages structured instruction registries and rizzdecks where unsaved edits must stay unmistakable, read-only vs. editable modes must never blur, and each configuration concern belongs in a shallow top-level tab.

## 3. Screen anatomy & primary flow
- **Top bar (sticky):** Left = `.lc-brand-switcher` wrapping the theme-reactive `rizzstructions` lockup + `studio` qualifier (clickable live cockpits switcher with chevron/count and `Ctrl+K` when siblings are live, static brandmark when `0` are live) + explicit `unsaved edits` dirty badge (moving raw `targets.json` path into Tier 3 / tooltip). Right (max 3–4 controls) = single primary `Save & Apply` action (omitted in `view-only` mode), canonical `.lc-theme-toggle` sun-moon switch, and reserved `i` guide trigger (planned for a later pass). No browser-side `Close Studio` shutdown control.
- **Primary canvas / workbench:** Shallow non-sticky `lc-window-tabs` separating concise authoring modes (`General`, `Handbooks & Manuals`, `Craft Domains`, `Prompt Matrix`, `Rizzdecks`, `Skills`, `Live Mix`).
  - *Rule tabs (`General`, `Handbooks & Manuals`, `Craft Domains`):* Compact scannable rule summaries with folded `FULL` / `BRIEF` / `NUDGE` prompt editors and `Layer 1 Match` fields (mirroring `view-only` calm density) plus inline dry-run prompt matching.
  - *Dedicated `Rizzdecks` workbench (Stage 2 Diverge — **Option A**, judged 2026-12-28):* Two-pane master-detail (`All`/`Tools`/`Shared` scope rocker + grouped left deck list of tool and shared rizzdecks with delivery counts | right `lc-panel` inspector with four inner `lc-window-tabs`: `Slices & Triggers`, `Conditions`, `Pairings`, and `Compiled Preview`). Chosen over a 3-column IDE split (Option B) and a top pill strip with permanent 50/50 split (Option C) to stay visually unified with the `Skills` master-detail tab, keep 21+ decks scannable without crowded horizontal strips, and compose 100% from already-judged `lc-*` primitives. Edits flow through explicit dirty state and atomic `Save & Apply`, while `view-only` mode renders zero edit controls.
  - *`Skills` tab:* Master-detail list or folded `lc-disclosure` rows (never an unfolded multi-screen markdown stack).
  - *`Prompt Matrix` & `Live Mix`:* Responsive wrapping matrix table (`0px` horizontal overflow at `1280px`) and live session prompt/timeline visualizer.
- **Detail / action surface:** Inline selected-item editor panes for handbooks, domains, rizzdecks, and skills; inline dry-run match readout; single top-bar `Save & Apply` commit trigger.
- **Primary flow (`<= 2` interactions):** Select a tab and target/rizzdeck/skill (1 click) → edit rule or run dry-run test and click `Save & Apply` (2nd click).

## 4. Disclosure budget
- **Always visible (Tier 1):** Top-bar dirty state & `Save & Apply` (editable mode only), active tab, item titles, enabled/priority cues, and primary test/save triggers.
- **On-demand pane / drawer (Tier 2):** Selected handbook, craft domain, rizzdeck, or skill editor pane; live `Cockpits` popover; dry-run prompt match breakdown.
- **Folded in place (Tier 3):** `FULL` / `BRIEF` / `NUDGE` form textareas when scanning rule lists, `Layer 1 Match` regex/path/host/IP inputs, raw `targets.json` filesystem path, and verified pairing diagnostics (`lc-disclosure`).
- **Modal only (Tier 4):** `Ctrl+K` cockpit quick-jump palette (`lc-dialog`), destructive delete confirmation, and reserved `lc-info-dialog` (`i` guide, deferred to a later pass). Never stack modals.

## 5. Cardinality & edge states
- **Empty (`0` reminders / `0` skills / `0` live sessions):** Calm empty state with `+ Add Reminder` or clear setup hint; `Live Mix` renders an explicit empty state rather than blank empty canvases.
- **Typical load:** 5 general reminders, 8–12 project handbooks & usage manuals, 8 craft domains, 10–15 rizzdecks, and 20–40 skills.
- **Dense (`50+` skills / `100+` matrix rows) / long text:** Master-detail selection or folded rows bound page height (eliminating the `46,369px` expanded `Skills` stack and nested cards); long regex conditions and file paths wrap cleanly (`overflow-wrap: anywhere`) with `0px` horizontal overflow at `1280px` and `375px`. At `375px`, tab controls meet `>= 44px` touch height and card action buttons (`↑`, `↓`, `Remove`) stay grouped on one row.
- **Offline / error / read-only:** `view-only` mode renders an explicit read-only banner, strips all edit/save controls from markup, and refuses mutating routes server-side; save/validation failures surface in an `lc-explain-box` (`role="alert"`); `Live Mix` falls back cleanly to local session history files when the background service is offline.

## 6. Anti-goals & flavor overrides
- **Explicit anti-goals:**
  - Never silently auto-save configuration edits without explicit `Save & Apply`.
  - No browser-side server shutdown (`Close Studio` button removed to match `reqcoon`).
  - Zero edit controls rendered in `view-only` mode.
  - Never leave `Rizzdecks` as a read-only summary stub — rizzdecks require a real dedicated inspect-and-edit workbench.
  - Never unfold all skill markdown files in one vertical stack, nest bordered cards inside cards, or display `Cockpits 0` when zero sibling cockpits are running.
- **Flavor / visual overrides:** Core Ligne Claire (`tokens.css`, `core.css`, `components.css`) plus `rizzstructions.svg` brand mark and domain colour slots for project handbooks and craft domains.
