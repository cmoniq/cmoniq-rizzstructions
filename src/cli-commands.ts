import { AGENTIC_IDES } from "@cmoniq/cmoniq-ide-adapter"
import type { LevelNode } from "./cli-levels.js"
import { INSTRUCTION_EVENTS } from "./cli-instruction-events.js"
import { HELP_TEXT } from "./cli-help.js"
import { RIZZSTRUCTIONS_FEEDBACK_LEVEL, RIZZSTRUCTIONS_TELEMETRY_LEVEL } from "./lifecycle/telemetry.js"

/**
 * The levels of the command line.
 *
 * Every command knows the words below it and the flags it takes, so that the usage of a
 * level can be printed and a word the level does not know can be refused by its name.
 */
export const LEVELS: LevelNode = {
  name: "rizzstructions",
  summary: "the conditional instruction engine and the adapter of the hosts",
  usage: HELP_TEXT,
  flags: ["--version", "-v"],
  children: [
    {
      name: "version",
      summary: "print the version",
      usage: "",
      flags: [],
      children: [],
    },
    {
      name: "ui",
      summary: "serve the studio of the registry",
      usage: "[--host <h>] [--port <p>] [--config <dir>] [--no-open] [--view-only]",
      flags: ["--host", "--port", "--config", "--no-open", "--view-only"],
      children: [],
    },
    {
      name: "focus",
      summary: "name the work a session needs",
      usage: "--session <id> --abilities <name> [--abilities <name>...] [--requests <id>]",
      flags: ["--session", "--abilities", "--requests"],
      children: [],
    },
    {
      name: "mcp",
      summary: "serve the mcp server of the focus",
      usage: "[--config <dir>]",
      flags: ["--config"],
      children: [],
    },
    {
      name: "ide",
      summary: "manage IDE MCP wiring, permissions, and Cmoniq registry toggles",
      usage: "<mcp|tools|settings> <command> [options]",
      flags: [],
      children: [],
    },
    {
      name: "serve",
      summary: "serve the service of the machine",
      usage: "[--host <h>] [--port <p>] [--config <dir>]",
      flags: ["--host", "--port", "--config"],
      children: [],
    },
    {
      name: "trace",
      summary: "print the trace of the moments, or the opening-footprint summary with --opening",
      usage: "[--session <id>] [--tail <n>] [--history <dir>] [--opening] [--json]",
      flags: ["--session", "--tail", "--history", "--opening", "--json"],
      children: [],
    },
    {
      name: "adherence",
      summary: "evaluate whether delivered rizzes were followed across session histories and archive",
      usage: "[--rizz <id>] [--since <YYYY-MM-DD>] [--history <dir>] [--config <dir>] [--json]",
      flags: ["--rizz", "--since", "--history", "--config", "--json"],
      children: [],
    },
    {
      name: "targets",
      summary: "the targets of the registry",
      usage: "<list|test|describe|set|remove>",
      flags: ["--config"],
      children: [
        {
          name: "list",
          summary: "list the targets of the registry",
          usage: "[--config <dir>] [--json]",
          flags: ["--config", "--json"],
          children: [],
        },
        {
          name: "test",
          summary: "show the target that a text would choose",
          usage: '--text <prompt> [--path <file>] [--project-dir <dir>] [--repo <name>] [--config <dir>] [--json]',
          flags: ["--text", "--path", "--project-dir", "--repo", "--config", "--json"],
          children: [],
        },
        {
          name: "describe",
          summary: "describe one target of the registry",
          usage: "<target> [--config <dir>] [--json]",
          flags: ["--config", "--json"],
          children: [],
        },
        {
          name: "set",
          summary: "write a target into the registry",
          usage: "<id> --json <json>|--stdin [--config <dir>]",
          flags: ["--config", "--json", "--stdin"],
          children: [],
        },
        {
          name: "remove",
          summary: "take a target out of the registry",
          usage: "<id> [--config <dir>] [--json]",
          flags: ["--config", "--json"],
          children: [],
        },
      ],
    },
    {
      name: "validate",
      summary: "check the registry of a config dir",
      usage: "[--config <dir>] [--file <path>] [--project-dir <dir>] [--check-briefs] [--json]",
      flags: ["--config", "--file", "--project-dir", "--check-briefs", "--json"],
      children: [],
    },
    {
      name: "reminder",
      summary: "the reminders of the registry",
      usage: "<list|enable|disable|set|remove>",
      flags: ["--config"],
      children: [
        {
          name: "list",
          summary: "list the reminders of the registry",
          usage: "[--config <dir>] [--json]",
          flags: ["--config", "--json"],
          children: [],
        },
        {
          name: "enable",
          summary: "enable a reminders of the registry",
          usage: "<id> [--config <dir>] [--json]",
          flags: ["--config", "--json"],
          children: [],
        },
        {
          name: "disable",
          summary: "disable a reminders of the registry",
          usage: "<id> [--config <dir>] [--json]",
          flags: ["--config", "--json"],
          children: [],
        },
        {
          name: "set",
          summary: "write a reminders into the registry",
          usage: "<id> --json <json>|--stdin [--config <dir>]",
          flags: ["--config", "--json", "--stdin"],
          children: [],
        },
        {
          name: "remove",
          summary: "take a reminders out of the registry",
          usage: "<id> [--config <dir>] [--json]",
          flags: ["--config", "--json"],
          children: [],
        },
      ],
    },
    {
      name: "domain",
      summary: "the domains of the registry",
      usage: "<list|enable|disable|set|remove>",
      flags: ["--config"],
      children: [
        {
          name: "list",
          summary: "list the domains of the registry",
          usage: "[--config <dir>] [--json]",
          flags: ["--config", "--json"],
          children: [],
        },
        {
          name: "enable",
          summary: "enable a domains of the registry",
          usage: "<id> [--config <dir>] [--json]",
          flags: ["--config", "--json"],
          children: [],
        },
        {
          name: "disable",
          summary: "disable a domains of the registry",
          usage: "<id> [--config <dir>] [--json]",
          flags: ["--config", "--json"],
          children: [],
        },
        {
          name: "set",
          summary: "write a domains into the registry",
          usage: "<id> --json <json>|--stdin [--config <dir>]",
          flags: ["--config", "--json", "--stdin"],
          children: [],
        },
        {
          name: "remove",
          summary: "take a domains out of the registry",
          usage: "<id> [--config <dir>] [--json]",
          flags: ["--config", "--json"],
          children: [],
        },
      ],
    },
    {
      name: "skill",
      summary: "the skills of the registry",
      usage: "<list|set|remove>",
      flags: ["--config"],
      children: [
        {
          name: "list",
          summary: "list the skills of the registry",
          usage: "[--config <dir>] [--json]",
          flags: ["--config", "--json"],
          children: [],
        },
        {
          name: "set",
          summary: "write a skill into the registry and write its body",
          usage: "<id> --json <json>|--stdin [--config <dir>]",
          flags: ["--config", "--json", "--stdin"],
          children: [],
        },
        {
          name: "remove",
          summary: "take a skill out of the registry and delete its body",
          usage: "<id> [--config <dir>] [--json]",
          flags: ["--config", "--json"],
          children: [],
        },
      ],
    },
    {
      name: "adopt",
      summary: "take a native skill file or the skills of a tool into the hands of rizzstructions",
      usage:
        "<path-to-SKILL.md>|<tool> [--domain <id> | --target <id>] [--brief <text>] [--nudge <text>]" +
        " [--priority low|normal|high|critical] [--situation <text>] [--trigger <json>] [--remove-native]" +
        " [--config <dir>] [--json]",
      flags: [
        "--config",
        "--domain",
        "--target",
        "--brief",
        "--nudge",
        "--priority",
        "--situation",
        "--trigger",
        "--remove-native",
        "--json",
      ],
      children: [],
    },
    {
      name: "unadopt",
      summary: "give the skills of a tool back to the tool itself",
      usage: "<tool> [--ide auto|<ide>[,<ide]>] [--json]",
      flags: ["--ide", "--json"],
      children: [],
    },
    {
      name: "hook",
      summary: "the instructions that apply to one moment of a session",
      usage:
        `--event <${INSTRUCTION_EVENTS.join("|")}> [--tool <name>] [--path <file>] [--command <line>]` +
        ` [--prompt <text>] [--repo <name>] [--cwd <dir>] [--config <dir>] [--stdin] [--json]`,
      flags: [
        "--event",
        "--tool",
        "--path",
        "--command",
        "--prompt",
        "--repo",
        "--cwd",
        "--config",
        "--stdin",
        "--json",
      ],
      children: [],
    },
    {
      name: "init",
      summary: "install rizzstructions on the machine",
      usage:
        `[--dir <path>] [--packs <id1,id2>] [--ide auto|${AGENTIC_IDES.join("|")}|none] [--yes] [--force] [--json]`,
      flags: ["--dir", "--packs", "--ide", "--yes", "--force", "--json"],
      children: [],
    },
    {
      name: "doctor",
      summary: "check the installation of rizzstructions",
      usage: "[--config <dir>] [--json]",
      flags: ["--config", "--json"],
      children: [],
    },
    {
      name: "update",
      summary: "bring the machine to the current version of rizzstructions",
      usage: "[--config <dir>] [--json]",
      flags: ["--config", "--json"],
      children: [],
    },
    {
      name: "uninstall",
      summary: "remove rizzstructions from the machine",
      usage: "[--purge] [--config <dir>] [--json]",
      flags: ["--purge", "--config", "--json"],
      children: [],
    },
    {
      name: "packs",
      summary: "print the catalogue of the starter packs",
      usage: "[--json]",
      flags: ["--json"],
      children: [],
    },
    {
      name: "onboard",
      summary: "print the read-only guide for the handbook of a project, or check what is still open",
      usage: "[dir] [--id <project-id> | --check] [--config <dir>] [--json]",
      flags: ["--id", "--check", "--config", "--json"],
      children: [],
    },
    {
      name: "rizzplays",
      summary: "the compiled rizzplays of the governed tools",
      usage: "<list|show>",
      flags: [],
      children: [
        {
          name: "list",
          summary: "compile the rizzplays of the governed tools and list them",
          usage: "[--json]",
          flags: ["--json"],
          children: [],
        },
        {
          name: "show",
          summary: "print the stored rizzplay of a tool",
          usage: "<tool> [--surface tools+cli|cli] [--json]",
          flags: ["--surface", "--json"],
          children: [],
        },
      ],
    },
    RIZZSTRUCTIONS_TELEMETRY_LEVEL,
    RIZZSTRUCTIONS_FEEDBACK_LEVEL,
    {
      name: "help",
      summary: "print the usage of the tool",
      usage: "",
      flags: [],
      children: [],
    },
  ],
}

/** The flags that take a value — the value belongs to the flag and is no word. */
export const VALUE_FLAGS: readonly string[] = [
  "--config", "--port", "--host", "--session", "--abilities", "--requests",
  "--tail", "--history", "--rizz", "--text", "--path", "--repo", "--event", "--tool",
  "--command", "--prompt", "--cwd", "--dir", "--packs", "--id", "--ide",
  "--file", "--project-dir", "--domain", "--target", "--brief", "--nudge", "--priority",
  "--situation", "--trigger", "--surface", "--rating", "--category", "--summary",
  "--origin", "--event-code",
]
