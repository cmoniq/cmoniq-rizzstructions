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
  skills: skillEntriesOf("follow-project-conventions"),
  general: {
    alwaysSkills: ["follow-project-conventions"],
    reminders: [
      { id: "precise", title: "PRECISE CHANGES", enabled: true, forms: { full: "Long precise rule.", brief: "Long precise rule.", nudge: "Short precise." } },
      { id: "breath", title: "BREATH & ALIGN", enabled: true, forms: { full: "Long breath only.", brief: "Long breath only.", nudge: "Long breath only." } },
    ],
  },
  targets: {
    board: {
      colour: "error",
      description: "Homelab board `homelab-host` (192.0.2.10).",
      match: { hosts: ["192.0.2.10"] },
    },
  },
}

export const SCOPED_REGISTRY: TargetRegistry = {
  skills: skillEntriesOf("follow-project-conventions", "maple-requirements", "communicate-with-maple", "use-rattorney", "legacy-skill"),
  general: { alwaysSkills: ["follow-project-conventions"] },
  targets: {
    maple: {
      colour: "accent",
      description: "Maple — the personal assistant.",
      scopes: {
        develop: {
          rules: "targets/maple/AGENTS.md", rulesBrief: "Follow Maple development conventions.", rulesNudge: "Maple dev rules.",
          skills: ["maple-requirements"],
          match: { paths: ["configs/personal-assistant-stack"], keywords: ["radicale"] },
          conditionalInstructions: [
            { id: "maple-instruction", label: "maple rules", on: "prompt", forms: { full: "Keep the Maple rules.", brief: "Keep the Maple rules.", nudge: "Keep the Maple rules." } },
          ],
        },
        use: {
          rules: "targets/maple/USE.md", rulesBrief: "Reach Maple over the bridge API.", rulesNudge: "Use Maple bridge.",
          skills: ["communicate-with-maple"],
          match: { keywords: ["ping maple"] },
          conditionalInstructions: [
            { id: "maple-use-instruction", label: "maple tool", on: "prompt", forms: { full: "Reach Maple over the bridge.", brief: "Reach Maple over the bridge.", nudge: "Reach Maple over the bridge." } },
          ],
        },
      },
    },
    rattorney: {
      colour: "info",
      description: "The request contract of the developer.",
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
  skills: skillEntriesOf("follow-project-conventions", "design-craft"),
  general: { alwaysSkills: ["follow-project-conventions"] },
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
      description: "The remote server.",
      match: { hosts: ["192.0.2.10"] },
      domains: ["web-design"],
    },
  },
}
