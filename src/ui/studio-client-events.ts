/**
 * The events of the studio: what every control of the open tab does.
 */
export const STUDIO_CLIENT_EVENTS = `function bindEvents() {
  // The view-only studio shows the editing tabs as plain text: there is nothing to bind
  // there. The tab of the live context mix only reads, so it stays interactive.
  if (VIEW_ONLY && activeTab !== "sessions") return;
  if (activeTab === "general") {
    const g = state.registry.general;
    document.getElementById("alwaysSkills")?.addEventListener("input", e => { g.alwaysSkills = csvToList(e.target.value); markDirty(); });
    document.getElementById("addReminderBtn")?.addEventListener("click", () => {
      g.reminders.push({ id: "new-reminder-" + (g.reminders.length + 1), title: "NEW REMINDER", enabled: true, forms: { full: "" } });
      markDirty(); render();
    });
    document.querySelectorAll("[data-ridx]").forEach(card => {
      const idx = Number(card.dataset.ridx);
      const r = g.reminders[idx];
      const forms = r.forms || (r.forms = { full: "" });
      card.querySelector(".r-enabled").addEventListener("change", e => { r.enabled = e.target.checked; markDirty(); render(); });
      card.querySelector(".r-title").addEventListener("input", e => { r.title = e.target.value; markDirty(); });
      card.querySelector(".r-id").addEventListener("input", e => { r.id = e.target.value; markDirty(); });
      card.querySelector(".r-full").addEventListener("input", e => { forms.full = e.target.value; markDirty(); });
      card.querySelector(".r-brief").addEventListener("input", e => { forms.brief = e.target.value; markDirty(); });
      card.querySelector(".r-nudge").addEventListener("input", e => { forms.nudge = e.target.value; markDirty(); });
      card.querySelector(".r-up").addEventListener("click", () => { if (idx > 0) { [g.reminders[idx-1], g.reminders[idx]] = [g.reminders[idx], g.reminders[idx-1]]; markDirty(); render(); } });
      card.querySelector(".r-down").addEventListener("click", () => { if (idx < g.reminders.length - 1) { [g.reminders[idx+1], g.reminders[idx]] = [g.reminders[idx], g.reminders[idx+1]]; markDirty(); render(); } });
      card.querySelector(".r-del").addEventListener("click", () => { g.reminders.splice(idx, 1); markDirty(); render(); });
    });
  } else if (activeTab === "domains") {
    document.querySelectorAll("[data-did]").forEach(btn => {
      btn.addEventListener("click", () => { selectedDomain = btn.dataset.did; setHashDomain(selectedDomain); render(); });
    });
    document.getElementById("addDomainBtn")?.addEventListener("click", () => {
      const name = prompt("New craft domain id (lowercase letters, digits, hyphens):");
      if (!name) return;
      const id = name.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
      if (!id || state.registry.domains[id]) return showToast("Invalid or duplicate domain id.", "err");
      state.registry.domains[id] = { description: "", rules: "domains/" + id + "/AGENTS.md", skills: [], match: { keywords: [] }, conditionalInstructions: [] };
      selectedDomain = id; markDirty(); render();
    });
    const d = selectedDomain && state.registry.domains[selectedDomain];
    if (!d) return;
    document.getElementById("deleteDomainBtn")?.addEventListener("click", () => {
      if (!confirm('Delete craft domain "' + selectedDomain + '"?')) return;
      delete state.registry.domains[selectedDomain];
      for (const t of Object.values(state.registry.targets || {})) {
        if (Array.isArray(t.domains)) t.domains = t.domains.filter(x => x !== selectedDomain);
      }
      selectedDomain = domainIds()[0] || null;
      markDirty(); render();
    });
    document.getElementById("dDesc").addEventListener("input", e => { d.description = e.target.value; markDirty(); });
    document.getElementById("dRules").addEventListener("input", e => { d.rules = e.target.value; markDirty(); });
    document.getElementById("dSkills").addEventListener("input", e => { d.skills = csvToList(e.target.value); markDirty(); });
    document.getElementById("dKeywords").addEventListener("input", e => {
      const m = Object.assign({}, d.match || {});
      m.keywords = csvToList(e.target.value);
      d.match = m;
      markDirty();
    });

    // A domain is carried by a project handbook: the project handbook brings it along when it is worked on.
    document.getElementById("dCarrierAttach")?.addEventListener("change", e => {
      const id = e.target.value;
      if (!id) return;
      const t = state.registry.targets[id];
      if (!t) return;
      const list = Array.isArray(t.domains) ? t.domains.slice() : [];
      if (!list.includes(selectedDomain)) list.push(selectedDomain);
      t.domains = list;
      markDirty(); render();
    });
    document.querySelectorAll(".d-carrier-detach").forEach(btn => {
      btn.addEventListener("click", () => {
        const t = state.registry.targets[btn.dataset.target];
        if (!t || !Array.isArray(t.domains)) return;
        t.domains = t.domains.filter(x => x !== selectedDomain);
        markDirty(); render();
      });
    });

    document.querySelector(".d-add-instruction")?.addEventListener("click", () => {
      const instructions = (d.conditionalInstructions || []).slice();
      instructions.push({ id: "instruction-" + (instructions.length + 1), label: selectedDomain + " reminder", enabled: true, on: "context", priority: "normal", trigger: { when: {}, followUpAction: "" }, forms: { full: "" } });
      d.conditionalInstructions = instructions;
      markDirty(); render();
    });

    document.querySelectorAll('[data-cscope="domain"]').forEach(card => {
      const idx = Number(card.dataset.cidx);
      const c = (d.conditionalInstructions || [])[idx];
      if (!c) return;
      bindInstructionCard(card, c, render);
      card.querySelector(".c-del").addEventListener("click", () => {
        const instructions = (d.conditionalInstructions || []).slice();
        instructions.splice(idx, 1);
        d.conditionalInstructions = instructions;
        markDirty(); render();
      });
    });
  } else if (activeTab === "targets") {
    document.querySelectorAll("[data-tid]").forEach(btn => {
      btn.addEventListener("click", () => { selectedTarget = btn.dataset.tid; setHashTarget(selectedTarget); render(); });
    });
    document.getElementById("addTargetBtn")?.addEventListener("click", () => {
      const name = prompt("New project handbook id (lowercase letters, digits, hyphens):");
      if (!name) return;
      const id = name.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
      if (!id || state.registry.targets[id]) return showToast("Invalid or duplicate target id.", "err");
      state.registry.targets[id] = { colour: "base", description: "", rules: "targets/" + id + "/AGENTS.md", match: { repos: [], paths: [], hosts: [], keywords: [] }, skills: [], conditionalInstructions: [] };
      selectedTarget = id; markDirty(); render();
    });
    document.getElementById("runTestBtn")?.addEventListener("click", async () => {
      const text = document.getElementById("testText").value;
      const p = document.getElementById("testPath").value.trim();
      const res = await fetch("/api/test-target", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": CSRF },
        body: JSON.stringify({ registry: state.registry, text, paths: p ? [p] : [] }),
      });
      const out = await res.json();
      const pre = document.getElementById("testOut");
      pre.style.display = "block";
      const develop = (out.handbooks || []).map(h => h.id + " (" + h.role + " \u00b7 " + (h.reasons || []).join(", ") + ")").join(", ") || "none";
      const notJoined = (out.competitors || []).map(c => c.id + " (score " + Number(c.score).toFixed(2) + " \u00b7 " + (c.reasons || []).join(", ") + " \u00b7 " + c.why + ")").join(", ");
      const used = (out.useTargets || []).map(u => u.name ? u.id + "/" + u.name : u.id).join(", ") || "none";
      const unnamed = (out.unnamedUse || []).length ? "\\nnot reached (the scope carries a name): " + out.unnamedUse.join(", ") : "";
      const domains = (out.domains || []).map(d => d.id + " (" + d.source + ")").join(", ") || "none";
      pre.textContent = "develop: " + develop + "\\n" + (notJoined ? "not joined: " + notJoined + "\\n" : "") + "use: " + used + unnamed + "\\ndomains: " + domains + "\\n\\n" + JSON.stringify(out, null, 2);
    });
    const t = selectedTarget && state.registry.targets[selectedTarget];
    if (!t) return;
    document.getElementById("deleteTargetBtn")?.addEventListener("click", () => {
      if (!confirm('Delete project handbook "' + selectedTarget + '"?')) return;
      delete state.registry.targets[selectedTarget];
      selectedTarget = Object.keys(state.registry.targets)[0] || null;
      markDirty(); render();
    });
    document.getElementById("tColour").addEventListener("change", e => { t.colour = e.target.value; markDirty(); render(); });
    document.getElementById("tDesc").addEventListener("input", e => { t.description = e.target.value; markDirty(); });

    // The domains the project handbook carries along: the overlay crosses the projects, the project handbook names it.
    document.getElementById("tDomainAttach")?.addEventListener("change", e => {
      const id = e.target.value;
      if (!id) return;
      const list = Array.isArray(t.domains) ? t.domains.slice() : [];
      if (!list.includes(id)) list.push(id);
      t.domains = list;
      markDirty(); render();
    });
    document.querySelectorAll(".t-domain-detach").forEach(btn => {
      btn.addEventListener("click", () => {
        t.domains = (Array.isArray(t.domains) ? t.domains : []).filter(x => x !== btn.dataset.domain);
        markDirty(); render();
      });
    });

    // The fields of the two scopes: each writes back where it was read.
    document.querySelectorAll("[data-scope][data-field]").forEach(el => {
      const kind = el.dataset.scope;
      const field = el.dataset.field;
      el.addEventListener("input", () => {
        if (field === "rules") {
          setScopeValue(t, kind, "rules", el.value);
        } else if (field === "name") {
          setScopeValue(t, kind, "name", el.value.trim());
        } else if (field === "skills") {
          setScopeValue(t, kind, "skills", csvToList(el.value));
        } else {
          const match = Object.assign({}, scopeValue(t, kind, "match", {}) || {});
          match[field] = csvToList(el.value);
          setScopeValue(t, kind, "match", match);
        }
        markDirty();
      });
    });

    // A skill moves between the scopes and leaves a scope when it is removed.
    document.querySelectorAll(".skill-pill").forEach(pill => {
      const kind = pill.dataset.scope;
      const skill = pill.dataset.skill;
      pill.querySelector(".s-remove")?.addEventListener("click", () => {
        setScopeValue(t, kind, "skills", (scopeValue(t, kind, "skills", []) || []).filter(s => s !== skill));
        markDirty(); render();
      });
      pill.querySelector(".s-move")?.addEventListener("click", () => {
        const to = pill.dataset.to;
        setScopeValue(t, kind, "skills", (scopeValue(t, kind, "skills", []) || []).filter(s => s !== skill));
        const target = scopeValue(t, to, "skills", []) || [];
        if (!target.includes(skill)) setScopeValue(t, to, "skills", [...target, skill]);
        markDirty(); render();
      });
    });

    document.querySelectorAll(".s-add-instruction").forEach(btn => {
      btn.addEventListener("click", () => {
        const kind = btn.dataset.scope;
        const instructions = (scopeValue(t, kind, "conditionalInstructions", []) || []).slice();
        instructions.push({ id: "instruction-" + (instructions.length + 1), label: selectedTarget + " reminder", enabled: true, on: "context", priority: "normal", trigger: { when: {}, followUpAction: "" }, forms: { full: "" } });
        setScopeValue(t, kind, "conditionalInstructions", instructions);
        markDirty(); render();
      });
    });

    document.querySelectorAll('[data-cscope="develop"], [data-cscope="use"]').forEach(card => {
      const kind = card.dataset.cscope;
      const idx = Number(card.dataset.cidx);
      const c = (scopeValue(t, kind, "conditionalInstructions", []) || [])[idx];
      if (!c) return;
      bindInstructionCard(card, c, render);
      card.querySelector(".c-del").addEventListener("click", () => {
        const instructions = (scopeValue(t, kind, "conditionalInstructions", []) || []).slice();
        instructions.splice(idx, 1);
        setScopeValue(t, kind, "conditionalInstructions", instructions);
        markDirty(); render();
      });
    });
  } else if (activeTab === "rizzdecks") {
    if (typeof bindRizzdecksEvents === "function") bindRizzdecksEvents();
  } else if (activeTab === "sessions") {
    // The tab of the sessions lives in its own script: the studio watches the injections of
    // the machine and draws them as the circles of a session.
    if (typeof bindSessionsEvents === "function") bindSessionsEvents();
  } else {
    // The tab of the skills lives in its own script: the studio manages the skills of the
    // registry, their three forms, their priority and their triggers.
    if (typeof bindSkillsEvents === "function") bindSkillsEvents();
    if (typeof loadSkills === "function" && !skillsState.loaded) loadSkills();
  }
}
`
