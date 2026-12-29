---
name: install-rizzstructions
description: Install, initialize, verify, update, or uninstall @cmoniq/cmoniq-rizzstructions on a developer machine using non-interactive CLI commands with --json output.
license: "Apache-2.0"
---

# Install rizzstructions

Use this skill when installing, initializing, diagnosing, updating, or removing `@cmoniq/cmoniq-rizzstructions`.

## Safety Invariants

- Always pass `--json` to installation commands so structured results stay on stdout and diagnostics stay on stderr.
- Never edit `opencode.json` or `~/.claude/settings.json` manually for `rizzstructions`; `init` writes only the playbook directory, `~/.config/cmoniq/cmoniq-tools.json`, and IDE plugin slots.
- Never pass `--force` to `init` unless the user explicitly asks to overwrite the files of an existing playbook: its `targets.json` and the rules of its domains.

## 1. Install

Requires Node.js >= 22.

```bash
npm install -g @cmoniq/cmoniq-rizzstructions
rizzstructions version
```

## 2. Inspect Starter Packs and Preview

```bash
rizzstructions packs --json
rizzstructions init --json
```

Without `--yes`, `init` refuses safely (exit 1) and prints the exact changes it would make plus the `wayOut` command.

## 3. Initialize

```bash
# Default minimal install (only breath-and-align enabled)
rizzstructions init --yes --json

# With optional neutral craft packs and explicit IDE selection
rizzstructions init --yes --packs simplicity-first,testing-and-reliability --ide auto --json

# Headless / CI / sandbox without IDE slots
rizzstructions init --yes --dir /path/to/playbook --ide none --json
```

## 4. Verify with Doctor

```bash
rizzstructions doctor --json
```

Check every entry in `checks[]`. If a check reports `ok: false`, run its `remediation` command (for example, `rizzstructions serve` if the shared background service is not running yet) and re-run `doctor --json`.

## 5. Set Up the Project

`init` names this step in `nextSteps`: it belongs to every project, not only to the computer.

```bash
rizzstructions onboard /path/to/project           # the guide for the handbook; follow it
rizzstructions onboard /path/to/project --check   # exit code 0: nothing is open
```

Where the directory only holds projects, `onboard` lists them; ask the developer which ones to set up. When `--check` names a step that activates the hooks, pass it on to the developer: an agent cannot do it.

## 6. Update

```bash
npm update -g @cmoniq/cmoniq-rizzstructions
rizzstructions update --json
rizzstructions doctor --json
```

`update` re-applies the parts of the installation that an upgrade changes — the wiring of the IDEs
and the entry of rizzstructions in the tools registry — and it never writes the playbook or its
rules files, the `AGENTS.md` of a domain included, the way `init --force` does. A machine that is up to date is left as it is: the command reports
`nothing changed` and writes no file. Use `--config <dir>` to work on another playbook than the
one of the installation.

## 7. Uninstall

```bash
# Remove tool registration while preserving the playbook directory
rizzstructions uninstall --json

# Remove both tool registration and the playbook directory
rizzstructions uninstall --purge --json
```
