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

  const matchCounts = [
    (match.repos || []).length ? (match.repos.length + " repos") : "",
    (match.paths || []).length ? (match.paths.length + " paths") : "",
    (match.hosts || []).length ? (match.hosts.length + " hosts") : "",
    (match.keywords || []).length ? (match.keywords.length + " keywords") : "",
    (!isDevelop && (match.commands || []).length) ? (match.commands.length + " commands") : "",
    (!isDevelop && (match.mcpServers || []).length) ? (match.mcpServers.length + " MCP") : "",
  ].filter(Boolean);
  const matchSummary = matchCounts.length ? matchCounts.join(" · ") : "none configured";

  const tone = isDevelop ? "accent" : "open";
  let html = \`
    <div class="lc-card studio-card" data-tone="\${tone}" id="scope-\${kind}">
      <div class="row row-gap">
        <span class="lc-kind-badge is-quiet">\${kind}</span>
        <strong>\${esc(title)}</strong>
        <span class="spacer"></span>
      </div>
      <div class="grid-2 row-gap">
        <div class="lc-field">
          <label class="lc-field-label">Rules file (relative to config dir)</label>
          <input type="text" class="lc-input s-rules" data-scope="\${kind}" data-field="rules" value="\${esc(rules)}" placeholder="targets/\${esc(selectedTarget)}/AGENTS.md" />
        </div>
        <div class="lc-field">
          <label class="lc-field-label">Skills (comma-separated)</label>
          <input type="text" class="lc-input s-skills" data-scope="\${kind}" data-field="skills" value="\${esc(listToCsv(skills))}" />
        </div>
      </div>
      \${isDevelop ? "" : \`
      <div class="lc-field row-gap">
        <label class="lc-field-label">Scope name — the word that names this scope in the command that switches it on</label>
        <input type="text" class="lc-input s-name" data-scope="use" data-field="name" value="\${esc(String(scopeValue(t, "use", "name", "") ?? ""))}" placeholder="e.g. api — then: use \${esc(selectedTarget)} api" />
      </div>\`}
      <div class="skill-pills">
        \${skills.map(s => \`<span class="lc-item-chip is-compact skill-pill" data-scope="\${kind}" data-skill="\${esc(s)}"><span class="lc-item-chip-name">\${esc(s)}</span><button type="button" class="lc-text-button s-move" data-to="\${other}" title="Move to the \${other} scope">→\${other}</button><button type="button" class="lc-text-button s-remove" title="Remove from the \${kind} scope">✕</button></span>\`).join("")}
      </div>
      <details class="lc-disclosure match-fields-fold">
        <summary>Layer 1 Match (\${esc(matchSummary)})</summary>
        <div class="lc-disclosure-body">
          <div class="grid-2">
            <div class="lc-field">
              <label class="lc-field-label">Layer 1 Match — Repos (comma-separated)</label>
              <input type="text" class="lc-input s-repos" data-scope="\${kind}" data-field="repos" value="\${esc(listToCsv(match.repos))}" />
            </div>
            <div class="lc-field">
              <label class="lc-field-label">Layer 1 Match — Paths (comma-separated)</label>
              <input type="text" class="lc-input s-paths" data-scope="\${kind}" data-field="paths" value="\${esc(listToCsv(match.paths))}" />
            </div>
            <div class="lc-field">
              <label class="lc-field-label">Layer 1 Match — Hosts / IPs (comma-separated)</label>
              <input type="text" class="lc-input s-hosts" data-scope="\${kind}" data-field="hosts" value="\${esc(listToCsv(match.hosts))}" />
            </div>
            <div class="lc-field">
              <label class="lc-field-label">Layer 1 Match — Keywords (comma-separated)</label>
              <input type="text" class="lc-input s-keywords" data-scope="\${kind}" data-field="keywords" value="\${esc(listToCsv(match.keywords))}" />
            </div>
            \${isDevelop ? "" : \`
            <div class="lc-field">
              <label class="lc-field-label">Tool-call Match — Commands (comma-separated)</label>
              <input type="text" class="lc-input s-commands" data-scope="use" data-field="commands" value="\${esc(listToCsv(match.commands))}" />
            </div>
            <div class="lc-field">
              <label class="lc-field-label">Tool-call Match — MCP servers (comma-separated)</label>
              <input type="text" class="lc-input s-mcp-servers" data-scope="use" data-field="mcpServers" value="\${esc(listToCsv(match.mcpServers))}" />
            </div>\`}
          </div>
        </div>
      </details>
      <div class="row row-top">
        <strong>Conditional Instructions (\${instructions.length})</strong>
        <span class="lc-small-print">\${isDevelop ? "Active while this project handbook is the one the session works on." : "Active while this usage manual is in the session."}</span>
        <span class="spacer"></span>
        <button type="button" class="lc-button lc-button-small s-add-instruction" data-scope="\${kind}">+ Add Conditional Instruction</button>
      </div>
    </div>
  \`;

  instructions.forEach((c, cidx) => { html += renderInstructionCard(c, cidx, kind); });
  return html;
}
`
