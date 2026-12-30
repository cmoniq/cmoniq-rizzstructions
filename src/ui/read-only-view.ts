/**
 * The editing tabs of the studio, as the view-only studio shows them.
 *
 * The view-only studio shows the rules and changes nothing. A field that cannot be
 * changed is still a field, and a page of fields cannot be scanned — so the read-only
 * variant of the editing tabs is rendered here, on the server, as plain text. The page of
 * the view-only studio therefore holds no control at all, and the forms of a prompt fold
 * away behind a summary, so that a page of reminders can be read at a glance.
 *
 * The module lives apart from the page because the page has a budget of lines and the
 * read-only variant of a tab is a rendering of its own.
 */
import type { PromptCondition, PromptForms, PromptTrigger } from "../core/prompt.js"
import type {
  DomainSpec,
  GeneralReminderSpec,
  TargetInstructionSpec,
  TargetMatchHints,
  TargetRegistry,
  TargetScopeSpec,
} from "../targets/types.js"
import type { SkillTrigger } from "../skills/types.js"
import type { StudioSkill } from "./skills.js"
import type { SkillScope } from "../skills/types.js"

/** The read-only variant of the editing tabs, one HTML string per tab. */
export interface ReadOnlyTabs {
  readonly general: string
  readonly targets: string
  readonly domains: string
  readonly skills: string
}

/** The text of a value, safe to put into the page. */
function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/** One labelled line of the read-only view; an empty value leaves no line behind. */
function textRow(label: string, value: string | undefined): string {
  if (!value) return ""
  return (
    '<div class="ro-row"><span class="lc-field-label">' +
    escapeHtml(label) +
    '</span><span class="ro-value">' +
    escapeHtml(value) +
    "</span></div>"
  )
}

/** One labelled line of a list of values. */
function listRow(label: string, values: readonly string[] | undefined): string {
  if (!values || !values.length) return ""
  return textRow(label, values.join(", "))
}

/**
 * The three forms of a prompt, folded away behind a summary.
 *
 * The forms carry the longest text of the page: open, a page of reminders is thousands of
 * pixels long. Folded away, the page shows what the prompt is and keeps its text one
 * click away.
 */
function formsBlock(forms: PromptForms | undefined): string {
  if (!forms) return ""
  const parts: string[] = []
  for (const kind of ["full", "brief", "nudge"] as const) {
    const text = forms[kind]
    if (!text) continue
    parts.push(
      '<div class="ro-form"><span class="lc-field-label">' +
        kind +
        '</span><pre class="lc-text-well is-wrapped ro-pre">' +
        escapeHtml(text) +
        "</pre></div>",
    )
  }
  if (!parts.length) return ""
  return '<details class="lc-disclosure prompt-forms"><summary>Forms</summary><div class="lc-disclosure-body">' + parts.join("") + "</div></details>"
}

/** The condition of a window of a prompt, in words. */
function conditionText(when: PromptCondition | undefined): string {
  if (!when) return ""
  const parts: string[] = []
  if (when.tools?.length) parts.push("tools: " + when.tools.join(", "))
  if (when.pathContains?.length) parts.push("paths: " + when.pathContains.join(", "))
  if (when.commandMatches) parts.push("command: " + when.commandMatches)
  if (when.namesPath?.length) parts.push("names: " + when.namesPath.join(", "))
  if (when.addsText) parts.push("writes: " + when.addsText)
  if (when.promptMatches) parts.push("prompt: " + when.promptMatches)
  if (when.requestMatches) parts.push("reading: " + when.requestMatches)
  if (when.contractPhases?.length) parts.push("phases: " + when.contractPhases.join(", "))
  return parts.join(" · ")
}

/** The conditions of a window, in words: the first one and the ones beside it. */
function triggerConditionsText(trigger: PromptTrigger | undefined): string {
  if (!trigger) return ""
  return [trigger.when, ...(trigger.any ?? [])]
    .map((condition) => conditionText(condition))
    .filter((text) => text.length > 0)
    .join(" or ")
}

/** The moment the window of a prompt closes, in words. */
function untilText(until: TargetInstructionSpec["until"]): string {
  if (!until) return ""
  if (until === "step-end") return "step end"
  if (until === "turn-end") return "turn end"
  if (until === "scope-end") return "scope end"
  return conditionText(until)
}

