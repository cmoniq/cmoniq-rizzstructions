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

# Check deterministic instruction adherence (`followed`, `not-followed`, `not-needed`, `unmeasurable`) across session histories and archive, plus per-author-session adherence-check results from `cmon-logging` archives (`checks` in JSON, `Adherence checks:` in text)
rizzstructions adherence --json
rizzstructions adherence --since 2026-12-26 --json
```

The `Adherence checks` section (`checks` array in `--json`) reads check results from the `cmon-logging` archives (honouring `--since` and `--rizz`) and reports for each check (`check`, `rizzId`, `where`):

- `failed` (`delivered` / `notDelivered`): author sessions with at least one `failed` result (even if a later retry passed), split by whether the rizz was delivered in that author session before the first counted result.
- `passed` (`delivered` / `notDelivered`): author sessions with a `passed` result and no `failed` result, split the same way (multiple runs on one landing count once per author session).
- `errors`: count of `error` check results (never counted as `failed`).
- `noAuthorSession`: count of `passed`/`failed` check results without an `author_session`. `not-applicable` results are ignored.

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
# Print the read-only guide for the handbook of a project (git root, nested monorepo subdir, or plain
# folder): its procedures, its rule files and the exact commands that write and verify.
# A directory that only holds projects gets the list of them instead
rizzstructions onboard [dir] [--id <project-id>] [--config <dir>] [--json]

# Check what is still open: a handbook matches, its paths exist, every placeholder of the templates is
# replaced, every section of a rule file has a quote or a reason, every quote occurs in its file, every
# file, folder and command at which a rule may belong has a quote or a reason, every rule that would have
# shown up at many of the last commits has a reason, and every conditional instruction arrives for its
# `example`; exit code 0 means that nothing is open
rizzstructions onboard <dir> --check [--config <dir>] [--json]

# Write or remove a project handbook; `targets set` replaces the whole handbook, so change a part of
# one in the `targets.json` of the playbook and run `rizzstructions onboard <dir> --check`
rizzstructions targets set <id> --stdin < target.json
rizzstructions targets remove <id> --json

# List, upsert (writes registry entry + skill body), or remove skills
rizzstructions skill list --json
rizzstructions skill set <id> --stdin < skill.json
rizzstructions skill remove <id> --json
```

A rule that the project already has goes into the list `ruleFiles` of the document, word for word and with
one place: `{ "file": "AGENTS.md", "quote": "<the rule>", "path": "<file or folder>" }`, or `"command"` or
`"text"` in place of `"path"`. A `"text"` is for a rule about what an agent writes: characters that stand in every
forbidden line and in no allowed one. The quote then arrives after a call has written them, and only in a git
repository. `targets set` writes the conditional instruction that shows the quote there, and it completes a quote
that begins or ends inside a sentence or a table row. A section without such
a rule gets `{ "file": "AGENTS.md", "section": "<the heading>", "reason": "<why>" }`; a file without a heading,
or a folder whose rule files hold no such rule, gets the same without `"section"`. Once every section has its
answer, `--check` asks about the files, folders and commands at which no rule shows up. Read the sections that it
names again. Then add the rule that belongs there, or `{ "path": "<file or folder>", "reason": "<why>" }`, or the
same with `"command"` in place of `"path"`.

A rule belongs to one step of the work, such as running a command or writing a text. When a rule would have shown
up at many of the last commits, `--check` asks for that step. Give the rule the `command`, the `path` or the `text`
of the step. If every change at its place needs the rule, keep the place and add `"reason": "<why>"` to the rule.

Give every other conditional instruction of a handbook that waits for a command, a path or a written text the
case at which it has to arrive: `"example": { "command": "npm run migrate" }`,
`"example": { "path": "src/api/orders.ts" }` or `"example": { "text": "const id = value as any" }`. `--check` tries the conditional instruction with it.

A skill of a domain or handbook comes along with it, or it waits for its situation. Give the entry a
`situation` ("you fix a bug") and `triggers` when only a part of the work needs the skill: the rules
then list it, and it arrives when a trigger matches or the focus names it. Prefer `pathContains` and
`commandMatches`. Use `requestMatches`, the agent's own record of an open request, when no file and no
command shows the situation.

## 5. Verification Checklist After Edits

1. Run `rizzstructions validate --json` (and pass `--project-dir <dir>` when authoring or editing a project handbook to verify cited repo paths exist and post-edit hooks/briefs stay free of unfiltered whole-repo commands) and confirm `ok: true`.
2. After a change of a project handbook, run `rizzstructions onboard <dir> --check` until it ends with exit code 0; every open step comes with its cause and the next command.
3. Run `rizzstructions targets test --text "..." --path "..." --json` to verify the routing of a prompt or a path.
4. For visual inspection without editing risk, launch `rizzstructions ui --view-only`.
