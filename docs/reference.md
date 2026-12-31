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
> **Jump to:** [CLI Commands](#cli-commands) · [Configuration Resolution](#configuration-resolution) · [Prompt Model & Activation Windows](#prompt-model--activation-windows) · [3-Layer Target Identification & Scopes](#3-layer-target-identification--scopes) · [Live State Service API (POST /state)](#live-state-service-api-post-state) · [Collection of Used Texts](#collection-of-used-texts) · [Opening-Footprint Summary & Evidence Quality](#opening-footprint-summary--evidence-quality) · [Adherence Measurement Boundary](#adherence-measurement-boundary) · [Delivery Across IDEs](#delivery-across-ides)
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

**Rules that the project already has.** `rizzstructions onboard <dir>` lists every rule file in the directory and its subdirectories, with the quotes, commands, paths, texts and reasons that the project handbook holds for it (`ruleFiles` in JSON, `SRQ-RIZ-097`). Rule files are agent instructions (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursorrules`, `.github/copilot-instructions.md`, files in `.cursor/rules/`) and contribution guides (`CONTRIBUTING.md`). Left out are files that git ignores, files in dependency folders, files of the playbook and files that only import another rule file. Rule files in a subdirectory with a project handbook of its own are only counted (`ruleFilesOfOtherHandbooks`). The search stops after 5 seconds, for example in a home directory, and the list then says so (`ruleFileSearchStoppedAfterMs`).

The agent reads these files and decides which rules belong to one command, one path or one text. It gives them to `rizzstructions targets set <id> --stdin` in the list `ruleFiles` of the handbook:

```json
{
  "ruleFiles": [
    { "file": "AGENTS.md", "quote": "Never edit the generated client, run `make client`.", "path": "src/client/" },
    { "file": "AGENTS.md", "quote": "Tag a release only from `main`.", "command": "git tag v<version>" },
    { "file": "AGENTS.md", "quote": "Write a type guard instead of `as any`.", "text": " as any" },
    { "file": "AGENTS.md", "quote": "Use UK spelling.", "path": "src/", "reason": "Every change there can add a text." },
    { "file": "docs/CONTRIBUTING.md", "section": "Reporting bugs", "reason": "Describes how to report a bug and holds no rule for a command, a path or a text." },
    { "path": "docs/", "reason": "The rules only say that the texts lie in this folder." }
  ]
}
```

`targets set` writes the conditional instruction for each quote (`SRQ-RIZ-089`). An agent then sees the quote, word for word, when it runs the command, reads or edits the path, or names the path in a shell command such as `cat src/client/api.ts`. A quote with a text arrives after the agent has written the text into a file (`SRQ-RIZ-100`). In Antigravity no text can arrive at a tool call ([Delivery Across IDEs](#delivery-across-ides)).

- A `path` is a file, a folder that ends with `/`, or the part that several files have in common, such as `.sql`.
- A part of a `command` that the rule leaves open, such as `<version>`, matches whatever is typed there; the dots of `go test ./...` belong to the command.
- A quote that begins or ends inside a sentence or a table row of its file is stored as the whole sentence or table row (`SRQ-RIZ-105`), and the answer of `targets set` shows the stored text. In a file that breaks its lines in the middle of a sentence, the condition of a rule can stand one line above the rule: `pull request will be closed.` becomes `Without an accepted issue, your pull request will be closed.`
- To complete a quote, `targets set` reads the file in the folder that `match.paths` of the handbook names; a relative path counts from the root of the git repository in which the command runs, or, outside of a repository, from the current folder. The quote stays as it was sent when the file is not there, when the file does not hold the quote, or when the quote is a part of several different sentences. The line above a list is never added, so quote it as well when a rule of the list depends on it.
- A `text` is for a rule about what an agent writes. Choose characters that stand in every forbidden line and in no allowed one; upper and lower case count. The quote arrives after a tool call or a shell command has added a line with the text to a file, whichever program wrote it. A line that only moves or is indented anew is not a new line, and neither is a line that a pull, a merge, a rebase or a switch to another branch brings. A text that is forbidden only in one folder gets the folder as `path` instead.
- Only git can tell which lines were written, so a file that git ignores and a file outside a git repository bring no quote. In a directory without a git repository, `--check` lists every rule with a `text` as an open step (`SRQ-RIZ-102`). After a call that has failed, the quote arrives with the next call. When git fails or needs longer than 0.7 seconds, the session hears it once (`<rizzstructions missing="git-unavailable">`), and the next message of the developer starts a new attempt.
- Every section of a rule file needs an answer: a quote or a `reason`. A section is the text from one heading to the next of any level. A heading without text is no section, the text before the first heading belongs to the first heading, and headings with the same name in one file are one section.
- A `reason` says why no rule was taken from a section. `section` is the heading; a file without a heading needs no `section`. When `file` names a folder and `section` is left out, the reason holds for every rule file in the folder.
- A section can hold several rules, and one quote answers it. So once every section has its answer, `--check` asks about the possible places of a rule at which none shows up (`SRQ-RIZ-104`): every existing file and folder that a section names alone in code marks and with a `/` or a `.`, such as `pyproject.toml` or `docs/`, where a pattern such as `src/**/*.ts` stands for the folder `src/`; `git commit` and `git push` in a git repository; `gh pr create` and `gh issue create` for GitHub, and `glab mr create` and `glab issue create` for GitLab.
- A possible place is answered by a quote that arrives there, or by a `reason` with the `path` or the `command` in place of `file`. A file or a folder is answered as well when every section that names it has a reason.
- A rule belongs to one step of the work, such as running a command, changing one kind of file or writing one text. At a place that is too wide, the rule shows up at many other changes and can be missing at its own step. So `--check` asks for the step of every rule without a `reason` that would have shown up at 20 or more of the last 100 commits (`SRQ-RIZ-106`). It counts the commits of the current branch that change a file in the directory, without merge commits. A rule with a `path` would have shown up when the commit adds or changes a file there, and a rule with a `text` when the commit adds a line with the text.
- The answer is the `command`, the `path` or the `text` of the step, or a `reason` next to the quote when every change at the place needs the rule (`SRQ-RIZ-107`). The handbook keeps this `reason`, and an agent at work does not see it. The number of commits only chooses the rules for the question. It does not say whether the project needs a rule, so keep every rule.
- A rule with a `command` gets no such question, because a commit does not record commands. Neither does a rule in a directory without a git repository or with fewer than 20 commits. git reads the commits on this computer and loads nothing from a server. When git fails or needs longer than 5 seconds, the check says so on stderr and leaves the question out.
- To add a rule later, copy the handbook from the `targets.json` of the playbook, add an entry to its `ruleFiles` and save the whole document with `targets set`.

**What is still open.** `rizzstructions onboard <dir> --check` reads the set-up and changes nothing. It ends with exit code `0` when no step is open and with `1` when one is; then it lists every open step with its cause and the next command (`openSteps` in JSON, `SRQ-RIZ-094`):

| Step | Is done when |
| :--- | :--- |
| `handbook` | A project handbook matches the directory |
| `path` | The rules file of the handbook and every path that the handbook names exist, seen from the directory or from the root of its repository |
| `placeholder` | Every placeholder of the templates is replaced, in the handbook, its skills and its conditional instructions (`SRQ-RIZ-096`) |
| `section` | The handbook holds a quote or a reason for every section of the rule files (`SRQ-RIZ-101`). The check cannot see whether a reason is true, or whether the section holds a second rule that names no file and no folder |
| `quote` | Every quote of the handbook occurs in the file that the handbook names for it; line breaks do not matter (`SRQ-RIZ-098`) |
| `place` | The handbook holds a quote or a reason for every possible place of a rule (`SRQ-RIZ-104`). The check asks once every section has its answer, and it cannot see whether a second rule belongs to a place that has one |
| `commits` | Every rule that would have shown up at 20 or more of the last 100 commits has a `reason`, or it has moved to the place of its step (`SRQ-RIZ-106`). The open step names the number, up to three of these commits with a file each, and the sections of the rule. The check cannot see whether a reason is true, or whether a rule that comes up less often stands at a wrong place |
| `instruction` | Every conditional instruction of the handbook arrives for the `example` that is written down with it. One that waits only for a written text needs a git repository |

An `example` stands next to the `trigger` of a conditional instruction and holds a command as it is typed, a file of the project, or a line that an agent writes:

```json
{
  "id": "read-the-api-rules",
  "on": "tool.after",
  "trigger": { "when": { "pathContains": ["src/api/"] }, "followUpAction": "Follow the rules of the API." },
  "example": { "path": "src/api/orders.ts" }
}
```

Use `{ "command": "npm run migrate" }` for an instruction that waits for a command, and `{ "text": "const id = value as any" }` for one that waits for a written text. A conditional instruction that no command, no path and no written text can bring needs no example, for example one that waits for words of the developer or belongs to another computer; the check names it as not tried.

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
| `rizzstructions trace` | `--session <id>`, `--tail <n>`, `--history <dir>`, `--opening`, `--json` | Show the last deliveries, transitions and prompt failures of the sessions, read from the history of the service (`<state dir>/history`), without the texts; pass `--opening` for the reproducible [Opening-Footprint Summary](#opening-footprint-summary--evidence-quality) |
| `rizzstructions adherence` | `--rizz <id>`, `--since <YYYY-MM-DD>`, `--history <dir>`, `--config <dir>`, `--json` | Deterministically evaluate every non-withdrawal delivery across session histories and archive (optionally starting at `00:00:00Z` of `--since`) into `followed`, `not-followed`, `not-needed`, and `unmeasurable` across playbook, rizzplay (including owner-defined compiled contributions such as `rattorney/request-reading` and `reqcoon/requirement-identification` resolved generically across historical `wireId` and canonical `<owner>/<id>` aliases), remaining built-in host-routed transport (`source: "builtin"`, `stale-mcp-server`), and history-only rizzes using `followUpCheck` / `followUpChecks` and optional `situationCheck` (or work-condition `until` deactivation when `followUpCheck` is absent), with zero LLM calls (`SRQ-RIZ-086`). Also reads adherence-check results from the `cmon-logging` archives (skipping summary logs and files older than `--since`) and reports per check (`Adherence checks:` in text, `checks` in `--json`) the number of author sessions with at least one `failed` result and with a `passed` result and no `failed` result — each split by whether the check's rizz was delivered in that author session before the first counted result — alongside counts of `error` results and of results without an `author_session` (`SRQ-RIZ-090`) |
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
| **`full`** | Execute the step correctly, special cases and edge cases included. | When the instruction starts to belong to the session, when `full` changes, and again after a compaction while it still belongs to the session. |
| **`brief`** | Execute the normal case: the **action**, the **exact command(s)** named in `full` (when `full` names commands), and the **one rule broken most often** — never a heading list or bare label. | Only when no message can hold `full`, paired with the path to the full file. |
| **`nudge`** | Recall an action already read in one short line (~10 words) — never new rules or commands. | For a conditional instruction whose trigger matches the moment again while the context still holds `full` (at most once per developer message; an already-open request via `requestMatches` opens the prompt once and does not re-trigger repeat nudges). |

Run `rizzstructions validate --config <dir> --check-briefs` (or inspect `rizzstructions doctor`) for an advisory list of every rizz whose `full` form names concrete CLI commands missing from its `brief` form.

A text is refused, and only that text, when it lacks one of its forms, when its `trigger` or `until` names an unknown condition, when its optional `followUpCheck` or `situationCheck` names a condition outside `tools`, `pathContains`, and `commandMatches` (or holds an empty list, empty word, empty pattern, or invalid regular expression), when it declares `situationCheck` without `followUpCheck`, or when it has a situation and no trigger that can match (`SRQ-RIZ-044`). `rizzstructions validate`, `doctor`, the studio and every command that saves the playbook name the gap. A running session goes on without the refused text, gets every other one, and hears once what is missing and why (`<rizzstructions missing="text-refused">`, `SRQ-RIZ-037`) — except a skill that declares a `situation` with missing or empty `triggers`, which a running session brings along with its scope instead of losing it in silence (while an unknown condition in a skill's trigger is still refused by name). The text arrives as soon as it is complete. A text whose `brief` is longer than a message is left out and named in the same way (`missing="too-long"`).

The conditions of a `trigger` and an `until`: `tools`, `pathContains` and `contractPhases` (lists of words), `namesPath` (a list of files and folders of the project), `addsText` (one text, read literally), `commandMatches`, `outputMatches`, `promptMatches` and `requestMatches` (patterns). `commandMatches` sees what a command does, not how it is spelled (`SRQ-RIZ-112`): `git -C <path> commit` matches as `git commit`, and `node <path>/wotter/dist/src/cli.js update` as `wotter update`. Optional `followUpCheck` and `situationCheck` (on reminders, skills, and conditional instructions, in `targets.json` or compiled rizzplays; `situationCheck` requires `followUpCheck`) accept only the history-observable subset (`tools`, `pathContains`, `commandMatches`) so `rizzstructions adherence` can evaluate follow-up actions deterministically into `followed`, `not-followed`, `not-needed` (when `situationCheck` is declared and neither `situationCheck` nor `followUpCheck` matched in the follow-up window), and `unmeasurable` without writing raw command output or user prompts into JSONL histories (`SRQ-RIZ-086`). `requestMatches` looks at what the agent recorded for an open request of the session: its requested action and its expected result, as `rattorney` publishes them. `commandMatches` matches against the commands actually executed by the shell (including chained commands, command substitutions, nested shell scripts, and SQL CLI query arguments) rather than raw shell text, so comments, heredoc file writes, grep/search patterns, and quoted prose arguments do not trigger false alarms; commands invoked indirectly inside external script files (for example `bash script.sh`) or non-shell interpreters (`python3 -c`, `node -e`) are a known boundary and are not inspected. Skills and conditional instructions share the same condition matcher (`pathContains` checks edited or shell-written project paths, never read-only shell commands). `namesPath` also answers to a file that is only read, and to a path anywhere in a shell command, as in `cat src/api/orders.ts`; it compares whole names, so `docs/` does not answer to `mydocs/`, and the directory of the project itself does not count. `addsText` answers after a tool call or a shell command has added a line with the text to a file in a git repository, unless git ignores the file (`SRQ-RIZ-100`); what a call has written is known only at `tool.after`. The triggers of a skill may name every condition except `contractPhases`, `namesPath` and `addsText`; the ones of a reminder may name them all.

### When an instruction speaks

An instruction comes in full once for every context. While the context holds it, the number of steps that pass changes nothing (`SRQ-RIZ-047`):

| What happens | What comes |
|---|---|
| The instruction starts to belong to the session | its `full` text |
| The `trigger` of a conditional instruction matches the moment again (excluding a standing `requestMatches` match on an already-open request) | its `nudge`, at most once per message of the developer |
| The full text changes | the new `full` text |
| The context is compacted | every ongoing instruction of the session in `full`; a conditional instruction waits for its next match, and so does a skill with a `situation` that the work has not needed since the previous compaction (`SRQ-RIZ-103`). Texts already dropped by compaction emit no withdrawal notice if their scope or focus also leaves (`SRQ-RIZ-049`) |
| A one-off conditional instruction ends (`until` holds or scope leaves) | silence — no withdrawal notice is written, context knowledge is retained for once-per-turn nudges, and the deactivation transition is recorded in session history (`SRQ-RIZ-049`) |
| An emitted ongoing rule, reminder, or skill leaves (scope leaves, focus drops it, or `until` holds) | one origin-specific withdrawal notice (terraform) only while its text still stands in context — never for an unsent item, an item already dropped by compaction, or a deferred notice cancelled by reactivation (`SRQ-RIZ-049`) |

The texts come back after the compaction. While the IDE still prepares it, the agent goes on in its old context, and nothing is said again.

A skill with a `situation` counts as needed when one of its triggers matched a step or an open request since the previous compaction, or when the focus names it. Otherwise the compaction takes it out of the session, and its next match brings it back in `full`. General reminders and skills without a `situation` always come back.

One message holds up to 9,500 bytes at a tool call and 7,500 bytes at a message of the developer (`SRQ-RIZ-037`). When it has no room for every due text, the stronger `priority` goes first (`critical`, `high`, `normal`, `low`) and the others wait for the next message. A text is never cut.

The settings that paced the instructions up to version 0.11 change nothing any more: `tokensPerWindow`, `windowSteps`, `formSplit`, `priorityWeights`, `minSteps`, `promptBytes`, `toolBytes` and `heartbeatInterval` of `attention`, and the `cadence` of an instruction. `rizzstructions doctor` names the ones that a playbook still holds.

### Activation windows

With rattorney, rizzstructions keeps the work in step with its requests:

- **A new message without a reading** brings the request contract: in full once for each context, and as one line after that, reminding the agent across all three forms (`full`, `brief`, `nudge`) to pass `focus` on `read_request` (or call `focus_work`) before editing (`SRQ-RIZ-080`).
- **Every message** shows the active requests, and marks the current one with `← current` when the focus names it and leaves another open request out (`SRQ-RIZ-005`).
- **A file of a repository** that the session changes for the first time is named once, with the question whether an active request needs the change. Subsequent newly modified file checks within the same turn use the shortened question (`"Needed by an active request?"`), resetting to the full wording on the next developer turn or after compaction. Files outside a repository are not named.

Triggered one-off conditional instructions (from either playbook or governed rizzplays) stay dormant until their `trigger` matches (carrying a `followUpAction`), close silently at `until` (`"step-end"`, `"turn-end"`, `"scope-end"`, or a matching condition) or when their scope leaves without emitting a withdrawal notice while remaining observable as deactivation transitions in session history and preserving once-per-turn nudge memory. Ongoing guidance — scope rules, reminders, standing obligations, and skills (including triggered skills with a `situation`, because a trigger alone does not make a skill momentary) — emits one origin-specific withdrawal notice (terraform) on losing scope, losing focus, or reaching `until` only while its text still stands in context; unsent items, texts already dropped by compaction, and deferred notices cancelled by reactivation emit no withdrawal (`SRQ-RIZ-049`). Requirement identification and chain propagation guidance are owned and published by `reqcoon` through the generic contribution contract (`reqcoon/requirement-identification`, `reqcoon/chain-propagation-instruction`; `SRQ-REQ-081`, `SRQ-RIZ-009`, `SRQ-RIZ-075`), and every ask outcome log line records estimated delivered `tokens` (`SRQ-RIZ-064`).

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

Every hint is a list of names, also for a single one (`"hosts": ["homelab-host"]`). In another shape the hint selects nothing: `rizzstructions validate` refuses it, and a running session hears of it once (`<rizzstructions missing="hint-refused">`).

---

## Live State Service API (`POST /state`)

`rizzstructions serve` binds exclusively to loopback (`127.0.0.1`) and announces `{ "url", "pid" }` in `$XDG_STATE_HOME/rizzstructions/service.json` (fallback `~/.local/state/rizzstructions/service.json`, overridable via `$RIZZSTRUCTIONS_SERVICE_URL`). Sibling tools publish structured state fail-open and never embed IDE-specific prompt glue:

An IDE hook that finds no running service starts one. `tools.rizzstructions.serviceOwner` in `~/.config/cmoniq/cmoniq-tools.json` names who does it: `{ "kind": "tool" }` (recorded by `rizzstructions init`, also when absent) lets the hook start `rizzstructions serve`; `{ "kind": "systemd-user", "unit": "<name>.service" }` lets it ask your systemd user unit. The unit must run `rizzstructions serve`; a unit for `rizzstructions ui` runs only the page and belongs in `uiServiceOwner`.

| Route | Purpose |
| :--- | :--- |
| `POST /state` | Publish per-session state (`{ program, session, namespace, value, notify? }`, `SRQ-RIZ-040`), machine-wide state (`{ program, scope: "machine", namespace, value }`), or a generic contribution (`{ program, session | scope: "machine", contribute }`, `SRQ-RIZ-109`) |
| `GET /state` | Inspect stored state (`?program=<p>&session=<s>&namespace=<ns>`, `?scope=machine&namespace=<ns>`, or `?program=<p>&session=<s>&contribution=<owner>/<id>`) |
| `POST /event` | Evaluate active rules and conditional instructions for hook moments (`prompt`, `pre-tool`, `post-tool`, `compaction`, `compaction-before`, `session-created`, `session-deleted`). When `commitMode: "handoff"` is negotiated (`ToolEventContext.reportsHandoff: true`), plans and composes the byte-bounded message without committing delivery state until `POST /handoff` confirms emission; legacy callers without `commitMode` commit synchronously tagged `unconfirmed-legacy` |
| `POST /handoff` | Idempotently commit or roll back an in-flight `eventId` at its session `epoch` using the last observable IDE host boundary outcomes (`emitted`, `replaced`, `uncarried`, `unconfirmed`, `failed`) with zero prompt text in the payload (`<= 800 ms` fail-open client timeout, zero retries) |
| `POST /identify` | Run 3-layer target identification for a session work item |
| `GET /moments` | Stream recent session moments for a program |
| `GET /healthz` | Return `{ ok: true, pid, startedAt, sessions }` |

The service keeps the last `contract` of every session in `contracts.json` beside `service.json`, for two days after its publication. So a restart of the service loses neither the open requests nor the focus of a running session.

It also writes down which texts the context of a session already holds — together with the authoritative pending queue of deferred prompts, withdrawals, and missing reports and the session's monotonic `epoch` — in one file per session in `session-memory/` (schema v3), kept for two days after the last event of the session. Delivery knowledge (`knownText`, `emissionStatus: "confirmed"`), withdrawal forgetting, notification consumption, contribution suppression counters (`contributions`), and delivered history records (actual form, UTF-8 bytes, and original reason) commit only after `POST /handoff` confirms the last observable host boundary (`emitted`, or `replaced` for withdrawal terraform fallbacks through `report()`); this proves host handoff only, never that the model read the text. Compaction summary directives (`compaction.before`) are never recorded as held context knowledge, and failed, refused, observe-only, or deferred attempts never suppress later valid deliveries. Stale reports after compaction or session deletion are rejected by `epoch`, an event that arrives while the report of an earlier one is still on the way (parallel tool calls) waits for that report — at most 250 ms after the earlier answer and 500 ms after its own arrival —, a handoff without a report finalizes as `"unknown"` on the next event, and legacy callers without `commitMode: "handoff"` stay compatible with `emissionStatus: "unconfirmed-legacy"` (release the updated `ide-adapter` / `rizzstructions` service before requiring handoff confirmation). A handbook or an instruction that changed in the meantime comes in full, and so does every text after a compaction that happened while the service was down.

Owner-defined live contributions (`SRQ-RIZ-040`, `SRQ-RIZ-109`) deliver `rattorney`'s request-reading, accountability-card, post-edit-mirror, offline-mode, and deferred-wakeup guidance (`rattorney/deferred-wakeup`, `wireId: "deferred-wakeup"`, `SRQ-RAT-197`, `SRQ-RIZ-084`) as well as `quotapus`'s subscription-switch advice (`quotapus/quota-advice`, `wireId: "quota-advice"`, `SRQ-QTP-025`, `SRQ-RIZ-079`), leaving `rizzstructions` with only generic contribution validation, persistence, delivery accounting, and full standalone functionality when companions are absent. Built-in session state namespaces still include `contract` and `work-focus` (`rattorney`) and generic host-routed `mcp-servers` (`wotter`). Full wire specification: `https://cmoniq.eu/docs/interoperability/live-state-and-nudges/`.

### Generic Contribution Contract (`SRQ-RIZ-109` – `SRQ-RIZ-111`)

Owner-defined live guidance reaches `rizzstructions` over loopback `POST /state` as a `contribute` envelope paired with static templates and declarative checks compiled into the owner's `rizzplay` (`@cmoniq/cmoniq-rizzler`). `rizzstructions` announces `"contributionContract": 1` in `service.json` and owns common session facts, generic matching, pacing, expiry, composition, deduplication, confirmed-output settlement (`settledBy`), and delivery evidence, while the originating package owns business policy, domain eligibility, templates, and check definitions. Dynamic facts stay strictly separate from compiled content (literal `{{factKey}}` slots only, zero executable deck payloads, zero global broadcasts, zero per-event remote dependencies, zero mandatory companions), identities are owner-scoped (`<owner>/<id>`, preserving optional stable `wireId` in history and adherence), active contributions declaring `supersedesLegacyRuleId` silence their matching built-in rule during migration to prevent double emission, and owner-only privileged signals travel through the exact same generic lifecycle as less privileged contributions with no onboarding parity requirement. Full specification, rollout order, and version compatibility matrix: `https://cmoniq.eu/docs/interoperability/live-state-and-nudges/`.

---

## Collection of Used Texts

The service keeps which skills, project handbooks, usage manuals and craft domains the agents received in `$XDG_DATA_HOME/rizzstructions/used-texts/` (fallback `~/.local/share/rizzstructions/used-texts/`):

- `texts/<id>--<hash>.md`: every full prompt once, exactly as delivered. A changed prompt is a new file.
- `uses.jsonl`: one line per session and text, written when the session receives the text for the first time: `at` (actual emission timestamp when confirmed), `program`, `session`, `projectHandbooks`, `id`, `reason` and `text` (the name of the file). Only confirmed or legacy `full` deliveries populate this collection — a `brief` downgrade, a `nudge`, a withdrawal `notice`, a queued full form awaiting room, or an `unknown` handoff never adds an entry.

The history of the injections holds every delivery and is deleted after 30 days or above 2 GB; rizzstructions deletes nothing from the collection.

---

## Opening-Footprint Summary & Evidence Quality

`rizzstructions trace --opening [--history <dir>] [--session <id>] [--json]` and `rizzstructions doctor --json` (`openingFootprint`) read live and archived JSONL history files strictly read-only — without rewriting historical files, adding a new logging service, capturing raw user prompts, or changing retention — and report selected versus emitted UTF-8 bytes plus deferred, refused, and downgraded counts at each session's opening (`moment === "prompt"`).

### Evidence Quality Values (`record.evidence`)

| Value | Source | What it proves and its limits |
| :--- | :--- | :--- |
| `confirmed` | `POST /handoff` confirmation (`commitMode: "handoff"`) | Proves the section reached the last observable IDE host boundary (`emitted`, or `replaced` for withdrawal fallbacks) with exact UTF-8 `bytes` and `emittedAt`. Does not prove that the language model read or obeyed the text. |
| `unconfirmed-legacy` | Legacy `POST /event` caller without `commitMode: "handoff"` | Records what the service selected synchronously before IDE packing; host emission was not confirmed. |
| `selection-only` | Older historical JSONL records omitting `evidence` on disk (read in memory without rewriting files) | Establishes engine selection only — never proves hook emission, actual form after downgrade, or emitted UTF-8 bytes. Kept out of `confirmed` denominators. |
| `unknown` | Handoff-mode event finalized without confirmation (dropped client, shutdown, or superseded by a newer event) | Delivery outcome is unknown (`deliveries: []`, 0 emitted bytes); excluded from byte averages and never populates `used-texts` or delivery counts. |

### Opening-Footprint Fields, Sources, and Denominators

| Field | Source | Denominator / Evidence Limits |
| :--- | :--- | :--- |
| `scope.includeArchive`, `scope.sessionFilter` | Caller options (`--history`, `--session`) | Names whether `archive/` and a single-session filter were included; deduplicated by canonical step identity across live and archived files. |
| `denominators.sessionsInspected` | Unique `(program, session)` histories found | Total histories scanned across live + archive. |
| `denominators.sessionsWithOpening` | Sessions containing at least one `moment === "prompt"` record | Equals `confirmedOpeningSessions + selectionOnlyOpeningSessions + unconfirmedLegacyOpeningSessions + unknownOpeningSessions`. |
| `denominators.excludedSessionsWithoutOpening` | Sessions with no `prompt` record (e.g. tool-only or compaction-only traces) | Explicitly excluded from opening averages so they never distort opening denominators. |
| `denominators.confirmedOpeningSessions` | Earliest `prompt` record per session with `evidence === "confirmed"` | Exact denominator for every mean and rate under `confirmed.*`. |
| `denominators.selectionOnlyOpeningSessions`, `unconfirmedLegacyOpeningSessions`, `unknownOpeningSessions` | Earliest `prompt` record per session in each non-confirmed evidence class | Separated explicitly so legacy selection-only or unknown records never pollute confirmed emission statistics. |
| `confirmed.totalSelectedBytes`, `confirmed.meanSelectedBytes` | `opening.selection.selectedBytes` (newly selected candidates before packing) | Denominator: `confirmed.sessions` (`null` when `0`). Counts UTF-8 bytes of candidate texts newly selected at opening (after host context-mark policy). |
| `confirmed.totalEmittedBytes`, `confirmed.meanEmittedBytes` | `opening.selection.emittedBytes` (sum of confirmed `deliveries[].bytes`) | Denominator: `confirmed.sessions` (`null` when `0`). Queued full forms, refused items, and failed/unknown handoffs contribute `0`. |
| `confirmed.totalEmittedMessageBytes`, `confirmed.meanEmittedMessageBytes` | `opening.selection.emittedMessageBytes` | Denominator: `confirmed.sessions` (`null` when `0`). Exact UTF-8 bytes of the composed host message actually confirmed emitted (including section separators). |
| `confirmed.emittedShareOfSelected` | `totalEmittedBytes / totalSelectedBytes` | Denominator: `totalSelectedBytes` (`null` when `0`). Shows what fraction of selected opening bytes fit in the opening hook budget. |
| `confirmed.totalDeferredCount`, `confirmed.openingsWithDeferral`, `confirmed.crowdedOpeningRate` | `opening.selection.deferredCount` | Rate denominator: `confirmed.sessions` (`null` when `0`). Counts items deferred to later events due to byte budgets or unconfirmed host handoffs. |
| `confirmed.totalRefusedCount`, `confirmed.openingsWithRefusal` | `opening.selection.refusedCount` (`too-long` dispositions + `text-refused` failures) | Confirmed openings only. |
| `confirmed.totalDowngradedCount`, `confirmed.openingsWithDowngrade` | `opening.selection.downgradedCount` (confirmed full-to-brief downgrades) | Confirmed openings only. |
| `legacySelectionOnly.sessions`, `selectionOnlySessions`, `unconfirmedLegacySessions`, `totalEstimatedSelectedBytes`, `meanEstimatedSelectedBytes` | Older records without `evidence` or `unconfirmed-legacy` records | Denominator: `legacySelectionOnly.sessions` (`null` when `0`). Selection estimate only — never reflects IDE byte limits, deferrals, or confirmed emission. |

---

## Adherence Measurement Boundary

`rizzstructions adherence` (`evaluateAdherence`) and the deterministic runtime verifier (`evaluateTimelyCoverage`) consume the same append-only history recording contract (`SRQ-RIZ-051`, `SRQ-RIZ-086`, `SRQ-RIZ-090`) with **zero model calls** and **zero extra prompt or tool-output retention**:

- **Windows open at actual non-withdrawal emission:** A follow-up window opens strictly when a `full`, `brief`, or `nudge` delivery is confirmed emitted (`delivery.emittedAt ?? record.emittedAt ?? record.at`). Deferred items awaiting room, refused items, withdrawal notices (`form: "notice"` / `reason: "withdrawal"`), and `unknown` handoff steps never open a follow-up window or satisfy check-result delivery joins.
- **Pre-emission actions never satisfy follow-up:** Any command, tool call, edit path, `situationCheck`, `until` deactivation, or independent adherence-check result occurring at or before the delivery's actual emission timestamp cannot satisfy that window or count as delivered before the check.
- **Confirmed emissions vs. legacy estimates vs. unknown steps:** `AdherenceReport.evidence` and the CLI `Evidence:` line report confirmed handoff steps/deliveries separately from legacy selection-only or unconfirmed-legacy estimates (`selection-only`, `unconfirmed-legacy`) and `unknown` handoffs, without modifying legacy JSONL files on disk and while keeping existing CLI and `--json` consumer fields unchanged. Overlapping live and `archive/` files for the same session basename are deduplicated by canonical step identity.
- **Follow-up is never equated with causation:** Observing a matching command after emission records temporal follow-up only — never proof that the model read or obeyed the instruction because of delivery. Relevance is never inferred from a rule's own trigger; deterministic runtime verification (`evaluateTimelyCoverage`) evaluates independently labelled sequences with expected instructions and decision deadlines, reporting `relevant`, `missed`, `late`, `unrelated`, `unknownEvidenceSteps`, and `correctActions` separately (crediting correct actions regardless of whether the agent acted unaided).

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
