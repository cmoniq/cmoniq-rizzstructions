/**
 * The tab of the skills of the studio, as the browser sees it.
 *
 * The client code lives in a string, because the studio is one page without a build step:
 * the page is written as it is served. The code is plain JavaScript that uses the globals
 * of the page (the state, the helpers of the page), so that the tab of the skills behaves
 * like the other tabs of the studio.
 *
 * The code uses single quotes and no template literals, so that it can live inside the
 * template literal of the page without a single escape.
 */
export const SKILLS_VIEW = `
// The tab of the skills: what the registry says about them and what they contain.
let skillsState = { skills: [], loaded: false, selectedId: null, changed: new Set(), preview: null, example: "" };

function skillScopeKey(scope) {
  return scope.kind + ":" + (scope.owner || "") + ":" + (scope.role || "");
}

function skillScopeLabel(scope) {
  if (scope.kind === "general") return "general";
  if (scope.kind === "target") {
    return "project handbook " + scope.owner + (scope.role === "use" ? " (usage manual)" : " (worked on)");
  }
  return "domain " + scope.owner;
}

function skillScopeOptions(current) {
  const out = [];
  const add = (value, label) => {
    out.push('<option value="' + esc(value) + '"' + (value === current ? " selected" : "") + ">" + esc(label) + "</option>");
  };
  add("general::", "general");
  for (const id of Object.keys(state.registry.targets || {})) {
    add("target:" + id + ":develop", "project handbook " + id + " (worked on)");
    const spec = state.registry.targets[id];
    if (spec.scopes && spec.scopes.use) add("target:" + id + ":use", "project handbook " + id + " (usage manual)");
  }
  for (const id of Object.keys(state.registry.domains || {})) add("domain:" + id + ":", "domain " + id);
  return out.join("");
}

function parseSkillScope(value) {
  const parts = String(value || "general::").split(":");
  return { kind: parts[0] || "general", owner: parts[1] || undefined, role: parts[2] || undefined };
}

// The entry of the registry that describes the skill. It is created when the developer
// touches it: a skill nobody described stays out of the registry.
function skillEntryFor(id) {
  if (!state.registry.skills) state.registry.skills = {};
  if (!state.registry.skills[id]) state.registry.skills[id] = {};
  return state.registry.skills[id];
}

function removeSkillEverywhere(id) {
  const general = state.registry.general;
  if (general && Array.isArray(general.alwaysSkills)) {
    general.alwaysSkills = general.alwaysSkills.filter((s) => s !== id);
  }
  if (general && Array.isArray(general.skills)) {
    general.skills = general.skills.filter((s) => s !== id);
  }
  for (const target of Object.values(state.registry.targets || {})) {
    if (Array.isArray(target.skills)) target.skills = target.skills.filter((s) => s !== id);
    for (const kind of ["develop", "use"]) {
      const scope = target.scopes && target.scopes[kind];
      if (scope && Array.isArray(scope.skills)) scope.skills = scope.skills.filter((s) => s !== id);
    }
  }
  for (const domain of Object.values(state.registry.domains || {})) {
    if (Array.isArray(domain.skills)) domain.skills = domain.skills.filter((s) => s !== id);
  }
}

function addSkillToScope(id, scope) {
  if (scope.kind === "general") {
    if (!state.registry.general) state.registry.general = { alwaysSkills: [], reminders: [] };
    const general = state.registry.general;
    if (!Array.isArray(general.alwaysSkills)) general.alwaysSkills = [];
    if (!general.alwaysSkills.includes(id)) general.alwaysSkills.push(id);
    return;
  }
  if (scope.kind === "target") {
    const target = state.registry.targets[scope.owner];
    if (!target) return;
    if (scope.role === "use") {
      if (!target.scopes) target.scopes = {};
      if (!target.scopes.use) target.scopes.use = {};
      if (!Array.isArray(target.scopes.use.skills)) target.scopes.use.skills = [];
      target.scopes.use.skills.push(id);
      return;
    }
    if (target.scopes && target.scopes.develop) {
      if (!Array.isArray(target.scopes.develop.skills)) target.scopes.develop.skills = [];
      target.scopes.develop.skills.push(id);
      return;
    }
    if (!Array.isArray(target.skills)) target.skills = [];
    target.skills.push(id);
    return;
  }
  const domain = state.registry.domains[scope.owner];
  if (!domain) return;
  if (!Array.isArray(domain.skills)) domain.skills = [];
  domain.skills.push(id);
}

function skillTriggerRow(trigger, index) {
  return '<div class="lc-row skill-trigger-row" data-trigger-index="' + index + '">' +
    '<div class="row row-gap">' +
    "<strong>Trigger " + (index + 1) + "</strong>" +
    '<div class="card-actions"><button type="button" class="lc-button lc-button-small lc-button-danger sk-del-trigger">Remove</button></div></div>' +
    '<div class="grid-2">' +
    '<div class="lc-field"><label class="lc-field-label">Tools (comma-separated)</label><input type="text" class="lc-input t-tools" value="' + esc(listToCsv(trigger.tools || [])) + '" /></div>' +
    '<div class="lc-field"><label class="lc-field-label">Path contains (comma-separated)</label><input type="text" class="lc-input t-paths" value="' + esc(listToCsv(trigger.pathContains || [])) + '" /></div>' +
    '<div class="lc-field"><label class="lc-field-label">Command matches (regex)</label><input type="text" class="lc-input t-command" value="' + esc(trigger.commandMatches || "") + '" /></div>' +
    '<div class="lc-field"><label class="lc-field-label">Prompt matches (regex)</label><input type="text" class="lc-input t-prompt" value="' + esc(trigger.promptMatches || "") + '" /></div>' +
    '<div class="lc-field"><label class="lc-field-label">Reading of a request matches (regex)</label><input type="text" class="lc-input t-request" value="' + esc(trigger.requestMatches || "") + '" /></div>' +
    "</div></div>";
}

function skillFormNote(form, fallback) {
  if (form.source === "registry") return "written in the registry";
  if (form.source === "none") return "missing";
  return fallback;
}

function skillListItem(skill, index, selected) {
  const entry = (state.registry.skills || {})[skill.id] || {};
  const priority = entry.priority || skill.priority || "normal";
  const triggerCount = (entry.triggers || []).length;
  const meta = skillScopeLabel(skill.scope) + " · " + priority + " · " + triggerCount + " trigger" + (triggerCount === 1 ? "" : "s") + " · " + skill.forms.full.tokens + " tok";
  return '<button type="button" class="lc-row skill-list-item" role="option" data-skill-select="' + index + '" aria-selected="' + (selected ? "true" : "false") + '" aria-current="' + (selected ? "true" : "false") + '">' +
    '<span class="lc-row-main">' +
    '<span class="lc-row-name">' + esc(skill.id) + "</span>" +
    '<span class="lc-row-detail">' + esc(meta) + "</span>" +
    "</span></button>";
}

function skillCard(skill, index) {
  const entry = (state.registry.skills || {})[skill.id] || {};
  const triggers = entry.triggers || [];
  const scopeKey = skillScopeKey(skill.scope);
  const also = skill.alsoIn && skill.alsoIn.length
    ? '<span class="lc-small-print">also: ' + esc(skill.alsoIn.map(skillScopeLabel).join(", ")) + "</span>"
    : "";
  const triggersHtml = triggers.length
    ? '<div class="lc-row-list skill-triggers-list">' + triggers.map(skillTriggerRow).join("") + "</div>"
    : '<p class="lc-small-print">No triggers configured.</p>';
  return '<div class="lc-card studio-card skills-detail-card" data-skill-index="' + index + '">' +
    '<div class="row row-gap">' +
    "<strong>" + esc(skill.id) + "</strong>" +
    '<span class="lc-kind-badge is-quiet">' + esc(skillScopeLabel(skill.scope)) + "</span>" +
    (skill.orphan ? '<span class="lc-small-print">no scope names it</span>' : "") + also +
    '<div class="card-actions">' +
    '<label class="lc-field-label">Priority</label>' +
    '<select class="lc-input field-short sk-priority">' +
    ["critical", "high", "normal", "low"].map((p) =>
      '<option value="' + p + '"' + ((entry.priority || "normal") === p ? " selected" : "") + ">" + p + "</option>").join("") +
    "</select></div></div>" +
    '<div class="grid-2 row-gap">' +
    '<div class="lc-field"><label class="lc-field-label">Where the skill belongs</label><select class="lc-input sk-scope">' + skillScopeOptions(scopeKey) + "</select></div>" +
    '<div class="lc-field"><label class="lc-field-label">Description (the nudge falls back to it)</label><input type="text" class="lc-input sk-description" value="' + esc(skill.description) + '" /></div>' +
    '<div class="lc-field"><label class="lc-field-label">Needed when ... (empty: it comes with its scope)</label><input type="text" class="lc-input sk-situation" value="' + esc(entry.situation || "") + '" placeholder="e.g. you fix a bug" /></div>' +
    "</div>" +
    '<div class="row row-gap"><strong>Triggers (' + triggers.length + ")</strong>" +
    '<span class="lc-small-print">the work under which the full skill is needed now</span>' +
    '<div class="card-actions"><button type="button" class="lc-button lc-button-small sk-add-trigger">+ Add Trigger</button></div></div>' +
    triggersHtml +
    '<div class="lc-field row-top"><label class="lc-field-label">Full skill (the body of the file)</label><textarea class="lc-input sk-full">' + esc(skill.forms.full.text) + "</textarea>" +
    '<span class="lc-small-print">' + esc(skill.path || "no file") + " · " + skill.forms.full.tokens + " tokens</span></div>" +
    '<details class="lc-disclosure prompt-forms"><summary>Brief &amp; Nudge forms (' + skill.forms.brief.tokens + " / " + skill.forms.nudge.tokens + ' tokens)</summary>' +
    '<div class="lc-disclosure-body"><div class="grid-2">' +
    '<div class="lc-field"><label class="lc-field-label">Skill brief</label><textarea class="lc-input sk-brief">' + esc(skill.forms.brief.text) + "</textarea>" +
    '<span class="lc-small-print">' + esc(skillFormNote(skill.forms.brief, "falls back to the full skill")) + " · " + skill.forms.brief.tokens + " tokens</span></div>" +
    '<div class="lc-field"><label class="lc-field-label">Skill nudge</label><textarea class="lc-input sk-nudge">' + esc(skill.forms.nudge.text) + "</textarea>" +
    '<span class="lc-small-print">' + esc(skillFormNote(skill.forms.nudge, "falls back to the description")) + " · " + skill.forms.nudge.tokens + " tokens</span></div>" +
    "</div></div></details>" +
    "</div>";
}

function renderSkillsTab() {
  if (!skillsState.loaded) return '<div class="lc-card studio-card lc-small-print">Loading the skills...</div>';
  const preview = skillsState.preview ? skillsStatePreviewText(skillsState.preview) : "";
  let html = '<div class="lc-card studio-card">' +
    '<div class="test-bar-single">' +
    '<div class="lc-field"><label class="lc-field-label">Preview — an example of the work: which skills would load and how often each form would be injected</label>' +
    '<input type="text" class="lc-input" id="skillExample" placeholder="Enter sample prompt..." value="' + esc(skillsState.example) + '" /></div>' +
    '<button type="button" class="lc-button" id="skillPreviewBtn">Preview</button></div>' +
    '<pre id="skillPreviewOut" class="lc-text-well is-wrapped out"' + (preview ? "" : ' style="display:none;"') + ">" + esc(preview) + "</pre></div>";
  if (!skillsState.skills.length) {
    return html + '<div class="lc-card studio-card lc-small-print">No skill yet.</div>';
  }
  let selectedIndex = skillsState.skills.findIndex((s) => s.id === skillsState.selectedId);
  if (selectedIndex < 0) {
    selectedIndex = 0;
    skillsState.selectedId = skillsState.skills[0].id;
  }
  const master = '<section class="lc-panel skills-master">' +
    '<div class="lc-panel-head"><strong>Skills (' + skillsState.skills.length + ')</strong></div>' +
    '<div class="lc-row-list skills-list" role="listbox" aria-label="Skills">' +
    skillsState.skills.map((skill, idx) => skillListItem(skill, idx, idx === selectedIndex)).join("") +
    "</div></section>";
  const detail = '<div class="skills-detail">' + skillCard(skillsState.skills[selectedIndex], selectedIndex) + "</div>";
  return html + '<div class="skills-workbench">' + master + detail + "</div>";
}

function skillsStatePreviewText(preview) {
  let text = "develop: " + (preview.handbooks.join(", ") || "none") +
    " · use: " + (preview.use.join(", ") || "none") +
    " · domains: " + (preview.domains.join(", ") || "none") +
    "\\n" + preview.skills.map((s) =>
      s.id + " (" + skillScopeLabel(s.scope) + ", " + s.priority + ") · " + s.tokens + " tokens").join("\\n");
  if (preview.waiting.length) {
    text += "\\nlisted until needed:\\n" + preview.waiting.map((s) => "  " + s.id + ": when " + s.situation).join("\\n");
  }
  return text;
}

async function loadSkills() {
  const res = await fetch("/api/skills");
  const data = await res.json();
  skillsState.skills = data.skills || [];
  skillsState.loaded = true;
  render();
}

async function runSkillsPreview() {
  const input = document.getElementById("skillExample");
  skillsState.example = input ? input.value : "";
  const res = await fetch("/api/skills/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": CSRF },
    body: JSON.stringify({ registry: state.registry, text: skillsState.example, paths: [] }),
  });
  const out = await res.json();
  const pre = document.getElementById("skillPreviewOut");
  if (!pre) return;
  pre.style.display = "block";
  if (!res.ok) {
    pre.textContent = out.error || "The preview failed.";
    return;
  }
  skillsState.preview = out;
  pre.textContent = skillsStatePreviewText(out);
}

function moveSkill(skill, scope) {
  removeSkillEverywhere(skill.id);
  addSkillToScope(skill.id, scope);
  skill.scope = scope;
  skill.alsoIn = [];
  skillsState.changed.add(skill.id);
  markDirty();
}

function bindSkillsEvents() {
  document.querySelectorAll("[data-skill-select]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.skillSelect);
      const skill = skillsState.skills[idx];
      if (!skill) return;
      skillsState.selectedId = skill.id;
      render();
    });
  });

  document.querySelectorAll("[data-skill-index]").forEach((card) => {
    const index = Number(card.dataset.skillIndex);
    const skill = skillsState.skills[index];
    if (!skill) return;

    card.querySelector(".sk-priority")?.addEventListener("change", (e) => {
      skillEntryFor(skill.id).priority = e.target.value;
      markDirty();
    });

    card.querySelector(".sk-scope")?.addEventListener("change", (e) => {
      moveSkill(skill, parseSkillScope(e.target.value));
      render();
    });

    card.querySelector(".sk-description")?.addEventListener("input", (e) => {
      skill.description = e.target.value;
      skillsState.changed.add(skill.id);
      markDirty();
    });

    card.querySelector(".sk-full")?.addEventListener("input", (e) => {
      skill.forms.full.text = e.target.value;
      skillsState.changed.add(skill.id);
      markDirty();
    });

    card.querySelector(".sk-brief")?.addEventListener("input", (e) => {
      skillEntryFor(skill.id).brief = e.target.value;
      markDirty();
    });

    card.querySelector(".sk-nudge")?.addEventListener("input", (e) => {
      skillEntryFor(skill.id).nudge = e.target.value;
      markDirty();
    });

    card.querySelector(".sk-situation")?.addEventListener("input", (e) => {
      const entry = skillEntryFor(skill.id);
      const value = e.target.value.trim();
      if (value) entry.situation = value; else delete entry.situation;
      markDirty();
    });

    card.querySelector(".sk-add-trigger")?.addEventListener("click", () => {
      const entry = skillEntryFor(skill.id);
      entry.triggers = (entry.triggers || []).concat([{}]);
      markDirty();
      render();
    });

    card.querySelectorAll("[data-trigger-index]").forEach((row) => {
      const tindex = Number(row.dataset.triggerIndex);
      const triggerOf = () => (skillEntryFor(skill.id).triggers || [])[tindex];
      row.querySelector(".t-tools")?.addEventListener("input", (e) => {
        const trigger = triggerOf();
        if (!trigger) return;
        const value = csvToList(e.target.value);
        if (value.length) trigger.tools = value; else delete trigger.tools;
        markDirty();
      });
      row.querySelector(".t-paths")?.addEventListener("input", (e) => {
        const trigger = triggerOf();
        if (!trigger) return;
        const value = csvToList(e.target.value);
        if (value.length) trigger.pathContains = value; else delete trigger.pathContains;
        markDirty();
      });
      row.querySelector(".t-command")?.addEventListener("input", (e) => {
        const trigger = triggerOf();
        if (!trigger) return;
        const value = e.target.value.trim();
        if (value) trigger.commandMatches = value; else delete trigger.commandMatches;
        markDirty();
      });
      row.querySelector(".t-prompt")?.addEventListener("input", (e) => {
        const trigger = triggerOf();
        if (!trigger) return;
        const value = e.target.value.trim();
        if (value) trigger.promptMatches = value; else delete trigger.promptMatches;
        markDirty();
      });
      row.querySelector(".t-request")?.addEventListener("input", (e) => {
        const trigger = triggerOf();
        if (!trigger) return;
        const value = e.target.value.trim();
        if (value) trigger.requestMatches = value; else delete trigger.requestMatches;
        markDirty();
      });
      row.querySelector(".sk-del-trigger")?.addEventListener("click", () => {
        const entry = skillEntryFor(skill.id);
        entry.triggers = (entry.triggers || []).filter((_, i) => i !== tindex);
        markDirty();
        render();
      });
    });
  });

  document.getElementById("skillPreviewBtn")?.addEventListener("click", runSkillsPreview);
  document.getElementById("skillExample")?.addEventListener("input", (e) => {
    skillsState.example = e.target.value;
  });
}

// The files of the skills are written with the registry: the bodies are files, the rest is
// the registry. The studio writes both, so that the agent reads a whole rule.
window.STUDIO_SKILLS = {
  async persist() {
    const files = skillsState.skills
      .filter((skill) => skillsState.changed.has(skill.id))
      .map((skill) => ({
        id: skill.id,
        scope: skill.scope,
        description: skill.description,
        content: skill.forms.full.text,
      }));
    if (!files.length) return { ok: true, written: [] };
    const res = await fetch("/api/skill-files", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": CSRF },
      body: JSON.stringify({ files: files }),
    });
    const out = await res.json();
    if (!res.ok || !out.ok) {
      showToast(out.error || "The skill files could not be written.", "err");
      return out;
    }
    skillsState.changed.clear();
    return out;
  },
};
`
