/**
 * Pure scope formatting and mutation helpers for the Studio Skills tab.
 *
 * Kept separate from `skills-view.ts` so both files remain well below the 400-line budget.
 */
export const SKILLS_VIEW_SCOPES = `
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
`