/** The hints that let a scope be activated by the work itself, in words. */
function matchText(match: TargetMatchHints | undefined): string {
  if (!match) return ""
  const parts: string[] = []
  if (match.repos?.length) parts.push("repos: " + match.repos.join(", "))
  if (match.paths?.length) parts.push("paths: " + match.paths.join(", "))
  if (match.hosts?.length) parts.push("hosts: " + match.hosts.join(", "))
  if (match.keywords?.length) parts.push("keywords: " + match.keywords.join(", "))
  if (match.commands?.length) parts.push("commands: " + match.commands.join(", "))
  if (match.mcpServers?.length) parts.push("MCP servers: " + match.mcpServers.join(", "))
  return parts.join(" · ")
}

/** The conditions under which a skill is needed now, in words. */
function triggerText(trigger: SkillTrigger): string {
  const parts: string[] = []
  if (trigger.tools?.length) parts.push("tools: " + trigger.tools.join(", "))
  if (trigger.pathContains?.length) parts.push("paths: " + trigger.pathContains.join(", "))
  if (trigger.commandMatches) parts.push("command: " + trigger.commandMatches)
  if (trigger.promptMatches) parts.push("prompt: " + trigger.promptMatches)
  if (trigger.requestMatches) parts.push("reading: " + trigger.requestMatches)
  return parts.join(" · ")
}

/** The place a skill belongs to, in words. */
function scopeText(scope: SkillScope): string {
  if (scope.kind === "general") return "general layer"
  if (scope.kind === "domain") return "craft domain " + scope.owner
  return "project handbook " + scope.owner + (scope.role ? " (" + scope.role + ")" : "")
}

/** The head of a card: its name, its id and the marks that belong to it. */
function cardHead(title: string, id: string, marks: readonly string[]): string {
  return (
    '<div class="ro-head"><strong>' +
    escapeHtml(title) +
    '</strong><span class="lc-small-print">' +
    escapeHtml(id) +
    "</span>" +
    marks.map((mark) => '<span class="lc-kind-badge is-quiet">' + escapeHtml(mark) + "</span>").join("") +
    "</div>"
  )
}

/** A conditional instruction, as plain text. */
function instructionCard(spec: TargetInstructionSpec): string {
  const on = Array.isArray(spec.on) ? spec.on : [spec.on]
  const marks = spec.enabled === false ? ["disabled"] : []
  return (
    '<div class="lc-card ro-card">' +
    cardHead(spec.label || spec.id, spec.id, marks) +
    textRow("Purpose", spec.purpose) +
    listRow("Speaks on", on) +
    textRow("Priority", spec.priority) +
    textRow("When", triggerConditionsText(spec.trigger)) +
    textRow("Then", spec.trigger?.followUpAction) +
    textRow("Until", untilText(spec.until)) +
    listRow("Environments", spec.env) +
    formsBlock(spec.forms) +
    "</div>"
  )
}

/** The conditional instructions of a scope, as plain text. */
function instructionList(instructions: readonly TargetInstructionSpec[] | undefined): string {
  if (!instructions || !instructions.length) return ""
  return (
    '<div class="ro-scope"><h4>Conditional instructions</h4>' +
    instructions.map(instructionCard).join("") +
    "</div>"
  )
}

/** A general reminder, as plain text. */
function reminderCard(reminder: GeneralReminderSpec): string {
  const marks = reminder.enabled === false ? ["disabled"] : []
  return (
    '<div class="lc-card ro-card">' +
    cardHead(reminder.title, reminder.id, marks) +
    textRow("Needed when", reminder.situation) +
    textRow("Priority", reminder.priority) +
    formsBlock(reminder.forms) +
    "</div>"
  )
}

/** One scope of a project handbook, as plain text. */
function scopeBlock(title: string, scope: TargetScopeSpec | undefined): string {
  if (!scope) return ""
  return (
    '<div class="ro-scope"><h4>' +
    escapeHtml(title) +
    "</h4>" +
    textRow("Name", scope.name) +
    textRow("Rules file", scope.rules) +
    listRow("Skills", scope.skills) +
    listRow("Environments", scope.env) +
    textRow("Match", matchText(scope.match)) +
    instructionList(scope.conditionalInstructions) +
    "</div>"
  )
}

