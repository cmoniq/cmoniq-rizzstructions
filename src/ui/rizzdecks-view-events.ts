/**
 * Browser DOM event bindings for the Option A Rizzdecks workbench (deck selection, slice & trigger
 * editing, conditions JSON editing, companion pairing editing, and live preview controls).
 */
export const RIZZDECKS_EVENTS_VIEW = `
function parseConditionChoice(value, current) {
  if (!value) return undefined;
  if (value === "__custom__") return current;
  if (value.startsWith("cond:")) return { condition: { name: value.slice(5) } };
  return undefined;
}

function slugifyId(text, fallback) {
  const s = String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return s || fallback;
}

function nextUniqueId(prefix, existing) {
  const taken = new Set(existing || []);
  let n = taken.size + 1;
  while (taken.has(prefix + "-" + n)) n += 1;
  return prefix + "-" + n;
}

function bindRizzdeckTriggerInputs(row, trigger, deck) {
  row.querySelector(".rd-t-tools")?.addEventListener("input", (e) => {
    const v = csvToList(e.target.value);
    if (v.length) trigger.tools = v; else delete trigger.tools;
    markRizzdeckDirty(deck);
  });
  row.querySelector(".rd-t-paths")?.addEventListener("input", (e) => {
    const v = csvToList(e.target.value);
    if (v.length) trigger.pathContains = v; else delete trigger.pathContains;
    markRizzdeckDirty(deck);
  });
  row.querySelector(".rd-t-command")?.addEventListener("input", (e) => {
    const v = e.target.value.trim();
    if (v) trigger.commandMatches = v; else delete trigger.commandMatches;
    markRizzdeckDirty(deck);
  });
  row.querySelector(".rd-t-output")?.addEventListener("input", (e) => {
    const v = e.target.value.trim();
    if (v) trigger.outputMatches = v; else delete trigger.outputMatches;
    markRizzdeckDirty(deck);
  });
  row.querySelector(".rd-t-prompt")?.addEventListener("input", (e) => {
    const v = e.target.value.trim();
    if (v) trigger.promptMatches = v; else delete trigger.promptMatches;
    markRizzdeckDirty(deck);
  });
  row.querySelector(".rd-t-request")?.addEventListener("input", (e) => {
    const v = e.target.value.trim();
    if (v) trigger.requestMatches = v; else delete trigger.requestMatches;
    markRizzdeckDirty(deck);
  });
}

function bindRizzdeckSkillEvents(deck) {
  const skills = deck.document.skills || (deck.document.skills = []);
  document.querySelectorAll("details[data-rd-sidx]").forEach((card) => {
    const sIdx = Number(card.dataset.rdSidx);
    const skill = skills[sIdx];
    if (!skill) return;
    const rp = skill.rizzplay || (skill.rizzplay = { priority: "normal", triggers: [], forms: { brief: "", nudge: "" } });
    if (!rp.forms) rp.forms = { brief: "", nudge: "" };
    if (!skill.description) skill.description = { base: "" };

    card.addEventListener("toggle", () => {
      const key = card.dataset.rdEntry;
      if (card.open) RIZZDECKS.openEntryKey = key;
      else if (RIZZDECKS.openEntryKey === key) RIZZDECKS.openEntryKey = null;
    });
    card.querySelector(".rd-sk-title")?.addEventListener("input", (e) => { skill.title = e.target.value; markRizzdeckDirty(deck); });
    card.querySelector(".rd-sk-priority")?.addEventListener("change", (e) => { rp.priority = e.target.value; markRizzdeckDirty(deck); });
    card.querySelector(".rd-sk-desc")?.addEventListener("input", (e) => { skill.description.base = e.target.value; markRizzdeckDirty(deck); });
    card.querySelector(".rd-sk-always")?.addEventListener("change", (e) => { rp.always = e.target.checked; markRizzdeckDirty(deck); });
    card.querySelector(".rd-sk-brief")?.addEventListener("input", (e) => { rp.forms.brief = e.target.value; markRizzdeckDirty(deck); });
    card.querySelector(".rd-sk-nudge")?.addEventListener("input", (e) => { rp.forms.nudge = e.target.value; markRizzdeckDirty(deck); });

    card.querySelector(".rd-add-slice")?.addEventListener("click", () => {
      const sections = skill.sections || (skill.sections = []);
      const slug = nextUniqueId("slice", sections.map((s) => s.id));
      const num = slug.slice("slice-".length);
      const file = "slices/" + slugifyId(skill.id, "skill") + "-" + slug + ".md";
      deck.files[file] = "Describe this rule clearly.\\n";
      sections.push({ id: slug, heading: "Section " + num, slices: [{ file }] });
      const flatCount = sections.reduce((sum, sec) => sum + (sec.slices || []).length, 0);
      RIZZDECKS.selectedSliceBySkill[skill.id] = flatCount - 1;
      RIZZDECKS.openEntryKey = "skill:" + skill.id;
      markRizzdeckDirty(deck);
      render();
    });

    card.querySelectorAll("[data-rd-slice-flat]").forEach((row) => {
      const flatIdx = Number(row.dataset.rdSliceFlat);
      const locate = () => {
        let cursor = 0;
        for (let i = 0; i < (skill.sections || []).length; i += 1) {
          const sls = skill.sections[i].slices || [];
          if (flatIdx < cursor + sls.length) return { secIdx: i, slIdx: flatIdx - cursor };
          cursor += sls.length;
        }
        return null;
      };
      row.querySelector(".rizzdeck-slice-pick")?.addEventListener("click", () => {
        RIZZDECKS.selectedSliceBySkill[skill.id] = flatIdx;
        render();
      });
      row.querySelector(".rd-slice-up")?.addEventListener("click", () => {
        const pos = locate();
        if (!pos) return;
        const secs = skill.sections;
        if (pos.slIdx > 0) {
          const arr = secs[pos.secIdx].slices;
          [arr[pos.slIdx - 1], arr[pos.slIdx]] = [arr[pos.slIdx], arr[pos.slIdx - 1]];
          RIZZDECKS.selectedSliceBySkill[skill.id] = flatIdx - 1;
        } else if (pos.secIdx > 0) {
          const prevLen = (secs[pos.secIdx - 1].slices || []).length;
          [secs[pos.secIdx - 1], secs[pos.secIdx]] = [secs[pos.secIdx], secs[pos.secIdx - 1]];
          RIZZDECKS.selectedSliceBySkill[skill.id] = Math.max(0, flatIdx - prevLen);
        }
        markRizzdeckDirty(deck);
        render();
      });
      row.querySelector(".rd-slice-down")?.addEventListener("click", () => {
        const pos = locate();
        if (!pos) return;
        const secs = skill.sections;
        const arr = secs[pos.secIdx].slices;
        if (pos.slIdx < arr.length - 1) {
          [arr[pos.slIdx + 1], arr[pos.slIdx]] = [arr[pos.slIdx], arr[pos.slIdx + 1]];
          RIZZDECKS.selectedSliceBySkill[skill.id] = flatIdx + 1;
        } else if (pos.secIdx < secs.length - 1) {
          const nextLen = (secs[pos.secIdx + 1].slices || []).length;
          [secs[pos.secIdx + 1], secs[pos.secIdx]] = [secs[pos.secIdx], secs[pos.secIdx + 1]];
          RIZZDECKS.selectedSliceBySkill[skill.id] = flatIdx + nextLen;
        }
        markRizzdeckDirty(deck);
        render();
      });
      row.querySelector(".rd-slice-del")?.addEventListener("click", () => {
        const pos = locate();
        if (!pos) return;
        const sec = skill.sections[pos.secIdx];
        sec.slices.splice(pos.slIdx, 1);
        if (!sec.slices.length) skill.sections.splice(pos.secIdx, 1);
        RIZZDECKS.selectedSliceBySkill[skill.id] = Math.max(0, flatIdx - 1);
        markRizzdeckDirty(deck);
        render();
      });
    });

    const ed = card.querySelector(".rizzdeck-slice-editor");
    if (ed) {
      const sec = skill.sections[Number(ed.dataset.rdSec)];
      const sl = sec && sec.slices[Number(ed.dataset.rdSl)];
      if (sec && sl) {
        ed.querySelector(".rd-sec-heading")?.addEventListener("input", (e) => { sec.heading = e.target.value; markRizzdeckDirty(deck); });
        ed.querySelector(".rd-sl-when")?.addEventListener("change", (e) => {
          const next = parseConditionChoice(e.target.value, sl.when);
          if (next) sl.when = next; else delete sl.when;
          markRizzdeckDirty(deck);
        });
        ed.querySelector(".rd-sl-markdown")?.addEventListener("input", (e) => {
          deck.files[sl.file] = e.target.value;
          markRizzdeckDirty(deck);
        });
      }
    }

    card.querySelector(".rd-sk-add-trigger")?.addEventListener("click", () => {
      rp.triggers = (rp.triggers || []).concat([{ promptMatches: "" }]);
      markRizzdeckDirty(deck);
      render();
    });
    card.querySelectorAll("[data-rd-tidx]").forEach((row) => {
      const tIdx = Number(row.dataset.rdTidx);
      const trigger = (rp.triggers || [])[tIdx];
      if (!trigger) return;
      bindRizzdeckTriggerInputs(row, trigger, deck);
      row.querySelector(".rd-del-trigger")?.addEventListener("click", () => {
        rp.triggers.splice(tIdx, 1);
        markRizzdeckDirty(deck);
        render();
      });
    });
  });
}

function bindRizzdeckPromptEvents(deck) {
  document.querySelectorAll("details[data-rd-pkind]").forEach((card) => {
    const kind = card.dataset.rdPkind;
    const idx = Number(card.dataset.rdPidx);
    const list = kind === "reminder" ? (deck.document.reminders || []) : (deck.document.conditionalInstructions || []);
    const entry = list[idx];
    if (!entry) return;
    if (!entry.forms) entry.forms = { fullFile: "", brief: "", nudge: "" };

    card.addEventListener("toggle", () => {
      const key = card.dataset.rdEntry;
      if (card.open) RIZZDECKS.openEntryKey = key;
      else if (RIZZDECKS.openEntryKey === key) RIZZDECKS.openEntryKey = null;
    });
    card.querySelector(".rd-p-title")?.addEventListener("input", (e) => {
      if (kind === "reminder") entry.title = e.target.value; else entry.label = e.target.value;
      markRizzdeckDirty(deck);
    });
    card.querySelector(".rd-p-priority")?.addEventListener("change", (e) => { entry.priority = e.target.value; markRizzdeckDirty(deck); });
    card.querySelector(".rd-p-when")?.addEventListener("change", (e) => {
      const next = parseConditionChoice(e.target.value, entry.when);
      if (next) entry.when = next; else delete entry.when;
      markRizzdeckDirty(deck);
    });
    card.querySelector(".rd-p-on")?.addEventListener("input", (e) => {
      const listVal = csvToList(e.target.value);
      if (listVal.length === 1) entry.on = listVal[0];
      else if (listVal.length > 1) entry.on = listVal;
      else if (kind === "reminder") delete entry.on;
      markRizzdeckDirty(deck);
    });
    card.querySelector(".rd-p-situation")?.addEventListener("input", (e) => {
      const v = e.target.value.trim();
      if (v) entry.situation = v; else delete entry.situation;
      markRizzdeckDirty(deck);
    });
    card.querySelector(".rd-p-until")?.addEventListener("input", (e) => {
      const v = e.target.value.trim();
      if (!v) { delete entry.until; markRizzdeckDirty(deck); return; }
      if (v === "step-end" || v === "turn-end" || v === "scope-end") { entry.until = v; markRizzdeckDirty(deck); return; }
      try { entry.until = JSON.parse(v); markRizzdeckDirty(deck); } catch { /* wait for valid JSON */ }
    });
    card.querySelector(".rd-p-full")?.addEventListener("input", (e) => {
      if (entry.forms.fullFile) { deck.files[entry.forms.fullFile] = e.target.value; markRizzdeckDirty(deck); }
    });
    card.querySelector(".rd-p-trigger")?.addEventListener("input", (e) => {
      const v = e.target.value.trim();
      if (!v) { delete entry.trigger; markRizzdeckDirty(deck); return; }
      try { entry.trigger = JSON.parse(v); markRizzdeckDirty(deck); } catch { /* wait for valid JSON */ }
    });
    card.querySelector(".rd-p-brief")?.addEventListener("input", (e) => { entry.forms.brief = e.target.value; markRizzdeckDirty(deck); });
    card.querySelector(".rd-p-nudge")?.addEventListener("input", (e) => { entry.forms.nudge = e.target.value; markRizzdeckDirty(deck); });
    card.querySelector(".rd-p-del")?.addEventListener("click", () => {
      list.splice(idx, 1);
      markRizzdeckDirty(deck);
      render();
    });
  });
}

function bindRizzdecksEvents() {
  if (typeof VIEW_ONLY !== "undefined" && VIEW_ONLY) return;
  document.querySelectorAll(".rd-scope-btn").forEach((btn) => {
    btn.addEventListener("click", () => { RIZZDECKS.scopeFilter = btn.dataset.scope || "all"; render(); });
  });
  document.getElementById("rdAllItemsBtn")?.addEventListener("click", () => {
    if (typeof detailFocusMode !== "undefined") detailFocusMode = false;
    render();
  });
  document.querySelectorAll("[data-rd-select]").forEach((btn) => {
    btn.addEventListener("click", () => {
      RIZZDECKS.selectedId = btn.dataset.rdSelect;
      RIZZDECKS.openEntryKey = null;
      if (typeof setHashRizzdeck === "function") setHashRizzdeck(RIZZDECKS.selectedId);
      if (typeof isCompactDetailPane === "function" && isCompactDetailPane() && typeof detailFocusMode !== "undefined") {
        detailFocusMode = true;
      }
      render();
      if (RIZZDECKS.innerTab === "preview") refreshRizzdeckPreview(currentRizzdeck());
    });
  });
  document.querySelectorAll(".rd-inner-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      RIZZDECKS.innerTab = btn.dataset.tab || "slices";
      render();
      if (RIZZDECKS.innerTab === "preview") refreshRizzdeckPreview(currentRizzdeck());
    });
  });

  const deck = currentRizzdeck();
  if (!deck) return;

  document.getElementById("rdValidateBtn")?.addEventListener("click", () => {
    RIZZDECKS.innerTab = "preview";
    render();
    refreshRizzdeckPreview(deck);
  });
  document.getElementById("rdAddSkillBtn")?.addEventListener("click", () => {
    const skills = deck.document.skills || (deck.document.skills = []);
    const id = nextUniqueId(slugifyId(deck.tool, "deck") + "-skill", skills.map((s) => s.id));
    const file = "slices/" + id + ".md";
    deck.files[file] = "Describe the skill workflow clearly.\\n";
    skills.push({
      id,
      title: "New Skill " + id.split("-").pop(),
      description: { base: "Explain when to use this skill." },
      rizzplay: { always: false, priority: "normal", triggers: [], forms: { brief: "Brief guidance.", nudge: "Short nudge." } },
      sections: [{ id: "overview", heading: "Overview", slices: [{ file }] }],
    });
    RIZZDECKS.innerTab = "slices";
    RIZZDECKS.openEntryKey = "skill:" + id;
    markRizzdeckDirty(deck);
    render();
  });
  document.getElementById("rdAddReminderBtn")?.addEventListener("click", () => {
    const list = deck.document.reminders || (deck.document.reminders = []);
    const id = nextUniqueId("reminder", list.map((r) => r.id));
    const fullFile = "prompts/" + id + ".md";
    deck.files[fullFile] = "Full reminder instructions.\\n";
    list.push({
      id,
      title: "New Reminder " + id.split("-").pop(),
      priority: "normal",
      forms: { fullFile, brief: "Brief reminder.", nudge: "Short nudge." },
    });
    RIZZDECKS.innerTab = "slices";
    RIZZDECKS.openEntryKey = "reminder:" + id;
    markRizzdeckDirty(deck);
    render();
  });

  if (RIZZDECKS.innerTab === "slices") {
    bindRizzdeckSkillEvents(deck);
    bindRizzdeckPromptEvents(deck);
  } else if (RIZZDECKS.innerTab === "conditions") {
    document.getElementById("rdAddCondBtn")?.addEventListener("click", () => {
      const input = document.getElementById("rdNewCondName");
      const name = String(input ? input.value : "").trim();
      if (!name) return showToast("Enter a condition name first.", "err");
      const conds = deck.document.conditions || (deck.document.conditions = {});
      if (conds[name]) return showToast('Condition "' + name + '" already exists.', "err");
      conds[name] = { eq: { path: "config.enabled", value: true } };
      markRizzdeckDirty(deck);
      render();
    });
    document.querySelectorAll("[data-rd-cond]").forEach((row) => {
      const name = row.dataset.rdCond;
      row.querySelector(".rd-cond-json")?.addEventListener("input", (e) => {
        try {
          deck.document.conditions[name] = JSON.parse(e.target.value);
          e.target.removeAttribute("aria-invalid");
          markRizzdeckDirty(deck);
        } catch {
          e.target.setAttribute("aria-invalid", "true");
        }
      });
      row.querySelector(".rd-cond-del")?.addEventListener("click", () => {
        delete deck.document.conditions[name];
        markRizzdeckDirty(deck);
        render();
      });
    });
    document.getElementById("rdConfigDefaults")?.addEventListener("input", (e) => {
      try {
        deck.document.configDefaults = JSON.parse(e.target.value);
        e.target.removeAttribute("aria-invalid");
        markRizzdeckDirty(deck);
      } catch {
        e.target.setAttribute("aria-invalid", "true");
      }
    });
  } else if (RIZZDECKS.innerTab === "pairings" && deck.brandEditable) {
    document.getElementById("rdAddPairingBtn")?.addEventListener("click", () => {
      deck.companions = (deck.companions || []).concat([{ tool: "", gain: "" }]);
      markRizzdeckDirty(deck, true);
      render();
    });
    document.querySelectorAll("[data-rd-pair-idx]").forEach((row) => {
      const idx = Number(row.dataset.rdPairIdx);
      const comp = (deck.companions || [])[idx];
      if (!comp) return;
      row.querySelector(".rd-pair-tool")?.addEventListener("input", (e) => { comp.tool = e.target.value; markRizzdeckDirty(deck, true); });
      row.querySelector(".rd-pair-gain")?.addEventListener("input", (e) => { comp.gain = e.target.value; markRizzdeckDirty(deck, true); });
      row.querySelector(".rd-pair-detail")?.addEventListener("input", (e) => { comp.detail = e.target.value; markRizzdeckDirty(deck, true); });
      row.querySelector(".rd-pair-del")?.addEventListener("click", () => {
        deck.companions.splice(idx, 1);
        markRizzdeckDirty(deck, true);
        render();
      });
    });
  } else if (RIZZDECKS.innerTab === "preview") {
    document.querySelectorAll(".rd-prev-fmt").forEach((btn) => {
      btn.addEventListener("click", () => { RIZZDECKS.previewFormat = btn.dataset.fmt || "skill"; render(); });
    });
    document.getElementById("rdPrevSkill")?.addEventListener("change", (e) => {
      RIZZDECKS.previewSkillId = e.target.value;
      render();
    });
    document.getElementById("rdRecompileBtn")?.addEventListener("click", () => refreshRizzdeckPreview(deck));
    if (!RIZZDECKS.previewById[deck.id]) refreshRizzdeckPreview(deck);
  }
}
`
