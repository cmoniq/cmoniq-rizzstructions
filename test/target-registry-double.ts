/**
 * The registry of the tests of the project handbooks.
 *
 * The fixture is shared by the suites that prove the identification of the work and the view
 * models of the badge: one registry, so both suites speak of the same project handbooks.
 */

import type { TargetRegistry } from "../src/index.js"

export const SAMPLE_REGISTRY: TargetRegistry = {
  general: { description: "Global rules.", alwaysSkills: ["follow-project-conventions"] },
  skills: { "follow-project-conventions": { brief: "Follow conventions brief.", nudge: "Follow conventions." }, "use-portal-qms": { brief: "Portal QMS brief.", nudge: "Follow Portal QMS." } },
  targets: {
    board: {
      colour: "error",
      description: "Homelab board `homelab-host` (192.0.2.10) and repo `homelab-host-docker`.",
      rules: "targets/board/AGENTS.md", rulesBrief: "Brief rules (targets/board/AGENTS.md)", rulesNudge: "Nudge rules (targets/board/AGENTS.md)",
      match: {
        repos: ["homelab-host-docker"],
        hosts: ["192.0.2.10", "homelab-host"],
        keywords: ["forgejo", "wireguard"],
      },
      conditionalInstructions: [
        {
          id: "ssh-one-at-a-time",
          label: "board ssh discipline",
          on: "prompt",
          trigger: { when: { promptMatches: "ssh|192\\.0\\.2\\.10|homelab-host" }, followUpAction: "Run one SSH command at a time on homelab-host." },
          forms: { full: "Run one SSH command at a time on homelab-host.", brief: "Run one SSH command at a time on homelab-host.", nudge: "Run one SSH command at a time on homelab-host." },
        },
      ],
    },
    portal: {
      colour: "info",
      description: "Portal certified medical device PRiM application and Redmine tickets.",
      rules: "targets/portal/AGENTS.md", rulesBrief: "Brief rules (targets/portal/AGENTS.md)", rulesNudge: "Nudge rules (targets/portal/AGENTS.md)",
      skills: ["use-portal-qms"],
      mcpServers: [
        {
          name: "redmine-mcp-server",
          command: ["uvx", "mcp-redmine"],
          environment: { REDMINE_URL: "http://tracker.example.invalid" },
        },
      ],
      match: {
        repos: ["portal-"],
        paths: ["projects/portal-"],
        keywords: ["portal", "prim", "redmine"],
      },
      conditionalInstructions: [
        {
          id: "qms-edit-guard",
          label: "portal QMS reminder",
          on: "prompt",
          trigger: { when: { promptMatches: "java|jsf|prim" }, followUpAction: "Keep the Portal QMS traceability before changing PRiM code." },
          forms: { full: "Remember Portal QMS traceability before changing PRiM code.", brief: "Remember Portal QMS traceability before changing PRiM code.", nudge: "Remember Portal QMS traceability before changing PRiM code." },
        },
      ],
    },
  },
}
