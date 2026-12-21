/**
 * The project handbooks and the usage manuals of the registry, as the browser draws them.
 */
export const STUDIO_CLIENT_TARGETS = `function renderTargets() {
  const targets = state.registry.targets || {};
  const ids = Object.keys(targets);
  let pills = ids.map(id => {
    const col = targets[id].colour || "base";
    const act = id === selectedTarget ? "active" : "";
    return \`<button class="pill \${act}" data-tid="\${esc(id)}"><span class="dot dot-\${esc(col)}"></span>\${esc(id)}</button>\`;
  }).join("");

  let html = \`
    <div class="card">
      <div class="test-bar">
        <div>
          <label>Quick Project handbook Identification Test — Prompt / Text (try "target backend-api", "use docs-site" or "ssh staging.example.com")</label>
          <input type="text" id="testText" placeholder="Enter sample prompt..." />
        </div>
        <div>
          <label>Optional file path</label>
          <input type="text" id="testPath" placeholder="e.g. services/backend-api/pom.xml" />
        </div>
        <button id="runTestBtn">Test</button>
      </div>
      <pre id="testOut" class="out" style="display:none;"></pre>
    </div>
    <div class="pill-bar">
      \${pills}
      <button id="addTargetBtn" class="small">+ New Target</button>
    </div>
  \`;

  if (!selectedTarget || !targets[selectedTarget]) {
    return html + '<div class="card muted">Select or create a project handbook.</div>';
  }
  const t = targets[selectedTarget];
  const extracted = state.signals[selectedTarget];

  html += \`
    <div class="card" id="target-editor">
      <div class="row" style="margin-bottom:10px;">
        <strong style="font-size:15px;">Target: \${esc(selectedTarget)}</strong>
        <span class="spacer"></span>
        <button id="deleteTargetBtn" class="small danger">Delete Target</button>
      </div>
      <div class="grid-2" style="margin-bottom:10px;">
        <div>
          <label>Colour slot</label>
          <select id="tColour">
            \${["info","error","warning","success","accent","base"].map(c => \`<option value="\${c}" \${(t.colour||"base")===c?"selected":""}>\${c}</option>\`).join("")}
          </select>
        </div>
        <div>
          <label>Description (Layer 2 LLM context)</label>
          <textarea id="tDesc">\${esc(t.description ?? "")}</textarea>
        </div>
      </div>
      \${extracted ? \`<div class="muted" style="margin-top:8px;">Auto-extracted + explicit signals: repos=[\${esc((extracted.repos||[]).join(", "))}] · paths=[\${esc((extracted.paths||[]).join(", "))}] · hosts=[\${esc((extracted.hosts||[]).join(", "))}] · keywords=[\${esc((extracted.keywords||[]).join(", "))}]</div>\` : ""}
      <div style="margin-top:12px;">
        <label>Craft domains — the cross-project overlays this project handbook brings along</label>
        <div class="domain-pills">
          \${(t.domains || []).map(d => \`<span class="domain-pill attached">\${esc(d)}<button class="t-domain-detach" data-domain="\${esc(d)}" title="Detach the domain">✕</button></span>\`).join("")}
          <select id="tDomainAttach" style="max-width:220px;">
            <option value="">attach a domain…</option>
            \${domainIds().filter(d => !(t.domains || []).includes(d)).map(d => \`<option value="\${esc(d)}">\${esc(d)}</option>\`).join("")}
          </select>
        </div>
      </div>
    </div>
  \`;

  html += renderScopeSection(t, "develop");
  html += renderScopeSection(t, "use");
  return html;
}
`
