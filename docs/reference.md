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
> **Jump to:** [CLI Commands](#cli-commands) · [Configuration Resolution](#configuration-resolution) · [Prompt Model & Activation Windows](#prompt-model--activation-windows) · [3-Layer Target Identification & Scopes](#3-layer-target-identification--scopes) · [Live State Service API (POST /state)](#live-state-service-api-post-state) · [Collection of Used Texts](#collection-of-used-texts) · [Delivery Across IDEs](#delivery-across-ides)
<!-- /generated -->

---

## CLI Commands

### Lifecycle & Setup

| Command | Flags | Description |
| :--- | :--- | :--- |
| `rizzstructions init` | `--dir <path>`, `--packs <id1,id2>`, `--ide auto\|opencode\|claude-code\|antigravity\|codex\|none`, `--yes`, `--force`, `--json` | Write starter playbook, register in `~/.config/cmoniq/cmoniq-tools.json`, and install IDE plugin slots; a file that the playbook already holds stays as it is unless `--force` is given; for Codex, also register the plugin through `codex plugin` and name the trust step (`/hooks`) that is left to you. Names `rizzstructions onboard` as the next step for each project |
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
| `rizzstructions validate` | `--config <dir>`, `--file <path>`, `--project-dir <dir>`, `--check-briefs`, `--json` | Validate `targets.json`: its shape, that every text has its three forms (also every skill that a handbook, a usage manual, a craft domain or the general layer names), that every trigger, until, and optional `followUpCheck` / `situationCheck` names known conditions (and that `situationCheck` is always paired with `followUpCheck`), and that every `match` hint is a list of names; pass `--project-dir <dir>` to also verify that every backticked path of the project exists on disk (a name with a slash counts as one when it ends with a file extension or begins with a folder of the project) and refuse commands that test, build or lint the whole repository in `tool.after` hooks and short forms; a text that only describes a command ("a focused pytest command") passes, and the refusal names commands to write instead, with `--json` in `wayOut` (`SRQ-RIZ-077`) |
| `rizzstructions onboard [dir]` | `--id <project-id>` or `--check`, `--config <dir>`, `--json` | Print the guide for the handbook of a project, list the possible projects of a directory that is none itself, or check what is still open → [Onboarding a project](#onboarding-a-project). The guide inspects the directory read-only (git root, nested monorepo subdir, or non-git folder) without calling a model — inferring monorepo project IDs from workspace packages when root names are generic, filtering non-binding conversational prose from contribution guides (root, `docs/`, `docs/contributing/`, `.github/`; rules about AI first), listing further instructions without a binding word, the commands of commit hooks (`.husky/`, `.githooks/`, `.pre-commit-config.yaml`, `lefthook.yml`) and CI workflows (`.github/workflows/`, `.forgejo/workflows/`), and the steps of release pages, listing every rule file of the project with the rules that its handbook holds (`ruleFiles` in JSON), and printing exact playbook write and verification commands. The guide speaks about source code, tests and builds only when it finds source code: a manifest at the root, or a source file at most three levels down (`signals.languages` in JSON). Instructions are recognised by their English wording, so read the guide itself for rules in another form |
| `rizzstructions reminder list\|enable\|disable\|set\|remove [<id>]` | `--config <dir>`, `--json` | Manage general-layer reminders (`set` reads `--json` or `--stdin`) |
| `rizzstructions domain list\|enable\|disable\|set\|remove [<id>]` | `--config <dir>`, `--json` | Manage cross-project craft domains |
| `rizzstructions skill list\|set\|remove [<id>]` | `--config <dir>`, `--json` | Manage playbook skills and their markdown bodies (`remove` also takes the skill out of every scope that names it) |
| `rizzstructions targets list\|test\|describe\|set\|remove [<id>]` | `--config <dir>`, `--json` | Manage project handbooks and dry-run routing (`test`); `set` also takes rules that the project already has → [Onboarding a project](#onboarding-a-project) |
| `rizzstructions adopt <path-to-SKILL.md>` | `--domain <id>`, `--target <id>`, `--brief <text>`, `--nudge <text>`, `--priority low\|normal\|high\|critical`, `--situation <text>`, `--trigger <json>`, `--remove-native`, `--json` | Import a native `SKILL.md` into the playbook |
| `rizzstructions adopt <tool>` | `--json` | Delegate a Cmoniq tool's skills to `rizzstructions` via its compiled `rizzplay` |
| `rizzstructions unadopt <tool>` | `--ide auto\|<ide>[,<ide>]`, `--json` | Restore a Cmoniq tool's standalone native IDE skills |
| `rizzstructions rizzplays list` | `--json` | List loaded compiled `rizzplay` files from sibling tools |
| `rizzstructions rizzplays show <tool>` | `--surface tools+cli\|cli`, `--json` | Inspect a tool's compiled `rizzplay` entries |

### Onboarding a project

`rizzstructions init` runs once per computer and names `rizzstructions onboard` as the next step, which runs once in each project (`nextSteps` with the scope `project` in JSON, `SRQ-RIZ-091`).

**Where the project is.** `rizzstructions onboard` prints the guide of the directory it is given. When that directory has no `.git` entry and no manifest file, but projects below it, the command lists every possible project up to two levels below, each with its own command, and ends with exit code 0 (`possibleProjects` in JSON, `SRQ-RIZ-092`). Hidden folders, dependency folders and build folders are left out. `--id <project-id>` asks for the guide of the directory itself.

**What the guide holds.** The guide begins with the rules of the project, then come the commands and release steps, the rules for writing a handbook, the templates and the commands that save them. What only a reader of the project can know stands in the templates as a placeholder. `--json` prints the same report with the writing rules in `authoringRules`.

**Rules that the project already has.** `rizzstructions onboard <dir>` lists every rule file in the directory and its subdirectories, with the quotes, commands, paths and reasons that the project handbook holds for it (`ruleFiles` in JSON, `SRQ-RIZ-097`). Rule files are agent instructions (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursorrules`, `.github/copilot-instructions.md`, files in `.cursor/rules/`) and contribution guides (`CONTRIBUTING.md`). Left out are files that git ignores, files in dependency folders, files of the playbook and files that only import another rule file. Rule files in a subdirectory with a project handbook of its own are only counted (`ruleFilesOfOtherHandbooks`). The search stops after 5 seconds, for example in a home directory, and the list then says so (`ruleFileSearchStoppedAfterMs`).

The agent reads these files and decides which rules belong to one command or one path. It gives them to `rizzstructions targets set <id> --stdin` in the list `ruleFiles` of the handbook:

```json
{
  "ruleFiles": [
    { "file": "AGENTS.md", "quote": "Never edit the generated client, run `make client`.", "path": "src/client/" },
    { "file": "AGENTS.md", "quote": "Tag a release only from `main`.", "command": "git tag v<version>" },
    { "file": "docs/CONTRIBUTING.md", "section": "Reporting bugs", "reason": "Describes how to report a bug and holds no rule for a command or a file." }
  ]
}
```

`targets set` writes the conditional instruction for each quote (`SRQ-RIZ-089`). An agent then sees the quote, word for word, when it runs the command, reads or edits the path, or names the path in a shell command such as `cat src/client/api.ts`. In Antigravity no text can arrive at a tool call ([Delivery Across IDEs](#delivery-across-ides)).

- A `path` is a file, a folder that ends with `/`, or the part that several files have in common, such as `.sql`.
- A part of a `command` that the rule leaves open, such as `<version>`, matches whatever is typed there; the dots of `go test ./...` belong to the command.
- Every section of a rule file needs an answer: a quote or a `reason`. A section is the text from one heading to the next of any level. A heading without text is no section, the text before the first heading belongs to the first heading, and headings with the same name in one file are one section.
- A `reason` says why no rule was taken from a section. `section` is the heading; a file without a heading needs no `section`. When `file` names a folder and `section` is left out, the reason holds for every rule file in the folder.
- To add a rule later, copy the handbook from the `targets.json` of the playbook, add an entry to its `ruleFiles` and save the whole document with `targets set`.

**What is still open.** `rizzstructions onboard <dir> --check` reads the set-up and changes nothing. It ends with exit code `0` when no step is open and with `1` when one is; then it lists every open step with its cause and the next command (`openSteps` in JSON, `SRQ-RIZ-094`):

| Step | Is done when |
| :--- | :--- |
| `handbook` | A project handbook matches the directory |
| `path` | The rules file of the handbook and every path that the handbook names exist, seen from the directory or from the root of its repository |
| `placeholder` | Every placeholder of the templates is replaced, in the handbook, its skills and its conditional instructions (`SRQ-RIZ-096`) |
| `section` | The handbook holds a quote or a reason for every section of the rule files (`SRQ-RIZ-101`). The check cannot see whether a section holds a second rule, or whether a reason is true |
| `quote` | Every quote of the handbook occurs in the file that the handbook names for it; line breaks do not matter (`SRQ-RIZ-098`) |
| `instruction` | Every conditional instruction of the handbook arrives for the `example` that is written down with it |

An `example` stands next to the `trigger` of a conditional instruction and holds a command as it is typed, or a file of the project:

```json
{
  "id": "read-the-api-rules",
  "on": "tool.after",
  "trigger": { "when": { "pathContains": ["src/api/"] }, "followUpAction": "Follow the rules of the API." },
  "example": { "path": "src/api/orders.ts" }
}
```

Use `{ "command": "npm run migrate" }` for an instruction that waits for a command. A conditional instruction that no command and no path can bring needs no example, for example one that waits for words of the developer or belongs to another computer; the check names it as not tried.

`rizzstructions targets set` replaces a handbook as a whole, and it refuses a document without any part of a handbook, such as `{}`. So correct an open step in the file that its cause names, and run the check again. For the same reason, the guide warns before its commands when the playbook already holds a handbook with that id.

**What only the developer can do.** An agentic IDE reads new hooks only at certain moments. When the check runs in a session in which no hook of `rizzstructions` has run yet, it names the step that activates the hooks there, such as `/reload-plugins` in Claude Code (`activationStep` in JSON, `SRQ-RIZ-095`). The exit code stays the same.

### Runtime, Focus & Studio

| Command | Flags | Description |
| :--- | :--- | :--- |
| `rizzstructions focus` | `--session <id>`, `--abilities <name>` (repeatable), `--requests <id>` | Set active session focus abilities |
| `rizzstructions mcp` | `--config <dir>` | Start the stdio MCP server exposing `focus_work` only when `focusWorkOwner` is `"rizzstructions"` (when `cmoniq-tools.json` exists and `rattorney` is absent or disabled, or standalone without a registry; resolves session via `ide-adapter`'s `agentSessionOf`) |
| `rizzstructions ide` | `<mcp\|tools\|settings> <command> [options]` | Manage IDE MCP wiring, agent permissions, and Cmoniq registry toggles; the commands are delegated to `@cmoniq/cmoniq-ide-adapter` |
| `rizzstructions hook` | `--event pre-tool\|post-tool\|prompt`, `--tool <name>`, `--path <file>`, `--command <line>`, `--prompt <text>`, `--repo <name>`, `--cwd <dir>`, `--config <dir>`, `--stdin`, `--json` | Evaluate conditional instructions for a single hook event |
| `rizzstructions serve` | `--host <h>`, `--port <p>`, `--config <dir>` | Run the local HTTP hook/evaluation service |
| `rizzstructions trace` | `--session <id>`, `--tail <n>`, `--history <dir>`, `--json` | Show the last deliveries, transitions and prompt failures of the sessions, read from the history of the service (`<state dir>/history`), without the texts |
| `rizzstructions adherence` | `--rizz <id>`, `--since <YYYY-MM-DD>`, `--history <dir>`, `--config <dir>`, `--json` | Deterministically evaluate every non-withdrawal delivery across session histories and archive (optionally starting at `00:00:00Z` of `--since`) into `followed`, `not-followed`, `not-needed`, and `unmeasurable` across playbook, rizzplay, built-in engine (`source: "builtin"`, evaluating `request-reading` and `requirement-identification` across MCP and CLI calls), and history-only rizzes using `followUpCheck` and optional `situationCheck` (or work-condition `until` deactivation when `followUpCheck` is absent), with zero LLM calls (`SRQ-RIZ-086`). Also reads adherence-check results from the `cmon-logging` archives (skipping summary logs and files older than `--since`) and reports per check (`Adherence checks:` in text, `checks` in `--json`) the number of author sessions with at least one `failed` result and with a `passed` result and no `failed` result — each split by whether the check's rizz was delivered in that author session before the first counted result — alongside counts of `error` results and of results without an `author_session` (`SRQ-RIZ-090`) |
| `rizzstructions ui` | `--host <h>`, `--port <p>`, `--config <dir>`, `--no-open`, `--view-only` | Start Playbook Studio (registry matrix, dry-run tester, Rizzdecks, Live Context Mix). In editable mode, the `Rizzdecks` tab provides a 2-pane master-detail inspect-and-edit workbench across tool and shared rizzdecks (`Slices & Triggers`, `Conditions`, `Pairings`, and live `rizzler` `Compiled Preview` of `SKILL.md` / `rizzplay.json`) persisted atomically through `Save & Apply` (while `--view-only` strips all edit controls and refuses mutating routes server-side). For every Cmoniq tool with a rizzplay in the rizzplay store, it also shows every rizz of its rizzplays (events, trigger and conditions as stored, `followUpAction`, `until`, `priority`, `full`/`brief`/`nudge` prompts, and every distinct content by surface when rizzplays differ across surfaces), delivery count and last delivery moment across live and archived histories (or `"never"`), which other registered Cmoniq tools each rizz `"reacts to"` (in triggers/conditions) or `"mentions"` (only in prompts/follow-up action), the reciprocal list of other tools' rizzes that react to or mention each tool, and each tool's verified pairings with direction and gain from `rizzstructions`' shipped verified-pairings list (`SRQ-RIZ-081`, `SRQ-RIZ-082`) |

From a built clone, `scripts/install_systemd_unit.sh [--config <dir>] [--host 127.0.0.1] [--port 4174] [--view-only] [--no-start] [--print-unit] [--remove]` installs and enables a `Restart=always` loopback `rizzstructions-ui.service` user unit serving `rizzstructions ui --no-open` (probeable at `GET /healthz`). The script records the unit as `tools.rizzstructions.uiServiceOwner` in `~/.config/cmoniq/cmoniq-tools.json`; `--remove` stops and deletes the unit. Studio supports `#session=<id>` deep links into `Live Context Mix` and reads sibling cockpit `uiUrl`s from `~/.config/cmoniq/cmoniq-tools.json`.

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

### Canonical prompt forms (`full`, `brief`, `nudge`)

Every reminder, rule file, skill, and conditional instruction shares three forms. All authoring skills (`write-good-skills`, `enrich-an-adopted-skill`, `design-conditional-instructions`, `write-rizzdeck`) refer to this definition:

| Form | What the agent can do with it alone | When `rizzstructions` delivers it |
| :--- | :--- | :--- |
| **`full`** | Execute the step correctly, special cases and edge cases included. | When the instruction starts to belong to the session, when `full` changes, and again after a compaction. |
| **`brief`** | Execute the normal case: the **action**, the **exact command(s)** named in `full` (when `full` names commands), and the **one rule broken most often** — never a heading list or bare label. | Only when no message can hold `full`, paired with the path to the full file. |
| **`nudge`** | Recall an action already read in one short line (~10 words) — never new rules or commands. | For a conditional instruction whose trigger matches the moment again while the context still holds `full` (at most once per developer message; an already-open request via `requestMatches` opens the prompt once and does not re-trigger repeat nudges). |

Run `rizzstructions validate --config <dir> --check-briefs` (or inspect `rizzstructions doctor`) for an advisory list of every rizz whose `full` form names concrete CLI commands missing from its `brief` form.

A text is refused, and only that text, when it lacks one of its forms, when its `trigger` or `until` names an unknown condition, when its optional `followUpCheck` or `situationCheck` names a condition outside `tools`, `pathContains`, and `commandMatches` (or holds an empty list, empty word, empty pattern, or invalid regular expression), when it declares `situationCheck` without `followUpCheck`, or when it has a situation and no trigger that can match (`SRQ-RIZ-044`). `rizzstructions validate`, `doctor`, the studio and every command that saves the playbook name the gap. A running session goes on without the refused text, gets every other one, and hears once what is missing and why (`<rizzstructions missing="text-refused">`, `SRQ-RIZ-037`) — except a skill that declares a `situation` with missing or empty `triggers`, which a running session brings along with its scope instead of losing it in silence (while an unknown condition in a skill's trigger is still refused by name). The text arrives as soon as it is complete. A text whose `brief` is longer than a message is left out and named in the same way (`missing="too-long"`).

The conditions of a `trigger` and an `until`: `tools`, `pathContains` and `contractPhases` (lists of words), `namesPath` (a list of files and folders of the project), `commandMatches`, `outputMatches`, `promptMatches` and `requestMatches` (patterns). Optional `followUpCheck` and `situationCheck` (on reminders, skills, and conditional instructions, in `targets.json` or compiled rizzplays; `situationCheck` requires `followUpCheck`) accept only the history-observable subset (`tools`, `pathContains`, `commandMatches`) so `rizzstructions adherence` can evaluate follow-up actions deterministically into `followed`, `not-followed`, `not-needed` (when `situationCheck` is declared and neither `situationCheck` nor `followUpCheck` matched in the follow-up window), and `unmeasurable` without writing raw command output or user prompts into JSONL histories (`SRQ-RIZ-086`). `requestMatches` looks at what the agent recorded for an open request of the session: its requested action and its expected result, as `rattorney` publishes them. `commandMatches` matches against the commands actually executed by the shell (including chained commands, command substitutions, nested shell scripts, and SQL CLI query arguments) rather than raw shell text, so comments, heredoc file writes, grep/search patterns, and quoted prose arguments do not trigger false alarms; commands invoked indirectly inside external script files (for example `bash script.sh`) or non-shell interpreters (`python3 -c`, `node -e`) are a known boundary and are not inspected. Skills and conditional instructions share the same condition matcher (`pathContains` checks edited or shell-written project paths, never read-only shell commands). `namesPath` also answers to a file that is only read, and to a path anywhere in a shell command, as in `cat src/api/orders.ts`; it compares whole names, so `docs/` does not answer to `mydocs/`, and the directory of the project itself does not count. The triggers of a skill may name every condition except `contractPhases` and `namesPath`; the ones of a reminder may name them all.

### When an instruction speaks

An instruction comes in full once for every context. While the context holds it, the number of steps that pass changes nothing (`SRQ-RIZ-047`):

| What happens | What comes |
|---|---|
| The instruction starts to belong to the session | its `full` text |
| The `trigger` of a conditional instruction matches the moment again (excluding a standing `requestMatches` match on an already-open request) | its `nudge`, at most once per message of the developer |
| The full text changes | the new `full` text |
| The context is compacted | every instruction of the session in `full`; a conditional instruction waits for its next match |

The texts come back after the compaction. While the IDE still prepares it, the agent goes on in its old context, and nothing is said again.

One message holds up to 9,500 bytes at a tool call and 7,500 bytes at a message of the developer (`SRQ-RIZ-037`). When it has no room for every due text, the stronger `priority` goes first (`critical`, `high`, `normal`, `low`) and the others wait for the next message. A text is never cut.

The settings that paced the instructions up to version 0.11 change nothing any more: `tokensPerWindow`, `windowSteps`, `formSplit`, `priorityWeights`, `minSteps`, `promptBytes`, `toolBytes` and `heartbeatInterval` of `attention`, and the `cadence` of an instruction. `rizzstructions doctor` names the ones that a playbook still holds.

### Activation windows

With rattorney, rizzstructions keeps the work in step with its requests:

- **A new message without a reading** brings the request contract: in full once for each context, and as one line after that, reminding the agent across all three forms (`full`, `brief`, `nudge`) to pass `focus` on `read_request` (or call `focus_work`) before editing (`SRQ-RIZ-080`).
- **Every message** shows the active requests, and marks the current one with `← current` when the focus names it and leaves another open request out (`SRQ-RIZ-005`).
- **A file of a repository** that the session changes for the first time is named once, with the question whether an active request needs the change. Subsequent newly modified file checks within the same turn use the shortened question (`"Needed by an active request?"`), resetting to the full wording on the next developer turn or after compaction. Files outside a repository are not named.

Triggered prompts stay dormant until their `trigger` matches (carrying a `followUpAction`), and close automatically at `until`: `"step-end"`, `"turn-end"`, `"scope-end"`, or a matching condition. Built-in request-contract instructions gate `requirement-identification` on both `reqcoon` being registered/enabled in `cmoniq-tools.json` and `rattorney`'s `reqcoonLookup` toggle (`SRQ-REQ-081`), and record estimated delivered `tokens` on every ask outcome log line (`SRQ-RIZ-064`).

### Skills that wait for their situation

A domain or a project handbook brings its skills along, or it only lists them. The `situation` of a skill decides which.

**Example:**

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
- **A situation without a usable trigger** is refused on validation and save. In a running session, a skill whose `triggers` are missing or empty comes along with its scope instead of waiting forever, while a trigger naming an unknown condition is refused by name (`<rizzstructions missing="text-refused">`).

`rizzstructions adopt <SKILL.md> --domain <id> --situation "<when>" --trigger '<json>'` writes such an entry.

### Reminders that wait for their situation

A reminder of the general layer or of a rizzplay can wait in the same way.

**Example:**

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

- **Without a `situation`**, the reminder holds in every session: it comes with the first message and stays whatever the focus names.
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

**Example:** the usage manual of `cloudflare`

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

An IDE hook that finds no running service starts one. `tools.rizzstructions.serviceOwner` in `~/.config/cmoniq/cmoniq-tools.json` names who does it: `{ "kind": "tool" }` (recorded by `rizzstructions init`, also when absent) lets the hook start `rizzstructions serve`; `{ "kind": "systemd-user", "unit": "<name>.service" }` lets it ask your systemd user unit. The unit must run `rizzstructions serve`; a unit for `rizzstructions ui` runs only the page and belongs in `uiServiceOwner`.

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

Built-in state-driven rules include `rattorney`'s session contract and task focus (`namespace: "contract"`, `"work-focus"`), `rattorney`'s machine-wide deferred task wake-up nudges (`scope: "machine"`, `namespace: "deferred-wakeups"`, `SRQ-RIZ-084` — zero-LLM date/cue evaluation with `AND` semantics for `after`+`cue`, project-scoped date-only surfacing, `snoozedUntil` silence, once-per-session dedup persisted across restarts, and a per-turn cap of 2), and `quotapus`'s dismissible low-noise subscription-switch nudge (`scope: "machine"`, `namespace: "quota-advice"`, `SRQ-RIZ-079`). Full wire specification: `https://cmoniq.eu/docs/interoperability/live-state-and-nudges/`.

---

## Collection of Used Texts

The service keeps which skills, project handbooks, usage manuals and craft domains the agents received in `$XDG_DATA_HOME/rizzstructions/used-texts/` (fallback `~/.local/share/rizzstructions/used-texts/`):

- `texts/<id>--<hash>.md`: every full prompt once, exactly as delivered. A changed prompt is a new file.
- `uses.jsonl`: one line per session and text, written when the session receives the text for the first time: `at`, `program`, `session`, `projectHandbooks`, `id`, `reason` and `text` (the name of the file).

The history of the injections holds every delivery and is deleted after 30 days or above 2 GB; rizzstructions deletes nothing from the collection.

---

## Delivery Across IDEs

The engine emits into one abstract transcript channel; `@cmoniq/cmoniq-ide-adapter` translates delivery natively per IDE (`synthetic` messages in OpenCode, `additionalContext` in Claude Code, `injectSteps` in Antigravity, and hook responses in Codex) without editing user IDE configuration files. Section context markers (`Informative note to all agents: ...`) are emitted only when `squirrelevant` is registered and enabled in `cmoniq-tools.json` (and the IDE supports context marks), saving tokens on standalone setups. On events where an IDE declares `canSay: false` (Antigravity tool hooks, Codex `PostCompact`), `rizzstructions` observes signals, trackers, and compaction resets silently (`observeOnly`) and flushes queued reminders or lean compaction recovery on the next speakable hook. So a conditional instruction that waits for a command or a path reaches no agent in Antigravity. When `ide-adapter` delivers a prompt with origin `program` (such as a Claude Code `<task-notification>` or an Antigravity wakeup) in a session that already holds an earlier `user` or `unknown` prompt, `rizzstructions` delivers no text at that prompt, leaves the turn and stored prompt unchanged, and delivers any due texts at the next speakable tool call (or next speakable event when tool calls are observe-only, `SRQ-RIZ-085`); sessions started solely by a program still receive their texts.

<!-- generated: public-kit.docs-footer -->
---

<p align="center">
  <a href="quickstart.md">&larr; Back to Quickstart</a> &nbsp;&middot;&nbsp; <a href="../README.md">README</a>
  <br /><br />
  <img src="../assets/cmoniq-wordmark.svg" alt="Cmoniq" height="20" />
</p>
<!-- /generated -->
