/**
 * The two scopes of a project handbook, as the browser edits them.
 *
 * The develop scope is the project handbook the session works on, the use scope the usage
 * manual it opens. The editor always writes back where it read, so a target that carries no
 * scope keeps the flat form of the legacy registry.
 */
export const STUDIO_CLIENT_SCOPE_VALUES = `/* ------------------------------------------------------------- the two scopes */

// The develop scope of a project handbook: the scoped form when it carries one, the flat form
// of the legacy registry otherwise. The editor always writes back where it read.
function developScopeOf(t) {
  return (t.scopes && t.scopes.develop) ? t.scopes.develop : null;
}

function useScopeOf(t) {
  return (t.scopes && t.scopes.use) ? t.scopes.use : null;
}

function developValue(t, field, fallback) {
  const scoped = developScopeOf(t);
  const value = scoped ? scoped[field] : t[field];
  return value === undefined ? fallback : value;
}

function setDevelopValue(t, field, value) {
  const scoped = developScopeOf(t);
  if (scoped) { scoped[field] = value; return; }
  t[field] = value;
}

function useValue(t, field, fallback) {
  const scoped = useScopeOf(t);
  if (!scoped) return fallback;
  return scoped[field] === undefined ? fallback : scoped[field];
}

function setUseValue(t, field, value) {
  if (!t.scopes) t.scopes = {};
  if (!t.scopes.use) t.scopes.use = {};
  t.scopes.use[field] = value;
}

function scopeValue(t, kind, field, fallback) {
  return kind === "develop" ? developValue(t, field, fallback) : useValue(t, field, fallback);
}

function setScopeValue(t, kind, field, value) {
  if (kind === "develop") setDevelopValue(t, field, value);
  else setUseValue(t, field, value);
}
`
export const STUDIO_CLIENT_SCOPE_CARD = `function renderScopeSection(t, kind) {
  const isDevelop = kind === "develop";
  const other = isDevelop ? "use" : "develop";
  const title = isDevelop ? "Project handbook (work ON — max 1 per session)" : "Usage manual (N per session)";
  const rules = String(scopeValue(t, kind, "rules", "") ?? "");
  const skills = scopeValue(t, kind, "skills", []) || [];
  const match = scopeValue(t, kind, "match", {}) || {};
  const instructions = scopeValue(t, kind, "conditionalInstructions", []) || [];

  let html = \`
    <div class="card scope-card \${kind}" id="scope-\${kind}">
      <div class="row" style="margin-bottom:10px;">
        <span class="scope-tag \${kind}">\${kind}</span>
        <strong style="font-size:15px;">\${esc(title)}</strong>
        <span class="spacer"></span>
      </div>
      <div class="grid-2" style="margin-bottom:10px;">
        <div>
          <label>Rules file (relative to config dir)</label>
          <input type="text" class="s-rules" data-scope="\${kind}" data-field="rules" value="\${esc(rules)}" placeholder="targets/\${esc(selectedTarget)}/AGENTS.md" />
        </div>
        <div>
          <label>Skills (comma-separated)</label>
          <input type="text" class="s-skills" data-scope="\${kind}" data-field="skills" value="\${esc(listToCsv(skills))}" />
        </div>
      </div>
      \${isDevelop ? "" : \`
      <div style="margin-bottom:10px;">
        <label>Scope name — the word that names this scope in the command that switches it on</label>
        <input type="text" class="s-name" data-scope="use" data-field="name" value="\${esc(String(scopeValue(t, "use", "name", "") ?? ""))}" placeholder="e.g. api — then: use \${esc(selectedTarget)} api" />
      </div>\`}
      <div class="skill-pills">
        \${skills.map(s => \`<span class="skill-pill" data-scope="\${kind}" data-skill="\${esc(s)}">\${esc(s)}<button class="s-move" data-to="\${other}" title="Move to the \${other} scope">→\${other}</button><button class="s-remove" title="Remove from the \${kind} scope">✕</button></span>\`).join("")}
      </div>
      <div class="grid-2" style="margin-top:10px;">
        <div>
          <label>Layer 1 Match — Repos (comma-separated)</label>
          <input type="text" class="s-repos" data-scope="\${kind}" data-field="repos" value="\${esc(listToCsv(match.repos))}" />
        </div>
        <div>
          <label>Layer 1 Match — Paths (comma-separated)</label>
          <input type="text" class="s-paths" data-scope="\${kind}" data-field="paths" value="\${esc(listToCsv(match.paths))}" />
        </div>
        <div>
          <label>Layer 1 Match — Hosts / IPs (comma-separated)</label>
          <input type="text" class="s-hosts" data-scope="\${kind}" data-field="hosts" value="\${esc(listToCsv(match.hosts))}" />
        </div>
        <div>
          <label>Layer 1 Match — Keywords (comma-separated)</label>
          <input type="text" class="s-keywords" data-scope="\${kind}" data-field="keywords" value="\${esc(listToCsv(match.keywords))}" />
        </div>
        \${isDevelop ? "" : \`
        <div>
          <label>Tool-call Match — Commands (comma-separated)</label>
          <input type="text" class="s-commands" data-scope="use" data-field="commands" value="\${esc(listToCsv(match.commands))}" />
        </div>
        <div>
          <label>Tool-call Match — MCP servers (comma-separated)</label>
          <input type="text" class="s-mcp-servers" data-scope="use" data-field="mcpServers" value="\${esc(listToCsv(match.mcpServers))}" />
        </div>\`}
      </div>
      <div class="row" style="margin:12px 0 0;">
        <strong>Conditional Instructions (\${instructions.length})</strong>
        <span class="muted">\${isDevelop ? "Active while this project handbook is the one the session works on." : "Active while this usage manual is in the session."}</span>
        <span class="spacer"></span>
        <button class="small s-add-instruction" data-scope="\${kind}">+ Add Conditional Instruction</button>
      </div>
    </div>
  \`;

  instructions.forEach((c, cidx) => { html += renderInstructionCard(c, cidx, kind); });
  return html;
}
`
