/**
 * The palette of the telemetry: the colour of a scope and the columns of the live view.
 *
 * The live view and the historic timeline read the same palette, so that the two views of one
 * session speak the same colour. The palette holds the data and the shared rules of the
 * encoding; the views draw with them and nothing else.
 */

/** The kinds of scope a session has. */
export type ScopeKind = "general" | "projectHandbook" | "usageManual" | "craftDomain"

/** The colour of a kind of scope. */
export interface ScopeColour {
  /** The name the view shows. */
  readonly label: string
  /** The hue of the colour, in degrees. */
  readonly hue: number
  /** The saturation of the colour, in percent. */
  readonly saturation: number
  /** The lightness of the colour, in percent. */
  readonly lightness: number
}

/** The colour of every kind of scope. */
const SCOPE_COLOURS: Record<ScopeKind, ScopeColour> = {
  general: { label: "General", hue: 205, saturation: 72, lightness: 62 },
  projectHandbook: { label: "Project handbook", hue: 152, saturation: 62, lightness: 48 },
  usageManual: { label: "Usage manual", hue: 32, saturation: 82, lightness: 56 },
  craftDomain: { label: "Craft domain", hue: 288, saturation: 64, lightness: 64 },
}

/** How strongly the delivery of a form stands out in the timeline. */
const FORM_HEAT: Record<string, number> = {
  full: 1,
  brief: 0.6,
  nudge: 0.3,
  notice: 0.2,
}

/**
 * The columns of the live view, from left to right.
 *
 * The order is fixed: a scope always keeps its column, so that two sessions of the same
 * project are read the same way.
 */
const SCOPE_COLUMNS: { kind: ScopeKind; label: string }[] = [
  { kind: "general", label: "General reminders" },
  { kind: "projectHandbook", label: "Project handbooks" },
  { kind: "usageManual", label: "Usage manuals" },
  { kind: "craftDomain", label: "Craft domains" },
]

/**
 * The shared rules of the encoding, as the browser sees them.
 *
 * The rules live here and not in a view, so that every view of the injections reads the same
 * scope and the same heat.
 */
export const TELEMETRY_VIEW = `
const SCOPE_COLOURS = ${JSON.stringify(SCOPE_COLOURS)};
const FORM_HEAT = ${JSON.stringify(FORM_HEAT)};
const SCOPE_COLUMNS = ${JSON.stringify(SCOPE_COLUMNS)};

/** The kind of scope a prompt belongs to, as the scopes of its session name it. */
function scopeKindOf(scopeId, scopes) {
  if (!scopeId || !scopes) return "general";
  const handbooks = scopes.projectHandbooks || [];
  for (const handbook of handbooks) {
    if (scopeId === handbook || scopeId === "target:" + handbook) return "projectHandbook";
  }
  const manuals = scopes.usageManuals || [];
  for (const manual of manuals) {
    if (scopeId === manual || scopeId === "target:" + manual + ":use") return "usageManual";
  }
  const domains = scopes.craftDomains || [];
  for (const domain of domains) {
    if (scopeId === domain || scopeId === "domain:" + domain) return "craftDomain";
  }
  if (scopeId.indexOf("target:") === 0) {
    return scopeId.slice(-4) === ":use" ? "usageManual" : "projectHandbook";
  }
  if (scopeId.indexOf("domain:") === 0) return "craftDomain";
  return "general";
}

/** The colour of a kind of scope. */
function scopeColourOf(kind) {
  return SCOPE_COLOURS[kind] || SCOPE_COLOURS.general;
}

/** How strongly the delivery of a form stands out. */
function formHeatOf(form) {
  return FORM_HEAT[form] === undefined ? 0.2 : FORM_HEAT[form];
}
`
