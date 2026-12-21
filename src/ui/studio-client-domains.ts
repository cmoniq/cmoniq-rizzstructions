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
    const act = id === selectedDomain ? "active" : "";
    return \`<button class="pill \${act}" data-did="\${esc(id)}">\${esc(id)}</button>\`;
  }).join("");

  let html = \`
    <div class="card muted">
      A craft domain crosses the projects: the rules and the skills that several project handbooks share. It never
      takes the place of the project handbook a session works on — a domain joins it.
    </div>
    <div class="pill-bar">
      \${pills}
      <button id="addDomainBtn" class="small">+ New Domain</button>
    </div>
  \`;

  if (!selectedDomain || !domains[selectedDomain]) {
    return html + '<div class="card muted">Select or create a domain.</div>';
  }

  const d = domains[selectedDomain];
  const skills = d.skills || [];
  const match = d.match || {};
  const instructions = d.conditionalInstructions || [];
  const targetIds = Object.keys(state.registry.targets || {});
  const carriers = targetIds.filter(id => ((state.registry.targets[id].domains) || []).includes(selectedDomain));

  html += \`
    <div class="card" id="domain-editor">
      <div class="row" style="margin-bottom:10px;">
        <span class="scope-tag domain">domain</span>
        <strong style="font-size:15px;">\${esc(selectedDomain)}</strong>
        <span class="spacer"></span>
        <button id="deleteDomainBtn" class="small danger">Delete Domain</button>
      </div>
      <div style="margin-bottom:10px;">
        <label>Description (Layer 2 LLM context)</label>
        <textarea id="dDesc">\${esc(d.description ?? "")}</textarea>
      </div>
      <div class="grid-2" style="margin-bottom:10px;">
        <div>
          <label>Rules file (relative to config dir)</label>
          <input type="text" id="dRules" value="\${esc(d.rules ?? "")}" placeholder="domains/\${esc(selectedDomain)}/AGENTS.md" />
        </div>
        <div>
          <label>Skills (comma-separated)</label>
          <input type="text" id="dSkills" value="\${esc(listToCsv(skills))}" />
        </div>
      </div>
      <div class="grid-2" style="margin-bottom:10px;">
        <div>
          <label>Layer 1 Match — Keywords (comma-separated)</label>
          <input type="text" id="dKeywords" value="\${esc(listToCsv(match.keywords))}" placeholder="the phrases that mean this craft belongs here" />
        </div>
        <div>
          <label>Carried by the project handbooks (\${carriers.length})</label>
          <div class="domain-pills">
            \${carriers.map(id => \`<span class="domain-pill attached">\${esc(id)}<button class="d-carrier-detach" data-target="\${esc(id)}" title="Detach the domain from the project handbook">✕</button></span>\`).join("")}
            <select id="dCarrierAttach" style="max-width:220px;">
              <option value="">attach to a project handbook…</option>
              \${targetIds.filter(id => !carriers.includes(id)).map(id => \`<option value="\${esc(id)}">\${esc(id)}</option>\`).join("")}
            </select>
          </div>
        </div>
      </div>
      <div class="row" style="margin:12px 0 0;">
        <strong>Conditional Instructions (\${instructions.length})</strong>
        <span class="muted">Active while the domain is on the session.</span>
        <span class="spacer"></span>
        <button class="small d-add-instruction">+ Add Conditional Instruction</button>
      </div>
    </div>
  \`;

  instructions.forEach((c, cidx) => { html += renderInstructionCard(c, cidx, "domain"); });
  return html;
}
`
