<!-- generated: public-kit.docs-breadcrumb -->
<p align="left">
  <img src="../assets/icon.svg" alt="rizzstructions" width="28" height="28" align="absmiddle" />
  &nbsp;&nbsp;
  <a href="../README.md">README</a> &nbsp;/&nbsp; <a href="quickstart.md">Quickstart</a> &nbsp;/&nbsp; <strong>Technical Reference</strong> &nbsp;/&nbsp; <a href="../llms.txt"><code>llms.txt</code></a>
</p>
<!-- /generated -->

# rizzstructions Technical Reference

Complete CLI commands and flags, 3-form prompt model, delivery rules, activation windows, 3-layer target identification, scopes, `rizzplay` governance, focus profiles, and Studio UI for `@cmoniq/cmoniq-rizzstructions`.

<!-- generated: public-kit.reference-jump -->
> **Jump to:** [CLI Commands](#cli-commands) · [Configuration Resolution](#configuration-resolution) · [Prompt Model & Activation Windows](#prompt-model--activation-windows) · [3-Layer Target Identification & Scopes](#3-layer-target-identification--scopes) · [Live State Service API (POST /state)](#live-state-service-api-post-state) · [Delivery Across IDEs](#delivery-across-ides)
<!-- /generated -->

---

## CLI Commands

### Lifecycle & Setup

| Command | Flags | Description |
| :--- | :--- | :--- |
| `rizzstructions init` | `--dir <path>`, `--packs <id1,id2>`, `--ide auto\|opencode\|claude-code\|antigravity\|codex\|none`, `--yes`, `--force`, `--json` | Write starter playbook, register in `~/.config/cmoniq/cmoniq-tools.json`, and install IDE plugin slots; a file that the playbook already holds stays as it is unless `--force` is given; for Codex, also register the plugin through `codex plugin` and name the trust step (`/hooks`) that is left to you |
| `rizzstructions update` | `--config <dir>`, `--json` | Re-apply IDE wiring and tools-registry entry without touching playbook files; an IDE that runs its own copy of the plugin (Codex) registers it again |
| `rizzstructions doctor` | `--config <dir>`, `--json` | Verify playbook validity, registry entry, IDE plugin slots (for Codex also registration and hook trust), and service health |
| `rizzstructions uninstall` | `--purge`, `--config <dir>`, `--json` | Remove registry entry and plugin wiring (`--purge` also deletes playbook directory) |
| `rizzstructions telemetry` | `status\|preview\|enable\|mute\|disable\|reset-id`, `--json` | Inspect, preview, enable, mute, disable, or rotate optional anonymous telemetry (`dailyPulse` defaults to off) |
| `rizzstructions feedback` | `--rating 1-5`, `--category <cat>`, `--summary <text>`, `--origin human\|agent_assisted`, `--dry-run\|--send`, `--json` | Preview (default) or send redacted voluntary product feedback |
| `rizzstructions packs` | `--json` | Print the catalog of available neutral starter packs |
| `rizzstructions version` | — | Print the CLI version |
| `rizzstructions help` | — | Print full CLI usage |

### Playbook & Governance

Every registry command shares the validation and write path of Studio UI and prints JSON on `stdout` with `--json` (diagnostics stay on `stderr`).

| Command | Flags | Description |
| :--- | :--- | :--- |
| `rizzstructions validate` | `--config <dir>`, `--file <path>`, `--json` | Validate `targets.json`: its shape, that every text has its three forms (also every skill that a handbook, a usage manual, a craft domain or the general layer names), that every trigger and until names known conditions, and that every `match` hint is a list of names |
| `rizzstructions onboard [dir]` | `--id <project-id>`, `--config <dir>`, `--json` | Inspect a project directory read-only (git root, nested monorepo subdir, or non-git folder) without calling a model and print exact playbook write and verification commands |
| `rizzstructions reminder list\|enable\|disable\|set\|remove [<id>]` | `--config <dir>`, `--json` | Manage general-layer reminders (`set` reads `--json` or `--stdin`) |
| `rizzstructions domain list\|enable\|disable\|set\|remove [<id>]` | `--config <dir>`, `--json` | Manage cross-project craft domains |
| `rizzstructions skill list\|set\|remove [<id>]` | `--config <dir>`, `--json` | Manage playbook skills and their markdown bodies (`remove` also takes the skill out of every scope that names it) |
| `rizzstructions targets list\|test\|describe\|set\|remove [<id>]` | `--config <dir>`, `--json` | Manage project handbooks and dry-run routing (`test`) |
| `rizzstructions adopt <path-to-SKILL.md>` | `--domain <id>`, `--target <id>`, `--brief <text>`, `--nudge <text>`, `--priority low\|normal\|high\|critical`, `--trigger <json>`, `--remove-native`, `--json` | Import a native `SKILL.md` into the playbook |
| `rizzstructions adopt <tool>` | `--json` | Delegate a Cmoniq tool's skills to `rizzstructions` via its compiled `rizzplay` |
| `rizzstructions unadopt <tool>` | `--ide auto\|<ide>[,<ide>]`, `--json` | Restore a Cmoniq tool's standalone native IDE skills |
| `rizzstructions rizzplays list` | `--json` | List loaded compiled `rizzplay` files from sibling tools |
| `rizzstructions rizzplays show <tool>` | `--surface tools+cli\|cli`, `--json` | Inspect a tool's compiled `rizzplay` entries |

### Runtime, Focus & Studio

| Command | Flags | Description |
| :--- | :--- | :--- |
| `rizzstructions focus` | `--session <id>`, `--abilities <name>` (repeatable), `--requests <id>` | Set active session focus abilities |
| `rizzstructions mcp` | `--config <dir>` | Start the stdio MCP server exposing `focus_work` only when `focusWorkOwner` is `"rizzstructions"` (when `cmoniq-tools.json` exists and `rattorney` is absent or disabled, or standalone without a registry; resolves session via `ide-adapter`'s `agentSessionOf`) |
| `rizzstructions ide` | `<mcp\|tools\|settings> <command> [options]` | Manage IDE MCP wiring, agent permissions, and Cmoniq registry toggles; the commands are delegated to `@cmoniq/cmoniq-ide-adapter` |
| `rizzstructions hook` | `--event pre-tool\|post-tool\|prompt`, `--tool <name>`, `--path <file>`, `--command <line>`, `--prompt <text>`, `--repo <name>`, `--cwd <dir>`, `--config <dir>`, `--stdin`, `--json` | Evaluate conditional instructions for a single hook event |
| `rizzstructions serve` | `--host <h>`, `--port <p>`, `--config <dir>` | Run the local HTTP hook/evaluation service |
| `rizzstructions trace` | `--session <id>`, `--tail <n>`, `--log <path>`, `--json` | Inspect recent delivery trace entries |
| `rizzstructions ui` | `--host <h>`, `--port <p>`, `--config <dir>`, `--no-open`, `--view-only` | Start Playbook Studio (registry matrix, dry-run tester, Rizzdecks, Live Context Mix). The tab "Rizzdecks" shows for every message of a compiled rizzdeck its trigger, its settings, how often it was delivered in the kept histories, and which other tools it reacts to or mentions, and for every tool its verified pairings with other tools |

From a built clone, `scripts/install_systemd_unit.sh [--config <dir>] [--host 127.0.0.1] [--port 4174] [--view-only] [--no-start] [--print-unit]` installs and enables a `Restart=always` loopback `rizzstructions-ui.service` user unit serving `rizzstructions ui --no-open` (probeable at `GET /healthz`).

---

## Configuration Resolution

Playbook rules load in strict precedence order:
1. `--config <dir>`
2. `$RIZZSTRUCTIONS_CONFIG_DIR`
3. `~/.config/rizzstructions` (when it contains `targets.json`)
4. `~/.config/opencode`

Installed tools and single-owner skill governance (`governedBy: "self"` vs. `"rizzstructions"`) are tracked in `~/.config/cmoniq/cmoniq-tools.json` via `@cmoniq/cmoniq-config`.

---

## Prompt Model & Activation Windows

Every reminder, rule file, skill, and conditional instruction shares three forms:
- **`full`** — the complete instruction. It comes when the instruction starts to belong to the session, and again after a compaction.
- **`brief`** — the short version. It comes only when no message can hold the full text, and names the file that does.
- **`nudge`** — one line that points back to a full text the context still holds.

A text is refused, and only that text, when it lacks one of its forms, when its `trigger` or `until` names an unknown condition, or when it has a situation and no trigger that can match (`SRQ-RIZ-044`). `rizzstructions validate`, `doctor`, the studio and every command that saves the playbook name the gap. A running session goes on without the text, gets every other one, and hears once what is missing and why (`<rizzstructions missing="text-refused">`, `SRQ-RIZ-037`). The text arrives as soon as it is complete. A text whose `brief` is longer than a message is left out and named in the same way (`missing="too-long"`).

The conditions of a `trigger` and an `until`: `tools`, `pathContains` and `contractPhases` (lists of words), `commandMatches`, `outputMatches`, `promptMatches` and `requestMatches` (patterns). `requestMatches` looks at what the agent recorded for an open request of the session: its requested action and its expected result, as `rattorney` publishes them. The triggers of a skill may name every condition except `contractPhases`; the ones of a reminder may name them all.

### When an instruction speaks

An instruction comes in full once for every context. While the context holds it, the number of steps that pass changes nothing (`SRQ-RIZ-047`):

| What happens | What comes |
|---|---|
| The instruction starts to belong to the session | its `full` text |
| The `trigger` of a conditional instruction matches again | its `nudge`, at most once per message of the developer |
| The full text changes | the new `full` text |
| The context is compacted | every instruction of the session in `full`; a conditional instruction waits for its next match |

The texts come back after the compaction. While the IDE still prepares it, the agent goes on in its old context, and nothing is said again.

One message holds up to 9,500 bytes at a tool call and 7,500 bytes at a message of the developer (`SRQ-RIZ-037`). When it has no room for every due text, the stronger `priority` goes first (`critical`, `high`, `normal`, `low`) and the others wait for the next message. A text is never cut.

The settings that paced the instructions up to version 0.11 change nothing any more: `tokensPerWindow`, `windowSteps`, `formSplit`, `priorityWeights`, `minSteps`, `promptBytes`, `toolBytes` and `heartbeatInterval` of `attention`, and the `cadence` of an instruction. `rizzstructions doctor` names the ones that a playbook still holds.

### Activation windows

With rattorney, rizzstructions keeps the work in step with its requests:

- **A new message without a reading** brings the request contract: in full once for each context, and as one line after that (`SRQ-RIZ-080`).
- **Every message** shows the active requests, and marks the current one with `← current` when the focus names it and leaves another open request out (`SRQ-RIZ-005`).
- **A file of a repository** that the session changes for the first time is named once, with the question whether an active request needs the change. Files outside a repository are not named.

Triggered prompts stay dormant until their `trigger` matches (carrying a `followUpAction`), and close automatically at `until`: `"step-end"`, `"turn-end"`, `"scope-end"`, or a matching condition. Built-in request-contract instructions gate `requirement-identification` on both `reqcoon` being registered/enabled in `cmoniq-tools.json` and `rattorney`'s `reqcoonLookup` toggle (`SRQ-REQ-081`), and record estimated delivered `tokens` on every ask outcome log line (`SRQ-RIZ-064`).

### Skills that wait for their situation

A domain or a project handbook brings its skills along, or it only lists them. The `situation` of a skill decides which:

```json
"skills": {
  "fix-a-bug": {
    "situation": "you fix a bug or a failing test",
    "triggers": [{ "requestMatches": "\\bbugs?\\b" }],
    "brief": "Reproduce the bug in a failing test before you change the code.",
    "nudge": "No red, no fix."
  }
}
```

- **Without a `situation`**, the skill comes together with its domain or handbook.
- **With a `situation`**, the rules of the domain or handbook end with a list that names every waiting skill and when it is needed. The skill arrives when one of its `triggers` matches or when the focus names it (`skill:<id>`), and it stays as long as its domain or handbook stays.
- **A situation without a usable trigger** is refused. A running session then brings the skill along instead of losing it.

`rizzstructions adopt <SKILL.md> --domain <id> --situation "<when>" --trigger '<json>'` writes such an entry.

### Reminders that wait for their situation

A reminder of the general layer or of a rizzplay can wait in the same way:

```json
"general": {
  "reminders": [{
    "id": "keep-docs-in-sync",
    "title": "KEEP DOCS IN SYNC",
    "situation": "you commit a change",
    "triggers": [{ "commandMatches": "git commit" }],
    "forms": { "full": "…", "brief": "…", "nudge": "…" }
  }]
}
```

- **Without a `situation`**, the reminder comes with the first message. A focus that does not name it takes it out of the session.
- **With a `situation`**, it comes when one of its `triggers` matches, whatever the focus names, and stays until the session ends. A focus can bring it earlier (`reminder:<id>`).
- **`"triggers": [{ "contractPhases": ["working"] }]`** means that the work on a request has started: its reading is recorded. A session without a request contract has no such phase, so there the reminder comes with the first message.
- **A situation without a usable trigger**, and triggers without a situation, are refused. A running session names the reminder that is missing.

---

## 3-Layer Target Identification & Scopes

1. **Layer 0 (Focus):** the project handbooks that the focus of the session names (`target:<id>`) join, whatever the other layers say.
2. **Layer 1 (Service-Side Deterministic Signals):** Repository (`1.0`, resolved from nearest enclosing git repo or deepest repo segment), file path (`0.90`), host/IP (`0.85`), claimed task project, and 2+ keyword matches (`0.55`) evaluated in the persistent service in under 1 ms with zero LLM calls — prioritizing changed files (edited, or written by a shell command), explicit hosts, and active task project ahead of session `cwd`, without switching on pure reads. A changed file is matched by its repository and its path alone. While a session has a focus, only its changed files count, and the project stays when the focus changes.
3. **Layer 2 (Optional Tie-Breaker):** Calls a configured model endpoint when Layer 1 is undecided and the session has no focus; always fails open to deterministic layers on error.

Each target supports two scopes plus cross-cutting craft domains:
- **`develop`:** At most one active project handbook being worked on.
- **`use`:** Zero or more usage manuals loaded alongside `develop`: the ones that the focus names (`use:<id>`) and the ones that `scopes.use.match` selects.
- **`domains`:** Cross-project craft domains (0..N active per session) and named `focusProfiles` validated against registered abilities and compiled `rizzplay` skills.

A focus can name a scope of a project only when the scope has something to deliver - rules, a skill, a conditional instruction or an MCP server: `target:<id>` stands for the `develop` scope, `use:<id>` for the `use` scope.

### What selects a usage manual

While a session has a focus, its tool calls select the usage manuals (`SRQ-RIZ-003`). No word of a message does.

| Hint in `scopes.use.match` | Selected by a tool call that |
|---|---|
| `commands` | runs one of these programs - also behind `npx` and the like, in a substitution, or in a script for `bash` or `ssh` |
| `mcpServers` | calls a tool of one of these MCP servers; the servers in `scopes.use.mcpServers` count without being named |
| `hosts` | names one of these hosts as an address, in a command or in another argument (`https://host/page`, `user@host:file`, `docker exec host`) |
| `paths` | changes a file whose path contains one of these |

```json
"cloudflare": {
  "scopes": {
    "use": {
      "skills": ["use-cloudflare"],
      "match": {
        "commands": ["wrangler"],
        "mcpServers": ["cloudflare"],
        "hosts": ["api.cloudflare.com"],
        "paths": ["wrangler.toml"],
        "keywords": ["durable object"]
      }
    }
  }
}
```

- **It stays:** a selected manual belongs to the session until the session ends, also when the focus changes.
- **The first call runs without it:** the manual arrives with the call that selects it.
- **What does not count:** a host in a text that is only written, printed or searched for, and a program or a host in a script for another language (`python3 - <<EOF`).
- **Without a focus**, the words and the paths of the work decide: `keywords`, `hosts` and `paths`.

Only the `use` scope may hold `commands` and `mcpServers`; `rizzstructions validate` refuses them elsewhere.

Every hint is a list of names, also for a single one (`"hosts": ["personal-hermes"]`). In another shape the hint selects nothing: `rizzstructions validate` refuses it, and a running session hears of it once (`<rizzstructions missing="hint-refused">`).

---

## Live State Service API (`POST /state`)

`rizzstructions serve` binds exclusively to loopback (`127.0.0.1`) and announces `{ "url", "pid" }` in `$XDG_STATE_HOME/rizzstructions/service.json` (fallback `~/.local/state/rizzstructions/service.json`, overridable via `$RIZZSTRUCTIONS_SERVICE_URL`). Sibling tools publish structured state fail-open and never embed IDE-specific prompt glue:

| Route | Purpose |
| :--- | :--- |
| `POST /state` | Publish per-session state (`{ program, session, namespace, value, notify? }`, `SRQ-RIZ-040`) or machine-wide state (`{ program, scope: "machine", namespace, value }`) |
| `GET /state` | Inspect stored state (`?program=<p>&session=<s>&namespace=<ns>` or `?scope=machine&namespace=<ns>`) |
| `POST /event` | Evaluate active rules and conditional instructions for hook moments (`prompt`, `pre-tool`, `post-tool`, `compaction`, `compaction-before`, `session-created`, `session-deleted`) |
| `POST /identify` | Run 3-layer target identification for a session work item |
| `GET /moments` | Stream recent session moments for a program |
| `GET /healthz` | Return `{ ok: true, pid, startedAt, sessions }` |

The service keeps the last `contract` of every session in `contracts.json` beside `service.json`, for two days after its publication. So a restart of the service loses neither the open requests nor the focus of a running session.

It also writes down which texts the context of a session already holds: one file per session in `session-memory/`, kept for two days after the last event of the session. So a restart does not bring a text a second time. A handbook or an instruction that changed in the meantime comes in full, and so does every text after a compaction that happened while the service was down.

Built-in state-driven rules include `rattorney`'s session contract and task focus (`namespace: "contract"`, `"work-focus"`) and `quotapus`'s dismissible low-noise subscription-switch nudge (`scope: "machine"`, `namespace: "quota-advice"`, `SRQ-RIZ-079`). Full wire specification: `https://cmoniq.eu/docs/interoperability/live-state-and-nudges/`.

---

## Delivery Across IDEs

The engine emits into one abstract transcript channel; `@cmoniq/cmoniq-ide-adapter` translates delivery natively per IDE (`synthetic` messages in OpenCode, `additionalContext` in Claude Code, `injectSteps` in Antigravity, and hook responses in Codex) without editing user IDE configuration files. Section context markers (`Informative note to all agents: ...`) are emitted only when `squirrelevant` is registered and enabled in `cmoniq-tools.json` (and the IDE supports context marks), saving tokens on standalone setups. On events where an IDE declares `canSay: false` (Antigravity tool hooks, Codex `PostCompact`), `rizzstructions` observes signals, trackers, and compaction resets silently (`observeOnly`) and flushes queued reminders or lean compaction recovery on the next speakable hook.

<!-- generated: public-kit.docs-footer -->
---

<p align="center">
  <a href="quickstart.md">&larr; Back to Quickstart</a> &nbsp;&middot;&nbsp; <a href="../README.md">README</a>
  <br /><br />
  <img src="../assets/cmoniq-wordmark.svg" alt="Cmoniq" height="20" />
</p>
<!-- /generated -->
