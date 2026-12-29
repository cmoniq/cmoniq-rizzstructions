<!-- generated: public-kit.docs-breadcrumb -->
<p align="left">
  <img src="../assets/icon.svg" alt="rizzstructions" width="28" height="28" align="absmiddle" />
  &nbsp;&nbsp;
  <a href="../README.md">README</a> &nbsp;/&nbsp; <strong>Quickstart</strong> &nbsp;/&nbsp; <a href="reference.md">Technical Reference</a> &nbsp;/&nbsp; <a href="../llms.txt"><code>llms.txt</code></a>
</p>
<!-- /generated -->

# rizzstructions Quickstart

Deliver only the instructions, project handbooks, craft domains, and skills that match your coding agent's current work: in `full` the first time, then as a `brief` or a `nudge`.

## Why rizzstructions

Static root `AGENTS.md` files force a trade-off: keep them tiny and lose project-specific discipline, or grow them large and drown every turn in irrelevant text. `rizzstructions` routes instructions deterministically by repository, edited path, host, or keywords, delivers them through your IDE's native adapter (`opencode`, `claude-code`, `codex`, `antigravity`), and leaves your existing IDE settings untouched.

## 5-Minute Install

Requires Node.js >= 22.

```bash
# 1. Install the CLI
npm install -g @cmoniq/cmoniq-rizzstructions

# 2. See available starter packs (only breath-and-align is enabled by default)
rizzstructions packs

# 3. Initialize your playbook and install detected IDE plugin slots
rizzstructions init --yes

# 4. Verify the installation
rizzstructions doctor --json

# 5. In each project: print the guide for its handbook, write the handbook, then check what is still open
rizzstructions onboard
rizzstructions onboard . --check
```

The last command ends with exit code 0 when nothing is left to do. In a folder that only holds projects, `rizzstructions onboard` lists them with their commands.

Optional flags on `init`:
- `--packs simplicity-first,testing-and-reliability` — opt into neutral craft reminders or domains.
- `--ide opencode,claude-code` or `--ide none` — restrict which IDE plugin slots are installed.
- `--dir <path>` — choose a custom playbook directory (default: `~/.config/rizzstructions`).
- `--force` — replace the files of an existing playbook with the starter texts. Without it, `init` only writes the files that are missing.

`init` never modifies `opencode.json` or `~/.claude/settings.json`; it writes only your playbook directory, `~/.config/cmoniq/cmoniq-tools.json`, and IDE plugin slots.

## Copy-Paste Agent Prompt

Paste this into any coding agent to bootstrap `rizzstructions` in your environment:

```text
Install and initialize @cmoniq/cmoniq-rizzstructions using skills/install-rizzstructions/SKILL.md.
Run `rizzstructions init --yes --json`, then `rizzstructions doctor --json`, and report any failing check with its remediation command.
Once healthy, run `rizzstructions onboard` in this project and follow its guide.
You are done when `rizzstructions onboard <dir> --check` ends with exit code 0, with the directory of the project in place of `<dir>`.
```

## Basic Recipes

### Test routing without changing anything

```bash
rizzstructions targets test --path "services/acme-api/README.md" --text "update billing endpoint" --json
```

### Enable an opt-in reminder or craft domain

```bash
rizzstructions reminder enable simplicity-first --json
rizzstructions domain enable testing-and-reliability --json
```

### Add a project handbook from the CLI

```bash
rizzstructions targets set my-service --stdin <<'JSON'
{
  "description": "Backend API service rules.",
  "colour": "accent",
  "rules": "targets/my-service/AGENTS.md",
  "rulesBrief": "Run npm test before committing and return structured JSON errors.",
  "rulesNudge": "Follow my-service rules and run npm test.",
  "match": {
    "paths": ["services/my-service/"],
    "keywords": ["my-service", "billing endpoint"]
  }
}
JSON
```

### Validate and inspect in the Studio UI

```bash
rizzstructions validate --json
rizzstructions ui --view-only
```

### Uninstall cleanly

```bash
# Unregister the tool while keeping your playbook files
rizzstructions uninstall --json

# Unregister and remove the playbook directory too
rizzstructions uninstall --purge --json
```

## Minimal Example Workspace

See [examples/minimal-consumer/README.md](../examples/minimal-consumer/README.md) for a zero-dependency sample playbook you can validate and test immediately.

<!-- generated: public-kit.docs-footer -->
---

<p align="center">
  <a href="reference.md"><strong>Next: Technical Reference &rarr;</strong></a>
  <br /><br />
  <img src="../assets/cmoniq-wordmark.svg" alt="Cmoniq" height="20" />
</p>
<!-- /generated -->
