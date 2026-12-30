/**
 * The card of a conditional instruction, as the browser sees it.
 *
 * The card is the same wherever the conditional instruction lives - in a project handbook,
 * in a usage manual or in a craft domain - so it is one piece of code and not one per place.
 * It lives in its own module because the page would otherwise grow past its budget: the
 * page is one template literal, and the more code it holds, the harder it is to read.
 */
import { SESSION_EVENTS } from "../targets/reminders.js"

export const INSTRUCTION_CARD_VIEW = `
const PRIORITIES = ["critical", "high", "normal", "low"];
const UNTILS = ["step-end", "turn-end", "scope-end", "condition"];

/** A new conditional instruction. The card has no field for the moments, so they fit every condition that the card offers. */
function newInstruction(instructions, owner) {
  return { id: "instruction-" + (instructions.length + 1), label: owner + " reminder", enabled: true, on: ${JSON.stringify(SESSION_EVENTS)}, priority: "normal", trigger: { when: {}, followUpAction: "" }, forms: { full: "" } };
}

/** The condition of a trigger: the moment the window of a prompt opens. */
function triggerOf(c) {
  if (!c.trigger) c.trigger = { when: {}, followUpAction: "" };
  if (!c.trigger.when) c.trigger.when = {};
  return c.trigger;
}

/** The condition of an end: the moment the window of a prompt closes. */
function untilOf(c) {
  if (c.until === "step-end" || c.until === "turn-end" || c.until === "scope-end") return { kind: c.until };
  if (c.until && typeof c.until === "object") return { kind: "condition", when: c.until };
  return { kind: "" };
}

function renderInstructionCard(c, cidx, scope) {
  const dis = c.enabled === false ? "is-dimmed" : "";
  const priority = c.priority || "normal";
  const until = untilOf(c);
  const trigger = triggerOf(c);
  const forms = c.forms || {};
  const formCount = ["full", "brief", "nudge"].filter((k) => Boolean((forms[k] || "").trim())).length;
  const triggerParts = [];
  if (trigger.when.promptMatches) triggerParts.push("prompt");
  if (trigger.when.requestMatches) triggerParts.push("request");
  if ((trigger.when.pathContains || []).length) triggerParts.push("paths");
  if (trigger.when.commandMatches) triggerParts.push("command");
  if ((trigger.when.namesPath || []).length) triggerParts.push("named paths");
  if (trigger.when.addsText) triggerParts.push("written text");
  if ((trigger.when.tools || []).length) triggerParts.push("tools");
  const triggerSummary = (triggerParts.length ? triggerParts.join(", ") : "always") + (until.kind ? " · until " + until.kind : "");
  return \`
      <div class="lc-card studio-card \${dis}" data-cscope="\${scope}" data-cidx="\${cidx}">
        <div class="row row-gap">
          <label class="lc-check-row">
            <input type="checkbox" class="c-enabled" \${c.enabled !== false ? "checked" : ""} /> Enabled
          </label>
          <input type="text" class="lc-input lc-mono field-id c-id" value="\${esc(c.id)}" placeholder="instruction-id" />
          <input type="text" class="lc-input field-narrow c-label" value="\${esc(c.label)}" placeholder="Sidebar label" />
          <select class="lc-input field-short c-priority">
            \${PRIORITIES.map(p => \`<option value="\${p}" \${priority===p?"selected":""}>\${p}</option>\`).join("")}
          </select>
          <div class="card-actions">
            <button type="button" class="lc-button lc-button-small lc-button-danger c-del">Remove</button>
          </div>
        </div>
        <details class="lc-disclosure match-fields-fold">
          <summary>Trigger &amp; Until (\${esc(triggerSummary)})</summary>
          <div class="lc-disclosure-body">
            <div class="grid-2 row-gap">
              <div class="lc-field">
                <label class="lc-field-label">Trigger: promptMatches (regex, optional)</label>
                <input type="text" class="lc-input c-trigger-prompt" value="\${esc(trigger.when.promptMatches ?? "")}" placeholder="e.g. ssh|docker|restart" />
              </div>
              <div class="lc-field">
                <label class="lc-field-label">Trigger: requestMatches (regex on the reading of a request, optional)</label>
                <input type="text" class="lc-input c-trigger-request" value="\${esc(trigger.when.requestMatches ?? "")}" placeholder="e.g. bug|crash" />
              </div>
              <div class="lc-field">
                <label class="lc-field-label">Trigger: pathContains (comma-separated, optional)</label>
                <input type="text" class="lc-input c-trigger-paths" value="\${esc(listToCsv(trigger.when.pathContains))}" placeholder="e.g. pom.xml, .java" />
              </div>
              <div class="lc-field">
                <label class="lc-field-label">Trigger: tools (comma-separated, optional)</label>
                <input type="text" class="lc-input c-trigger-tools" value="\${esc(listToCsv(trigger.when.tools))}" placeholder="e.g. edit, write, bash" />
              </div>
              <div class="lc-field">
                <label class="lc-field-label">Follow-up action (every trigger needs one)</label>
                <input type="text" class="lc-input c-follow-up" value="\${esc(trigger.followUpAction ?? "")}" placeholder="what the agent does after the prompt" />
              </div>
            </div>
            <div class="grid-2">
              <div class="lc-field">
                <label class="lc-field-label">Until</label>
                <select class="lc-input c-until">
                  \${UNTILS.map(u => \`<option value="\${u}" \${until.kind===u?"selected":""}>\${u}</option>\`).join("")}
                </select>
              </div>
              <div class="lc-field">
                <label class="lc-field-label">Until: promptMatches (regex, for the condition)</label>
                <input type="text" class="lc-input c-until-prompt" value="\${esc(until.kind==="condition" ? (until.when.promptMatches ?? "") : "")}" placeholder="e.g. done|finished" />
              </div>
              <div class="lc-field">
                <label class="lc-field-label">Environment (comma-separated, optional)</label>
                <input type="text" class="lc-input c-env" value="\${esc(listToCsv(c.env))}" placeholder="e.g. wsl" />
              </div>
            </div>
          </div>
        </details>
        <details class="lc-disclosure prompt-forms">
          <summary>Forms (Full / Brief / Nudge — \${formCount}/3)</summary>
          <div class="lc-disclosure-body">
            <div class="grid-2">
              <div class="lc-field">
                <label class="lc-field-label">Full form</label>
                <textarea class="lc-input c-full">\${esc(forms.full ?? "")}</textarea>
              </div>
              <div class="lc-field">
                <label class="lc-field-label">Brief form</label>
                <textarea class="lc-input c-brief">\${esc(forms.brief ?? "")}</textarea>
              </div>
              <div class="lc-field">
                <label class="lc-field-label">Nudge form</label>
                <textarea class="lc-input c-nudge">\${esc(forms.nudge ?? "")}</textarea>
              </div>
            </div>
          </div>
        </details>
      </div>
  \`;
}

/** Bind the card of a conditional instruction: every field writes back into the registry. */
function bindInstructionCard(card, c, rerender) {
  const trigger = triggerOf(c);
  const until = untilOf(c);
  const forms = c.forms || (c.forms = { full: "" });
  card.querySelector(".c-enabled").addEventListener("change", e => { c.enabled = e.target.checked; markDirty(); rerender(); });
  card.querySelector(".c-id").addEventListener("input", e => { c.id = e.target.value; markDirty(); });
  card.querySelector(".c-label").addEventListener("input", e => { c.label = e.target.value; markDirty(); });
  card.querySelector(".c-priority").addEventListener("change", e => { c.priority = e.target.value; markDirty(); });
  card.querySelector(".c-trigger-prompt").addEventListener("input", e => {
    const v = e.target.value.trim();
    if (v) trigger.when.promptMatches = v; else delete trigger.when.promptMatches;
    markDirty();
  });
  card.querySelector(".c-trigger-request").addEventListener("input", e => {
    const v = e.target.value.trim();
    if (v) trigger.when.requestMatches = v; else delete trigger.when.requestMatches;
    markDirty();
  });
  card.querySelector(".c-trigger-paths").addEventListener("input", e => {
    const arr = csvToList(e.target.value);
    if (arr.length) trigger.when.pathContains = arr; else delete trigger.when.pathContains;
    markDirty();
  });
  card.querySelector(".c-trigger-tools").addEventListener("input", e => {
    const arr = csvToList(e.target.value);
    if (arr.length) trigger.when.tools = arr; else delete trigger.when.tools;
    markDirty();
  });
  card.querySelector(".c-follow-up").addEventListener("input", e => { trigger.followUpAction = e.target.value; markDirty(); });
  card.querySelector(".c-until").addEventListener("change", e => {
    if (e.target.value === "condition") c.until = { promptMatches: until.when?.promptMatches ?? "" };
    else if (e.target.value) c.until = e.target.value;
    else delete c.until;
    markDirty();
    rerender();
  });
  card.querySelector(".c-until-prompt").addEventListener("input", e => {
    const v = e.target.value.trim();
    if (v) c.until = { promptMatches: v }; else delete c.until;
    markDirty();
  });
  card.querySelector(".c-env").addEventListener("input", e => {
    const arr = csvToList(e.target.value);
    if (arr.length) c.env = arr; else delete c.env;
    markDirty();
  });
  card.querySelector(".c-full").addEventListener("input", e => { forms.full = e.target.value; markDirty(); });
  card.querySelector(".c-brief").addEventListener("input", e => { forms.brief = e.target.value; markDirty(); });
  card.querySelector(".c-nudge").addEventListener("input", e => { forms.nudge = e.target.value; markDirty(); });
}
`
