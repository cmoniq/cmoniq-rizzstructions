/**
 * The craft domains of the registry, as the browser draws them.
 *
 * A craft domain crosses the projects: the rules and the skills that several project handbooks
 * share. It never takes the place of the project handbook a session works on — a domain joins it.
 */
export const STUDIO_CLIENT_DOMAINS = `/* ------------------------------------------------------------- the domains */

// A craft domain crosses the projects: rules and skills that several project handbooks share. It never takes
// the place of the project handbook a session works on — a domain joins it.
function renderDomains() {
  const domains = state.registry.domains || {};
  let pills = domainIds().map(id => {
    const active = id === selectedDomain;
    return \`<button class="lc-choice-pill" aria-pressed="\${active ? "true" : "false"}" data-did="\${esc(id)}">\${esc(id)}</button>\`;
  }).join("");

  let html = \`
    <div class="lc-card studio-card lc-small-print">
      A craft domain crosses the projects: the rules and the skills that several project handbooks share. It never
      takes the place of the project handbook a session works on — a domain joins it.
    </div>
    <div class="pill-bar">
      \${pills}
      <button id="addDomainBtn" class="lc-button lc-button-small">+ New Domain</button>
    </div>
  \`;

  if (!selectedDomain || !domains[selectedDomain]) {
    return html + '<div class="lc-card studio-card lc-small-print">Select or create a domain.</div>';
  }

  const d = domains[selectedDomain];
  const skills = d.skills || [];
  const match = d.match || {};
  const instructions = d.conditionalInstructions || [];
  const targetIds = Object.keys(state.registry.targets || {});
  const carriers = targetIds.filter(id => ((state.registry.targets[id].domains) || []).includes(selectedDomain));

  html += \`
    <div class="lc-card studio-card" id="domain-editor">
      <div class="row row-gap">
        <span class="lc-kind-badge is-quiet">domain</span>
        <strong>\${esc(selectedDomain)}</strong>
        <span class="spacer"></span>
        <button id="deleteDomainBtn" class="lc-button lc-button-small lc-button-danger">Delete Domain</button>
      </div>
      <div class="lc-field row-gap">
        <label class="lc-field-label">Description (Layer 2 LLM context)</label>
        <textarea class="lc-input" id="dDesc">\${esc(d.description ?? "")}</textarea>
      </div>
      <div class="grid-2 row-gap">
        <div class="lc-field">
          <label class="lc-field-label">Rules file (relative to config dir)</label>
          <input type="text" class="lc-input" id="dRules" value="\${esc(d.rules ?? "")}" placeholder="domains/\${esc(selectedDomain)}/AGENTS.md" />
        </div>
        <div class="lc-field">
          <label class="lc-field-label">Skills (comma-separated)</label>
          <input type="text" class="lc-input" id="dSkills" value="\${esc(listToCsv(skills))}" />
        </div>
      </div>
      <div class="lc-field row-gap">
        <label class="lc-field-label">Carried by the project handbooks (\${carriers.length})</label>
        <div class="domain-pills">
          \${carriers.map(id => \`<span class="lc-item-chip is-compact" data-tone="good"><span class="lc-item-chip-name">\${esc(id)}</span><button type="button" class="lc-text-button d-carrier-detach" data-target="\${esc(id)}" title="Detach the domain from the project handbook">✕</button></span>\`).join("")}
          <select class="lc-input field-select" id="dCarrierAttach">
            <option value="">attach to a project handbook…</option>
            \${targetIds.filter(id => !carriers.includes(id)).map(id => \`<option value="\${esc(id)}">\${esc(id)}</option>\`).join("")}
          </select>
        </div>
      </div>
      <details class="lc-disclosure match-fields-fold">
        <summary>Layer 1 Match (\${(match.keywords || []).length ? (match.keywords.length + " keywords") : "none configured"})</summary>
        <div class="lc-disclosure-body">
          <div class="lc-field">
            <label class="lc-field-label">Layer 1 Match — Keywords (comma-separated)</label>
            <input type="text" class="lc-input" id="dKeywords" value="\${esc(listToCsv(match.keywords))}" placeholder="the phrases that mean this craft belongs here" />
          </div>
        </div>
      </details>
      <div class="row row-top">
        <strong>Conditional Instructions (\${instructions.length})</strong>
        <span class="lc-small-print">Active while the domain is on the session.</span>
        <span class="spacer"></span>
        <button class="lc-button lc-button-small d-add-instruction">+ Add Conditional Instruction</button>
      </div>
    </div>
  \`;

  instructions.forEach((c, cidx) => { html += renderInstructionCard(c, cidx, "domain"); });
  return html;
}
`
