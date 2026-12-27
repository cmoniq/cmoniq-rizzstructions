/**
 * The project handbooks and the usage manuals of the registry, as the browser draws them.
 */
export const STUDIO_CLIENT_TARGETS = `const TARGET_DOT_TONES = { info: "open", error: "bad", warning: "warn", success: "good", accent: "accent", base: "" };

function renderTargets() {
  const targets = state.registry.targets || {};
  const ids = Object.keys(targets);
  let pills = ids.map(id => {
    const tone = TARGET_DOT_TONES[targets[id].colour || "base"] || "";
    const active = id === selectedTarget;
    const dot = tone ? \`<span class="lc-dot" data-tone="\${tone}"></span>\` : '<span class="lc-dot"></span>';
    return \`<button class="lc-choice-pill" aria-pressed="\${active ? "true" : "false"}" data-tid="\${esc(id)}">\${dot}\${esc(id)}</button>\`;
  }).join("");

  let html = \`
    <div class="lc-card studio-card">
      <div class="test-bar">
        <div class="lc-field">
          <label class="lc-field-label">Quick Project handbook Identification Test — Prompt / Text (try "target backend-api", "use docs-site" or "ssh staging.example.com")</label>
          <input type="text" class="lc-input" id="testText" placeholder="Enter sample prompt..." />
        </div>
        <div class="lc-field">
          <label class="lc-field-label">Optional file path</label>
          <input type="text" class="lc-input" id="testPath" placeholder="e.g. services/backend-api/pom.xml" />
        </div>
        <button class="lc-button" id="runTestBtn">Test</button>
      </div>
      <pre id="testOut" class="lc-text-well is-wrapped out" style="display:none;"></pre>
    </div>
    <div class="pill-bar">
      \${pills}
      <button id="addTargetBtn" class="lc-button lc-button-small">+ New Target</button>
    </div>
  \`;

  if (!selectedTarget || !targets[selectedTarget]) {
    return html + '<div class="lc-card studio-card lc-small-print">Select or create a project handbook.</div>';
  }
  const t = targets[selectedTarget];
  const extracted = state.signals[selectedTarget];

  html += \`
    <div class="lc-card studio-card" id="target-editor">
      <div class="row row-gap">
        <strong>Target: \${esc(selectedTarget)}</strong>
        <span class="spacer"></span>
        <button id="deleteTargetBtn" class="lc-button lc-button-small lc-button-danger">Delete Target</button>
      </div>
      <div class="grid-2 row-gap">
        <div class="lc-field">
          <label class="lc-field-label">Colour slot</label>
          <select class="lc-input" id="tColour">
            \${["info","error","warning","success","accent","base"].map(c => \`<option value="\${c}" \${(t.colour||"base")===c?"selected":""}>\${c}</option>\`).join("")}
          </select>
        </div>
        <div class="lc-field">
          <label class="lc-field-label">Description (Layer 2 LLM context)</label>
          <textarea class="lc-input" id="tDesc">\${esc(t.description ?? "")}</textarea>
        </div>
      </div>
      \${extracted ? \`<div class="lc-small-print row-top">Auto-extracted + explicit signals: repos=[\${esc((extracted.repos||[]).join(", "))}] · paths=[\${esc((extracted.paths||[]).join(", "))}] · hosts=[\${esc((extracted.hosts||[]).join(", "))}] · keywords=[\${esc((extracted.keywords||[]).join(", "))}]</div>\` : ""}
      <div class="lc-field row-top">
        <label class="lc-field-label">Craft domains — the cross-project overlays this project handbook brings along</label>
        <div class="domain-pills">
          \${(t.domains || []).map(d => \`<span class="lc-item-chip is-compact" data-tone="good"><span class="lc-item-chip-name">\${esc(d)}</span><button class="lc-text-button t-domain-detach" data-domain="\${esc(d)}" title="Detach the domain">✕</button></span>\`).join("")}
          <select class="lc-input field-select" id="tDomainAttach">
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
