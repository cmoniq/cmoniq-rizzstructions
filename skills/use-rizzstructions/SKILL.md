---
name: "use-rizzstructions"
description: "Inspect, test, validate, and manage rizzstructions playbooks (reminders, project handbooks/targets, craft domains, and skills) through the agent-first CLI with --json output."
license: "Apache-2.0"
---

# Use rizzstructions

## Overview

Use this skill for everyday playbook authoring, routing diagnostics, and registry updates with `rizzstructions`. All CLI mutations share the exact same validation and atomic write path as `rizzstructions ui`.

## Playbook Discovery

Commands resolve the playbook directory in this order:
1. `--config <dir>`
2. `$RIZZSTRUCTIONS_CONFIG_DIR`
3. `~/.config/rizzstructions` (when it contains `targets.json`)
4. `~/.config/opencode`

Always pass `--json` on read/mutation commands to receive machine-readable JSON on stdout while keeping human notes on stderr.

## 1. Inspect and Test Routing

```bash
# List registered project handbooks
rizzstructions targets list --json

# Describe one handbook
rizzstructions targets describe <id> --json

# Dry-run deterministic routing for a prompt, edited path, or repo name
rizzstructions targets test --text "<prompt>" --path "<relative/path>" --repo "<repo>" --json

# Validate targets.json (or a specific file with --file)
rizzstructions validate --json

# Inspect recent delivery traces
rizzstructions trace --tail 20 --json

# Check deterministic instruction adherence across session histories and archive (optionally scoped by date)
rizzstructions adherence --json
rizzstructions adherence --since 2026-12-26 --json
```

## 2. Manage General Reminders

```bash
rizzstructions reminder list --json
rizzstructions reminder enable <id> --json
rizzstructions reminder disable <id> --json
rizzstructions reminder set <id> --stdin <<'JSON'
{
  "title": "SHORT TITLE",
  "enabled": true,
  "priority": "normal",
  "situation": "you commit a change",
  "triggers": [{ "commandMatches": "git commit" }],
  "forms": {
    "full": "Full instruction text read once on entry.",
    "brief": "Short version for a text that no message can hold.",
    "nudge": "One-line nudge."
  }
}
JSON
rizzstructions reminder remove <id> --json
```

`situation` and `triggers` are optional and belong together. With them, the reminder comes when one of the triggers matches or when the focus names it; without them, it comes with the first message and stays whatever the focus names. `"contractPhases": ["working"]` stands for the start of the work on a request.

`reminder enable <id>` activates an existing reminder or installs a starter pack reminder (such as `simplicity-first` or `delete-superseded-code`).

## 3. Manage Craft Domains

```bash
rizzstructions domain list --json
rizzstructions domain enable <id> --json
rizzstructions domain disable <id> --json
rizzstructions domain set <id> --stdin <<'JSON'
{
  "description": "Cross-project craft domain summary.",
  "rules": "domains/<id>/AGENTS.md",
  "rulesBrief": "Compressed rules.",
  "rulesNudge": "Short nudge.",
  "match": { "keywords": ["keyword-one", "keyword-two"] }
}
JSON
rizzstructions domain remove <id> --json
```

`domain enable <id>` materializes starter craft domains (`general-development`, `testing-and-reliability`, `requirements-engineering`, `technical-writing`, `web-design`) together with their `AGENTS.md` rule files.

## 4. Manage Project Handbooks (Targets) and Skills

```bash
# Inspect any project directory read-only (git root, nested monorepo subdir, or plain folder)
# and print exact playbook authoring and verification commands
# (also lists hook, CI and release procedures and proposes conditional instructions)
rizzstructions onboard [dir] [--id <project-id>] [--config <dir>] [--json]

# Upsert or remove a project handbook
rizzstructions targets set <id> --stdin < target.json
rizzstructions targets remove <id> --json

# List, upsert (writes registry entry + skill body), or remove skills
rizzstructions skill list --json
rizzstructions skill set <id> --stdin < skill.json
rizzstructions skill remove <id> --json
```

A skill of a domain or handbook comes along with it, or it waits for its situation. Give the entry a
`situation` ("you fix a bug") and `triggers` when only a part of the work needs the skill: the rules
then list it, and it arrives when a trigger matches or the focus names it. Prefer `pathContains` and
`commandMatches`. Use `requestMatches`, the agent's own record of an open request, when no file and no
command shows the situation.

## 5. Verification Checklist After Edits

1. Run `rizzstructions validate --json` (and pass `--project-dir <dir>` when authoring or editing a project handbook to verify cited repo paths exist and post-edit hooks/briefs stay free of unfiltered whole-repo commands) and confirm `ok: true`.
2. Run `rizzstructions targets test --text "..." --path "..." --json` to verify expected routing.
3. For visual inspection without editing risk, launch `rizzstructions ui --view-only`.
