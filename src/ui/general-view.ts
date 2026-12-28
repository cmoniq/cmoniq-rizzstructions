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
    <div class="lc-card studio-card">
      <div class="lc-field">
        <label class="lc-field-label">Always-loaded skills (comma-separated)</label>
        <input type="text" class="lc-input" id="alwaysSkills" value="\${esc(listToCsv(g.alwaysSkills))}" />
      </div>
    </div>
    <div class="row row-gap">
      <strong>Reminder Sections (\${reminders.length})</strong>
      <span class="lc-small-print">Every reminder is a prompt: it speaks in three forms, and the brief form is the long one.</span>
      <span class="spacer"></span>
      <button id="addReminderBtn" class="lc-button lc-button-small">+ Add Reminder</button>
    </div>
  \`;
  reminders.forEach((r, idx) => {
    const dis = r.enabled === false ? "is-dimmed" : "";
    const forms = r.forms || {};
    const formCount = ["full", "brief", "nudge"].filter((k) => Boolean((forms[k] || "").trim())).length;
    html += \`
      <div class="lc-card studio-card \${dis}" data-ridx="\${idx}">
        <div class="row row-gap">
          <label class="lc-check-row">
            <input type="checkbox" class="r-enabled" \${r.enabled !== false ? "checked" : ""} />
            Enabled
          </label>
          <input type="text" class="lc-input field-narrow r-title" value="\${esc(r.title)}" placeholder="SECTION TITLE" />
          <input type="text" class="lc-input lc-mono field-id r-id" value="\${esc(r.id)}" placeholder="id-slug" />
          <div class="card-actions">
            <button type="button" class="lc-button lc-button-small r-up" aria-label="Move reminder up" \${idx === 0 ? "disabled" : ""}>↑</button>
            <button type="button" class="lc-button lc-button-small r-down" aria-label="Move reminder down" \${idx === reminders.length - 1 ? "disabled" : ""}>↓</button>
            <button type="button" class="lc-button lc-button-small lc-button-danger r-del">Remove</button>
          </div>
        </div>
        <details class="lc-disclosure prompt-forms">
          <summary>Forms (Full / Brief / Nudge — \${formCount}/3)</summary>
          <div class="lc-disclosure-body">
            <div class="grid-2">
              <div class="lc-field">
                <label class="lc-field-label">Full form</label>
                <textarea class="lc-input r-full">\${esc(forms.full ?? "")}</textarea>
              </div>
              <div class="lc-field">
                <label class="lc-field-label">Brief form</label>
                <textarea class="lc-input r-brief">\${esc(forms.brief ?? "")}</textarea>
              </div>
              <div class="lc-field">
                <label class="lc-field-label">Nudge form</label>
                <textarea class="lc-input r-nudge">\${esc(forms.nudge ?? "")}</textarea>
              </div>
            </div>
          </div>
        </details>
      </div>
    \`;
  });
  return html;
}
`
