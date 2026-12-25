/**
 * The matrix of the prompts of the registry, as the browser sees it.
 *
 * The matrix is generated from the registry: one row per prompt, with the condition that
 * opens its window, the action the agent takes afterwards, the moment the window closes and
 * the text that travels with it. Every prompt class is in it — the reminders, the
 * conditional instructions and the rule files of the scopes.
 */
export const PROMPT_MATRIX_VIEW = `
/** Every prompt of the registry, with the place it lives in. */
function collectPrompts() {
  const rows = [];
  const general = state.registry.general || {};
  for (const reminder of general.reminders || []) {
    rows.push({ scope: "general reminder", id: reminder.id, forms: reminder.forms, trigger: null, until: null });
  }
  for (const instruction of general.conditionalInstructions || []) {
    rows.push({ scope: "general", id: instruction.id, forms: instruction.forms, trigger: instruction.trigger, until: instruction.until });
  }
  for (const [id, target] of Object.entries(state.registry.targets || {})) {
    const scopes = target.scopes || {};
    for (const kind of ["develop", "use"]) {
      const scope = scopes[kind] || {};
      const place = kind === "develop" ? "project handbook of " + id : "usage manual of " + id;
      if (scope.rules) rows.push({ scope: place, id: scope.rules, forms: {}, trigger: null, until: "scope-end" });
      for (const instruction of scope.conditionalInstructions || []) {
        rows.push({ scope: place, id: instruction.id, forms: instruction.forms, trigger: instruction.trigger, until: instruction.until });
      }
    }
    for (const instruction of target.conditionalInstructions || []) {
      rows.push({ scope: id, id: instruction.id, forms: instruction.forms, trigger: instruction.trigger, until: instruction.until });
    }
  }
  for (const [id, domain] of Object.entries(state.registry.domains || {})) {
    const place = "craft domain " + id;
    if (domain.rules) rows.push({ scope: place, id: domain.rules, forms: {}, trigger: null, until: "scope-end" });
    for (const instruction of domain.conditionalInstructions || []) {
      rows.push({ scope: place, id: instruction.id, forms: instruction.forms, trigger: instruction.trigger, until: instruction.until });
    }
  }
  return rows;
}

/** The condition of a window, in words. */
function conditionText(when) {
  const parts = [];
  if (!when) return "always";
  if (when.tools) parts.push("tools: " + when.tools.join(", "));
  if (when.pathContains) parts.push("paths: " + when.pathContains.join(", "));
  if (when.commandMatches) parts.push("command: " + when.commandMatches);
  if (when.promptMatches) parts.push("prompt: " + when.promptMatches);
  if (when.requestMatches) parts.push("reading: " + when.requestMatches);
  if (when.contractPhases) parts.push("phases: " + when.contractPhases.join(", "));
  return parts.length ? parts.join(" · ") : "always";
}

/** The conditions of a window, in words: the first one and the ones beside it. */
function triggerConditionsText(trigger) {
  if (!trigger) return "always";
  return [trigger.when, ...(trigger.any || [])]
    .map((condition) => conditionText(condition))
    .filter((text) => text.length > 0)
    .join(" or ");
}

/** The moment the window of a prompt closes, in words. */
function untilText(row) {
  if (!row.until) return "scope end";
  if (row.until === "step-end") return "step end";
  if (row.until === "turn-end") return "turn end";
  if (row.until === "scope-end") return "scope end";
  return conditionText(row.until);
}

/** The text of a prompt, in words. */
function promptText(row) {
  const forms = row.forms || {};
  const full = forms.full || forms.brief || forms.nudge || "";
  if (!full) return row.id || "";
  return full.length > 160 ? full.slice(0, 160) + "…" : full;
}

function renderPromptMatrix() {
  const rows = collectPrompts();
  if (!rows.length) {
    return '<div class="card"><span class="muted">No prompt is registered yet.</span></div>';
  }
  let html = '<div class="card"><table style="width:100%;border-collapse:collapse;font-size:13px;">';
  html += '<tr style="text-align:left;color:var(--muted);">'
    + "<th>Place</th><th>Condition</th><th>Follow-up action</th><th>Until</th><th>Prompt</th></tr>";
  for (const row of rows) {
    const action = (row.trigger && row.trigger.followUpAction) || "";
    html += '<tr style="vertical-align:top;border-top:1px solid var(--border);">'
      + "<td>" + esc(row.scope) + '<br /><span class="muted">' + esc(row.id || "") + "</span></td>"
      + "<td>" + esc(triggerConditionsText(row.trigger)) + "</td>"
      + "<td>" + esc(action) + "</td>"
      + "<td>" + esc(untilText(row)) + "</td>"
      + "<td>" + esc(promptText(row)) + "</td>"
      + "</tr>";
  }
  return html + "</table></div>";
}
`
