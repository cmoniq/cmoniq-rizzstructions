/**
 * The card of a conditional instruction, as the browser sees it.
 *
 * The card is the same wherever the conditional instruction lives - in a project handbook,
 * in a usage manual or in a craft domain - so it is one piece of code and not one per place.
 * It lives in its own module because the page would otherwise grow past its budget: the
 * page is one template literal, and the more code it holds, the harder it is to read.
 */
export const INSTRUCTION_CARD_VIEW = `
const PRIORITIES = ["critical", "high", "normal", "low"];
const UNTILS = ["step-end", "turn-end", "scope-end", "condition"];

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
  const dis = c.enabled === false ? "disabled-card" : "";
  const priority = c.priority || "normal";
  const cadence = c.cadence?.kind || "budgeted";
  const until = untilOf(c);
  const trigger = triggerOf(c);
  const forms = c.forms || {};
  return \`
      <div class="card \${dis}" data-cscope="\${scope}" data-cidx="\${cidx}">
        <div class="row" style="margin-bottom:8px;">
          <label style="display:inline-flex;align-items:center;gap:6px;margin:0;color:var(--text);">
            <input type="checkbox" class="c-enabled" \${c.enabled !== false ? "checked" : ""} /> Enabled
          </label>
          <input type="text" class="c-id" value="\${esc(c.id)}" placeholder="instruction-id" style="max-width:160px;font-family:monospace;" />
          <input type="text" class="c-label" value="\${esc(c.label)}" placeholder="Sidebar label" style="max-width:200px;" />
          <select class="c-priority" style="max-width:110px;">
            \${PRIORITIES.map(p => \`<option value="\${p}" \${priority===p?"selected":""}>\${p}</option>\`).join("")}
          </select>
          <select class="c-cadence" style="max-width:110px;">
            <option value="budgeted" \${cadence==="budgeted"?"selected":""}>budgeted</option>
            <option value="every-n" \${cadence==="every-n"?"selected":""}>every-n</option>
          </select>
          <input type="number" class="c-every-n" min="1" value="\${esc(c.cadence?.n ?? 5)}" style="max-width:64px;" title="every-n: the steps between two deliveries" />
          <span class="spacer"></span>
          <button class="small danger c-del">Remove</button>
        </div>
        <div class="grid-2" style="margin-bottom:8px;">
          <div>
            <label>Trigger: promptMatches (regex, optional)</label>
            <input type="text" class="c-trigger-prompt" value="\${esc(trigger.when.promptMatches ?? "")}" placeholder="e.g. ssh|docker|restart" />
          </div>
          <div>
            <label>Trigger: requestMatches (regex on the reading of a request, optional)</label>
            <input type="text" class="c-trigger-request" value="\${esc(trigger.when.requestMatches ?? "")}" placeholder="e.g. bug|crash" />
          </div>
          <div>
            <label>Trigger: pathContains (comma-separated, optional)</label>
            <input type="text" class="c-trigger-paths" value="\${esc(listToCsv(trigger.when.pathContains))}" placeholder="e.g. pom.xml, .java" />
          </div>
          <div>
            <label>Trigger: tools (comma-separated, optional)</label>
            <input type="text" class="c-trigger-tools" value="\${esc(listToCsv(trigger.when.tools))}" placeholder="e.g. edit, write, bash" />
          </div>
          <div>
            <label>Follow-up action (every trigger needs one)</label>
            <input type="text" class="c-follow-up" value="\${esc(trigger.followUpAction ?? "")}" placeholder="what the agent does after the prompt" />
          </div>
        </div>
        <div class="grid-2" style="margin-bottom:8px;">
          <div>
            <label>Until</label>
            <select class="c-until">
              \${UNTILS.map(u => \`<option value="\${u}" \${until.kind===u?"selected":""}>\${u}</option>\`).join("")}
            </select>
          </div>
          <div>
            <label>Until: promptMatches (regex, for the condition)</label>
            <input type="text" class="c-until-prompt" value="\${esc(until.kind==="condition" ? (until.when.promptMatches ?? "") : "")}" placeholder="e.g. done|finished" />
          </div>
          <div>
            <label>Environment (comma-separated, optional)</label>
            <input type="text" class="c-env" value="\${esc(listToCsv(c.env))}" placeholder="e.g. wsl" />
          </div>
        </div>
        <div class="grid-2">
          <div>
            <label>Full form</label>
            <textarea class="c-full">\${esc(forms.full ?? "")}</textarea>
          </div>
          <div>
            <label>Brief form</label>
            <textarea class="c-brief">\${esc(forms.brief ?? "")}</textarea>
          </div>
          <div>
            <label>Nudge form</label>
            <textarea class="c-nudge">\${esc(forms.nudge ?? "")}</textarea>
          </div>
        </div>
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
  card.querySelector(".c-cadence").addEventListener("change", e => {
    c.cadence = e.target.value === "every-n" ? { kind: "every-n", n: c.cadence?.n ?? 5 } : { kind: "budgeted" };
    markDirty();
  });
  card.querySelector(".c-every-n").addEventListener("input", e => {
    c.cadence = { kind: "every-n", n: Math.max(1, Number(e.target.value) || 1) };
    markDirty();
  });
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
