/**
 * The registries of the tests of the studio.
 *
 * The fixture of the studio itself, the one with the two scopes of a project handbook and the
 * one with the craft domains: the suites of the studio speak of the same registries.
 */

import type { TargetRegistry } from "../src/index.js"

/** The entries of skills with a brief and a nudge: a scope may only name a skill that has one. */
export function skillEntriesOf(...ids: readonly string[]): NonNullable<TargetRegistry["skills"]> {
  return Object.fromEntries(ids.map((id) => [id, { brief: `Follow ${id}.`, nudge: `${id}.` }]))
}

export const BASE_REGISTRY: TargetRegistry = {
  skills: skillEntriesOf("follow-simons-conventions"),
  general: {
    alwaysSkills: ["follow-simons-conventions"],
    reminders: [
      { id: "precise", title: "PRECISE CHANGES", enabled: true, forms: { full: "Long precise rule.", brief: "Long precise rule.", nudge: "Short precise." } },
      { id: "breath", title: "BREATH & ALIGN", enabled: true, forms: { full: "Long breath only.", brief: "Long breath only.", nudge: "Long breath only." } },
    ],
  },
  targets: {
    board: {
      colour: "error",
      description: "Odroid board `homelab-host` (192.0.2.10).",
      match: { hosts: ["192.0.2.10"] },
    },
  },
}

export const SCOPED_REGISTRY: TargetRegistry = {
  skills: skillEntriesOf("follow-simons-conventions", "marvin-requirements", "communicate-with-marvin", "use-rattorney", "legacy-skill"),
  general: { alwaysSkills: ["follow-simons-conventions"] },
  targets: {
    marvin: {
      colour: "accent",
      description: "Marvin — the personal assistant.",
      scopes: {
        develop: {
          rules: "targets/marvin/AGENTS.md", rulesBrief: "Follow Marvin development conventions.", rulesNudge: "Marvin dev rules.",
          skills: ["marvin-requirements"],
          match: { paths: ["configs/personal-hermes-stack"], keywords: ["radicale"] },
          conditionalInstructions: [
            { id: "marvin-instruction", label: "marvin rules", on: "prompt", forms: { full: "Keep the Marvin rules.", brief: "Keep the Marvin rules.", nudge: "Keep the Marvin rules." } },
          ],
        },
        use: {
          rules: "targets/marvin/USE.md", rulesBrief: "Reach Marvin over the bridge API.", rulesNudge: "Use Marvin bridge.",
          skills: ["communicate-with-marvin"],
          match: { keywords: ["ping marvin"] },
          conditionalInstructions: [
            { id: "marvin-use-instruction", label: "marvin tool", on: "prompt", forms: { full: "Reach Marvin over the bridge.", brief: "Reach Marvin over the bridge.", nudge: "Reach Marvin over the bridge." } },
          ],
        },
      },
    },
    rattorney: {
      colour: "info",
      description: "The request contract of Simon.",
      scopes: {
        use: {
          skills: ["use-rattorney"],
          match: { keywords: ["rattorney"] },
        },
      },
    },
    legacy: {
      colour: "base",
      description: "A project handbook that knows nothing about scopes.",
      rules: "targets/legacy/AGENTS.md", rulesBrief: "Follow legacy project conventions.", rulesNudge: "Legacy rules.",
      skills: ["legacy-skill"],
    },
  },
}

/** A registry that carries a domain and a project handbook that brings it along. Proves TST-RIZ-002, TST-RIZ-008, TST-RIZ-024, TST-RIZ-025 — the system requirements whose proof this suite carries. */
export const DOMAIN_REGISTRY: TargetRegistry = {
  skills: skillEntriesOf("follow-simons-conventions", "design-craft"),
  general: { alwaysSkills: ["follow-simons-conventions"] },
  domains: {
    "web-design": {
      description: "Web design principles.",
      rules: "domains/web-design/AGENTS.md", rulesBrief: "Apply web-design layout and contrast rules.", rulesNudge: "Web design craft.",
      skills: ["design-craft"],
      match: { keywords: ["css layout", "web design"] },
      conditionalInstructions: [{ id: "d1", label: "design", on: "prompt", forms: { full: "Design well.", brief: "Design well.", nudge: "Design well." } }],
    },
    "silent-domain": {
      description: "A domain without hints: it waits to be named.",
      skills: [],
    },
  },
  targets: {
    board: {
      colour: "base",
      description: "The board.",
      match: { hosts: ["192.0.2.10"] },
      domains: ["web-design"],
    },
  },
}
