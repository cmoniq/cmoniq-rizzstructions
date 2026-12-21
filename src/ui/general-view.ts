/**
 * The general tab of the studio, as the browser sees it.
 *
 * The tab holds the prompts that belong to every session: the skills that always load and the
 * reminders that speak in three forms. It lives in its own module because the page would
 * otherwise grow past its budget: the page is one template literal, and the more code it
 * holds, the harder it is to read.
 */
export const GENERAL_VIEW = `
function renderGeneral() {
  const g = state.registry.general;
  const reminders = g.reminders || [];
  // The prompts of the rizzplays come first: the user sees whose words they are before he
  // wonders why he cannot change them.
  let html = renderGovernedPrompts();
  html += \`
    <div class="card">
      <label>Always-loaded skills (comma-separated)</label>
      <input type="text" id="alwaysSkills" value="\${esc(listToCsv(g.alwaysSkills))}" />
    </div>
    <div class="row" style="margin-bottom:10px;">
      <strong>Reminder Sections (\${reminders.length})</strong>
      <span class="muted">Every reminder is a prompt: it speaks in three forms, and the brief form is the long one.</span>
      <span class="spacer"></span>
      <button id="addReminderBtn" class="small">+ Add Reminder</button>
    </div>
  \`;
  reminders.forEach((r, idx) => {
    const dis = r.enabled === false ? "disabled-card" : "";
    const forms = r.forms || {};
    html += \`
      <div class="card \${dis}" data-ridx="\${idx}">
        <div class="row" style="margin-bottom:8px;">
          <label style="display:inline-flex;align-items:center;gap:6px;margin:0;color:var(--text);">
            <input type="checkbox" class="r-enabled" \${r.enabled !== false ? "checked" : ""} />
            Enabled
          </label>
          <input type="text" class="r-title" value="\${esc(r.title)}" placeholder="SECTION TITLE" style="max-width:260px;font-weight:600;" />
          <input type="text" class="r-id" value="\${esc(r.id)}" placeholder="id-slug" style="max-width:180px;font-family:monospace;" />
          <span class="spacer"></span>
          <button class="small r-up" \${idx === 0 ? "disabled" : ""}>↑</button>
          <button class="small r-down" \${idx === reminders.length - 1 ? "disabled" : ""}>↓</button>
          <button class="small danger r-del">Remove</button>
        </div>
        <div class="grid-2">
          <div>
            <label>Full form</label>
            <textarea class="r-full">\${esc(forms.full ?? "")}</textarea>
          </div>
          <div>
            <label>Brief form</label>
            <textarea class="r-brief">\${esc(forms.brief ?? "")}</textarea>
          </div>
          <div>
            <label>Nudge form</label>
            <textarea class="r-nudge">\${esc(forms.nudge ?? "")}</textarea>
          </div>
        </div>
      </div>
    \`;
  });
  return html;
}
`