/** The general layer of the registry, as plain text. */
function generalTab(registry: TargetRegistry): string {
  const general = registry.general ?? {}
  const reminders = general.reminders ?? []
  let html = '<div class="ro-section">'
  html += listRow("Always-on skills", general.alwaysSkills)
  html += listRow("Skills", general.skills)
  html += textRow("Description", general.description)
  html += "</div>"
  html += '<div class="ro-section"><h3>Reminder sections</h3>'
  html += reminders.length
    ? reminders.map(reminderCard).join("")
    : '<div class="lc-card lc-small-print">No reminder is registered.</div>'
  html += "</div>"
  html += '<div class="ro-section"><h3>Conditional instructions</h3>'
  const instructions = general.conditionalInstructions ?? []
  html += instructions.length
    ? instructions.map(instructionCard).join("")
    : '<div class="lc-card lc-small-print">No conditional instruction is registered.</div>'
  html += "</div>"
  return html
}

/** The project handbooks of the registry, as plain text. */
function targetTab(registry: TargetRegistry): string {
  const targets = registry.targets ?? {}
  const ids = Object.keys(targets)
  if (!ids.length) return '<div class="lc-card lc-small-print">No project handbook is registered.</div>'
  let html = ""
  for (const id of ids) {
    const target = targets[id]
    if (!target) continue
    html +=
      '<div class="lc-card ro-card">' +
      cardHead(id, id, target.colour ? [target.colour] : []) +
      textRow("Description", target.description) +
      listRow("Environments", target.env) +
      listRow("Skills", target.skills) +
      listRow("Domains", target.domains) +
      textRow("Rules file", target.rules) +
      textRow("Match", matchText(target.match)) +
      scopeBlock("Project handbook", target.scopes?.develop) +
      scopeBlock("Usage manual", target.scopes?.use) +
      instructionList(target.conditionalInstructions) +
      "</div>"
  }
  return html
}

/** The craft domains of the registry, as plain text. */
function domainTab(registry: TargetRegistry): string {
  const domains = registry.domains ?? {}
  const ids = Object.keys(domains)
  if (!ids.length) return '<div class="lc-card lc-small-print">No craft domain is registered.</div>'
  let html = ""
  for (const id of ids) {
    const domain: DomainSpec | undefined = domains[id]
    if (!domain) continue
    html +=
      '<div class="lc-card ro-card">' +
      cardHead(id, id, []) +
      textRow("Description", domain.description) +
      listRow("Environments", domain.env) +
      listRow("Skills", domain.skills) +
      textRow("Rules file", domain.rules) +
      textRow("Match", matchText(domain.match)) +
      instructionList(domain.conditionalInstructions) +
      "</div>"
  }
  return html
}

/** The skills of the registry, as plain text. */
function skillsTab(skills: readonly StudioSkill[]): string {
  if (!skills.length) return '<div class="lc-card lc-small-print">No skill is registered.</div>'
  let html = ""
  for (const skill of skills) {
    const marks = [scopeText(skill.scope)]
    if (skill.orphan) marks.push("no scope names it")
    const forms = {
      full: skill.forms.full?.text ?? "",
      brief: skill.forms.brief?.text ?? "",
      nudge: skill.forms.nudge?.text ?? "",
    }
    html +=
      '<div class="lc-card ro-card">' +
      cardHead(skill.id, skill.path, marks) +
      textRow("Description", skill.description) +
      textRow("Priority", skill.priority) +
      textRow("Needed", skill.situation ? "when " + skill.situation : "with its scope") +
      textRow("Triggers", skill.triggers.map(triggerText).join(" · ")) +
      formsBlock(forms) +
      "</div>"
  }
  return html
}

/**
 * The read-only variant of the editing tabs of the studio.
 *
 * The tabs are rendered from the registry and from the skills of the config dir, so that
 * the served page of the view-only studio holds no control at all.
 */
export function renderReadOnlyTabs(registry: TargetRegistry, skills: readonly StudioSkill[]): ReadOnlyTabs {
  return {
    general: generalTab(registry),
    targets: targetTab(registry),
    domains: domainTab(registry),
    skills: skillsTab(skills),
  }
}

/**
 * The read-only tabs as a script literal, ready to be embedded in a script tag.
 *
 * The closing tag of a script may not appear inside a script: a rule of the registry
 * that carries it would end the script of the page. The slash of the tag is escaped
 * here, so that the page cannot be broken by a rule.
 */
export function readOnlyTabsScript(registry: TargetRegistry, skills: readonly StudioSkill[]): string {
  return JSON.stringify(renderReadOnlyTabs(registry, skills)).split("</").join("<\\/")
}
