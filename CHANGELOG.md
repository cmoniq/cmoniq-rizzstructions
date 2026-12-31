# Changelog

All notable changes to `@cmoniq/cmoniq-rizzstructions` are documented in this file.

## 0.17.0 - 2026-12-31

### Added

- Match `commandMatches` triggers by program and subcommand regardless of how the command is spelled.

### Changed

- Clarify workflow steps and document Antigravity tool-call text injection in the IDE comparison docs.

### Fixed

- Emit interface-map hints when a shell command reads a mapped file.
- Preserve dirty editor state and show an explanation box when Studio Save & Apply fails.
- Preserve handoff reports across parallel tool calls so delivered text is emitted once.

### Documentation

- Document how `commandMatches` parses commands and how events wait for parallel tool-call handoff reports.

## 0.16.0 - 2026-12-31

### added

- add cross-IDE, upgrade, outage, and all-companion final acceptance suites (SRQ-RIZ-003, SRQ-RIZ-037, SRQ-RIZ-051, SRQ-RIZ-067, SRQ-RIZ-086, SRQ-AIA-002, SRQ-AIA-003)
- unify file hints across chains, map connections, and WF-* workflows (SRQ-RIZ-009, SRQ-RIZ-108)
- implement generic contribution lifecycle, compatibility, and privilege-tier verification (SRQ-RIZ-040, SRQ-RIZ-051, SRQ-RIZ-086, SRQ-RIZ-109, SRQ-RIZ-110, SRQ-RIZ-111)
- start adherence windows at confirmed emission and add deterministic timely-coverage verification (SRQ-RIZ-051, SRQ-RIZ-086, SRQ-RIZ-090)
- record confirmed deliveries, idempotent counts, Studio evidence quality, and opening footprint (SRQ-RIZ-051, SRQ-RIZ-052, SRQ-RIZ-055, SRQ-RIZ-058, SRQ-RIZ-060, SRQ-RIZ-061, SRQ-RIZ-064, SRQ-RIZ-082, SRQ-RIZ-083)
- commit delivery state only for sections actually emitted (SRQ-RIZ-012, SRQ-RIZ-026, SRQ-RIZ-037, SRQ-RIZ-040, SRQ-RIZ-047, SRQ-RIZ-051, SRQ-RIZ-064, SRQ-RIZ-067, SRQ-RIZ-085)
- expire one-off reminders silently and withdraw emitted ongoing guidance explicitly (SRQ-RIZ-045, SRQ-RIZ-047, SRQ-RIZ-049, SRQ-RIZ-037, SRQ-RIZ-067, SRQ-RIZ-103)
- unify rule and skill lifecycles into one session ledger (SRQ-RIZ-003, SRQ-RIZ-012, SRQ-RIZ-026, SRQ-RIZ-045, SRQ-RIZ-047, SRQ-RIZ-049, SRQ-RIZ-067, SRQ-RIZ-103)

### changed

- update SRQ verification and state cells after cutover (SRQ-RAT-139, SRQ-RAT-155, SRQ-RIZ-005, SRQ-RIZ-040, SRQ-RIZ-067, SRQ-RIZ-080, SRQ-RIZ-086)
- delete superseded rattorney built-in rules, verify packed boundary, and regenerate interface map (SRQ-RAT-139, SRQ-RIZ-005, SRQ-RIZ-040, SRQ-RIZ-080, SRQ-RIZ-086)
- cut over quota advice to quotapus contributions and remove legacy code (SRQ-RIZ-079, SRQ-RIZ-040, SRQ-QTP-025)
- reduce session-quota-advice-state to generic advice delivery state (SRQ-RIZ-079, SRQ-RIZ-040, SRQ-RIZ-109)

### fixed

- Deliver the whole output of a command through a pipe. Until now, a program that read an answer of more than 64 KB could get only the first part of it, for example cut-off JSON from `rizzstructions onboard <dir> --check --json`. When the output cannot be written, for example because the disk is full, the command now names the cause and ends with exit code 1. (SRQ-RIZ-094)
- preserve distinct legacy timestamps in stepIdentityOf and align trace --opening CLI help (SRQ-RIZ-051, SRQ-RIZ-052, SRQ-RIZ-071)
- make each session event own its traces, failures, and per-moment snapshots (SRQ-RIZ-037, SRQ-RIZ-045, SRQ-RIZ-051, SRQ-RIZ-064)

### quality

- assemble synthetic API key test input at runtime to keep public leak scan clean (SRQ-RIZ-109, SRQ-HRN-116)
- isolate live companion policy and delivery effects from generic runtime and catalogue (SRQ-RIZ-005, SRQ-RIZ-009, SRQ-RIZ-040, SRQ-RIZ-072, SRQ-RIZ-074, SRQ-RIZ-075, SRQ-RIZ-079, SRQ-RIZ-080, SRQ-RIZ-084)
- make message composition deterministic and return per-item dispositions (SRQ-RIZ-026, SRQ-RIZ-037, SRQ-RIZ-047, SRQ-RIZ-066, SRQ-RIZ-067, SRQ-RIZ-085)
- compile playbook and rizzplay content into one runtime catalogue (SRQ-RIZ-003, SRQ-RIZ-004, SRQ-RIZ-044, SRQ-RIZ-048, SRQ-RIZ-072, SRQ-RIZ-073, SRQ-RIZ-076)
- add deterministic instruction lifecycle baseline fixtures and tests (SRQ-RIZ-003, SRQ-RIZ-012, SRQ-RIZ-026, SRQ-RIZ-037, SRQ-RIZ-045, SRQ-RIZ-047, SRQ-RIZ-067, SRQ-RIZ-085, SRQ-RIZ-103)

### Documentation

- record final acceptance report, rollout order, recovery steps, and pinned native integrations (SRQ-RIZ-003, SRQ-RIZ-037, SRQ-RIZ-051, SRQ-RIZ-067, SRQ-RIZ-086, SRQ-AIA-002, SRQ-AIA-003)
- update companion boundary, adherence reference, interoperability, and map docs (SRQ-RIZ-005, SRQ-RIZ-040, SRQ-RIZ-080, SRQ-RIZ-086)
- render contribution lifecycle as flowchart TD compatible with public umbrella site (SRQ-RIZ-109, SRQ-SIT-001)
- document generic contribution contract, rollout order, and policy boundary (SRQ-RIZ-040, SRQ-RIZ-109, SRQ-RIZ-110, SRQ-RIZ-111)
- regenerate reference-jump TOC block for opening-footprint and adherence boundary (SRQ-RIZ-051, SRQ-RIZ-086)
- document adherence measurement boundary and emission-anchored windows (SRQ-RIZ-051, SRQ-RIZ-086, SRQ-RIZ-090)
- document companion live-state decisions and policy boundary (SRQ-RIZ-040, SRQ-RIZ-079, SRQ-RIZ-084)
- document confirmed delivery evidence and opening-footprint fields (SRQ-RIZ-051, SRQ-RIZ-052, SRQ-RIZ-083)
- document POST /handoff confirmation, proof boundary, and rollout order (SRQ-RIZ-037, SRQ-RIZ-040, SRQ-RIZ-051)
- document silent one-off expiry and explicit ongoing withdrawals (SRQ-RIZ-049)

## 0.15.0 - 2026-12-30

### Added

- Support `text` rules in handbook `ruleFiles` and the `addsText` condition for conditional instructions and reminders, surfacing matching rules immediately after a tool call or shell command adds a matching line to a file in a Git repository. `rizzstructions onboard <dir> --check` verifies these rules with `"example": { "text": "…" }` and reports them as open steps outside a Git repository.
- Check for uncovered files, folders, and commands referenced by rule files during `rizzstructions onboard <dir> --check`, asking for either a matching rule or an explicit reason.
- Ask during `rizzstructions onboard <dir> --check` which workflow step (`command`, `path`, or `text`) a rule belongs to—or record a `reason` alongside the quote via `rizzstructions targets set`—whenever a rule would have matched 20 or more of the last 100 commits. An onboarding that was complete can have open steps again.

### Changed

- Require `@cmoniq/cmoniq-rizzler` `^0.8.0`.
- Extend truncated quotes in `ruleFiles` to the full enclosing sentence or Markdown table row during rule onboarding (keeping existing stored handbook quotes unchanged until updated via `rizzstructions targets set`).
- Drop `situation` skills on context compaction when none of their triggers or session focus needed them since the previous compaction, restoring them in full on their next match.
- Remind agents in the reading prompt to finish independent work before asking a blocking question.
- Emit one outcome line per request, stream `/moments` over SSE, and defer hook session archives.

### Fixed

- Stop `rizzstructions onboard <dir> --check` from counting a `namesPath` rule as reachable when only a parent directory above the project matches.
- Parse indented code blocks inside Markdown list items line by line when extending onboarding quotes.
- Prune idle per-IDE session state and harness status files, and statically import lifecycle telemetry to prevent pruned-build shutdown crashes.
- Filter onboarding guide tautologies, resolve target test paths cleanly, and compact repeated post-edit mirror notices.

### Removed

- Remove the pre-reply response-opening hook injection (`response-opening`, `createResponseOpeningInstruction`, and `renderResponseOpening`), which `rattorney` now returns directly in its tool responses. Update `rattorney` together with this version.

### Documentation

- Document `addsText` post-write rules, post-compaction skill retention, onboarding quote extension, uncovered-location and commit-frequency onboarding prompts, and the removal of the response-opening state namespace.

## 0.14.0 - 2026-12-29

### Added

- `rizzstructions init` names `rizzstructions onboard` as the next step for each project.
- `rizzstructions onboard <dir> --check` lists what is still open in the setup of a project, with the cause and the next command. It ends with exit code 0 when nothing is open.
- The check names every section of a rule file for which the handbook holds neither a quote nor a reason, so no section is skipped unnoticed.
- The rules that a project already has arrive when they matter. `rizzstructions onboard` lists the rule files of the project, such as `AGENTS.md`, `CLAUDE.md` and `CONTRIBUTING.md`. `rizzstructions targets set` takes a rule from them as a quote with a command or a path, and an agent then sees the quote, word for word, at that command or path. In Antigravity no text can arrive there.
- The condition `namesPath` for conditional instructions and reminders: the work names a file or folder of the project, in a tool call or in a shell command.
- In a folder that only holds projects, `rizzstructions onboard` lists them.
- `rizzstructions adherence` reports `not-needed` when the situation of an instruction never occurred (`situationCheck`), and shows the results of the check scripts that rizzdecks declare.

### Changed

- Require `@cmoniq/cmoniq-config` `^0.10.0`, `@cmoniq/cmoniq-ide-adapter` `^0.16.0`, and `@cmoniq/cmoniq-rizzler` `^0.7.0`.
- Move cockpit navigation links into the left brand switcher in the Studio web UI.
- Make starter craft domains framework-agnostic with explicit maintainer checks.

### Removed

- `rizzstructions onboard` no longer proposes conditional instructions, and its JSON no longer has the field `proposedInstructions`. The text search behind it found too few of the rules. Now the agent reads the rule files and chooses.

### Fixed

- The Studio offers only moments that really occur for a new instruction.
- `rizzstructions validate --project-dir` accepts short texts that only describe a test command, and names a command to write instead of one it refuses.
- `rizzstructions targets set` refuses a document that holds no handbook, such as `{}`, and leaves the stored handbook as it is. Until now, the document replaced it.
- Honor disabled IDEs from `cmoniq-tools.json` in `init`, `update`, and `doctor`.

## 0.13.0 - 2026-12-28

### Added

- `rizzstructions onboard` also reads the commit hooks, CI workflows and release steps of a project, and proposes conditional instructions for you to approve. It writes nothing itself and understands English guides only.
- `init` and `doctor` results carry a link (`uiLink`) into Studio. Studio opens the view named in its address and has a compact view for IDE panes.
- `rizzstructions validate --project-dir <dir>` checks that the paths a project handbook names exist, and refuses commands that would run over the whole repository.

### Changed

- `rizzstructions onboard` speaks about code, tests and builds only when it finds source code, at most three directory levels down. A folder of notes gets a guide that fits it.
- The background service is started by its recorded owner: when the tools registry names a systemd user unit, rizzstructions uses `systemctl`, and `doctor` names that command. `init` keeps a recorded unit of the Studio page.
- The first message of a session shows the abilities to choose from, in a shortened list.
- The guidance for reading short replies is clearer, and refusals name the way out.
- Studio clears old content as soon as it loads something new, and the layout no longer jumps.

### Removed

- The moments `turn.ended` and `idle` of conditional instructions. No session ever raised them, so an instruction that waited only for them never arrived. `rizzstructions validate` names every entry that still uses one.

### Fixed

- Waiting tasks are shown up to the limit once per turn, not once per event.
- The Rizzdecks tab gives new skills, slices and reminders ids that are still free, and keeps the right slice selected after a move.
- `onboard` no longer suggests commands that run over the whole repository.

### Documentation

- Describe what `onboard` reads and proposes, `validate --project-dir` and the Rizzdecks tab. Describe the onboarding in one session, with and without wotter.

## 0.12.0 - 2026-12-28

### Added

- Add the **Rizzdecks** tab and inspect-and-edit workbench in `rizzstructions ui` with live `rizzler` preview, showing every compiled message's trigger, settings, delivery count, and verified tool pairings.
- Add `rizzstructions adherence` (with `--since` date-window filtering) and `followUpCheck` validation to evaluate instruction adherence, classify built-in engine prompts, and track request-reading and requirement-identification adherence.
- Add `rizzstructions --check-briefs` for canonical full/brief/nudge form validation and keep a deduplicated collection of used texts per session.
- Add deferred-wakeup conditional instruction delivery with restart-safe deduplication (`deferred-wakeups` namespace), and suppress delivery on program prompts after a user or unknown prompt.
- Record prompt delivery failures in service history, surface them in `rizzstructions trace`, and allow `HistoryStore` to open read-only for `trace` and offline Studio inspection.
- Add `#session` deep links, a live `Cockpits` switcher, a `Ctrl+K` palette, running-UI reuse, claimed-task links to `rattorney`, and grouped project-handbook lanes in Studio.
- Let reminders in the general layer or a rizzplay wait for a named `situation` driven by `triggers` (refusing unreachable situations), mark the current request in active-request lists, and print contribution-guide rules (AI rules first) in `rizzstructions onboard`.

### Changed

- **Breaking:** deliver every text in full once, and again after compaction. While the context holds it, only a conditional instruction whose trigger matches again speaks, as one line and at most once per message. Attention-budget and cadence keys (`tokensPerWindow`, `windowSteps`, `formSplit`, `priorityWeights`, `minSteps`, `promptBytes`, `toolBytes`, `heartbeatInterval`, and instruction `cadence`) are retired and flagged by `rizzstructions doctor`.
- Overhaul `rizzstructions ui` with a master-detail Skills view, folded edit forms, fixed Prompt Matrix overflow, aligned top bar and theme toggle, and clean narrow-viewport (`375px`) layout.
- Keep situation-less general reminders active across `focus_work` changes, ask about a changed repository file only once without 12-tool-call checkpoints, and retain archived histories for 30 days and up to 2 GB (up from 14 days and 200 MB).
- Require `@cmoniq/cmoniq-config` `^0.8.0`, `@cmoniq/cmoniq-ide-adapter` `^0.14.0`, and `@cmoniq/cmoniq-rizzler` `^0.5.0`, and regenerate verified pairings including `wotter`.

### Fixed

- Remember which texts a session holds across service restarts and hook processes (`lastStatus` restoration), keep texts during compaction preparation, and record actual withdrawal reasons on deactivated history transitions.
- Match `commandMatches` against executed commands, match `pathContains` against project files written by shell commands, refuse always/never predicates, and isolate individual `when` predicate errors so only the failing prompt is omitted.
- Filter scope skills by `machineEnv`, select tied nested path handbooks alongside the repository handbook, preserve flat target skills during `adopt`, validate playbooks before writing skill files in `skill set`, and remove deleted skills from `general.skills` in Studio.
- Fix `init --ide none` guidance, request-reading briefs, atomic focus hints, repeated same-turn post-edit-mirror compaction, session-deleted leaks, monorepo onboarding inference, response-opening path capping, offline read-only Studio polling, and `design-system` directory resolution from `dist/build-<hash>` builds.
- Read `rizzstructions trace` from service history (with `--history` usage), name every new file in post-edit checks, surface file requirement chains once regardless of path format, give starter reminders a working situation, and replace hardcoded placeholder names in built-in prompts.

### Documentation

- Document the attention-free delivery model, `followUpCheck` and `rizzstructions adherence` (`--since`), built-in engine prompt adherence, prompt failures in `trace`, `--check-briefs`, the **Rizzdecks** tab and verified pairings, `deferred-wakeups`, program-prompt suppression, executed-command `commandMatches`, used-texts history, situation-less reminders, and open-request `requestMatches` non-nudging.

## 0.11.0 - 2026-12-26

### Added

- Deliver low-noise, dismissible in-chat subscription-switch nudges from `quotapus` via machine-wide `POST /state` (`namespace: "quota-advice"`).
- Support situation-triggered skills that wait for matching conditions and arrive once in full, plus alternative trigger conditions on session prompts.
- Select usage manuals automatically from a session's active tool calls.
- Add a `Restart=always` `systemd --user` unit installer for `rizzstructions ui`.

### Changed

- Decouple compaction preservation from hardcoded `squirrelevant` recall pointers so compaction summaries track active scopes and open requests cleanly.
- Judge writes without an active focus using `@cmoniq/cmoniq-ide-adapter`'s shared shell-command inspector, and list projects in the catalog only when they have deliverables.

### Fixed

- Preserve open requests across session compactions and service restarts.
- Leave existing playbook files untouched during `rizzstructions init`, and report damaged playbook errors clearly without suggesting destructive replacement.
- Skip incomplete instruction files gracefully instead of failing the session, and refuse unknown trigger conditions or malformed match hints loudly.
- Ensure active session focus delivers exactly the abilities it names while letting changed files select the matching project.

### Documentation

- Document the `POST /state` API, the live-state push and in-chat nudges protocol, situation-triggered skills, saved contracts, and the `rizzstructions ui` systemd unit installer.

## 0.10.1 - 2026-12-24

### Fixed

- Honor explicit single-IDE installation scoping (`rizzstructions init --yes --ide <ide>` and `--ide none`) and per-IDE registry toggles in `rizzstructions doctor --json`, so scoped installations on multi-IDE machines no longer fail on unselected IDEs.

## 0.10.0 - 2026-12-24

### Added

- Gate the standalone `focus_work` MCP tool offer on single-owner `focusWorkOwner` resolution so `focus_work` is only offered by `rizzstructions` when `rattorney` is absent or disabled, and resolve full profile catalogs in `focus` commands.

### Changed

- Require `@cmoniq/cmoniq-ide-adapter` `^0.9.0`.

### Fixed

- Strip `squirrelevant` context-section landmark wrappers when `squirrelevant` is not enabled in the tools registry, compact repeated `post-edit-mirror` checks after the first newly modified file in a turn, and log actual post-budget delivered token counts.
- Require both `reqcoon` registry enablement and the `reqcoonLookup` toggle before activating requirement-identification prompts.
- Fix `rizzstructions onboard` generated `conditionalInstructions` examples to use canonical `tool.after` events and `trigger.when` objects, strictly validate canonical event names and trigger structure, and surface the exact bare session ID in request-reading prompts.

## 0.9.0 - 2026-12-24

### Added

- Add opt-in telemetry (`rizzstructions telemetry`), feedback submission (`rizzstructions feedback`), `doctor` telemetry status, opt-in lifecycle pulses, and local usage recording.
- Add onboarding gotchas, playbook-path validation, and configurable `attention.heartbeatInterval`.

### Changed

- Forward named `profile`, explicit `none`, and dynamic `focus_work` catalog menus in the standalone focus server.
- Enforce the onboarding no-playbook-paths rule, raise the default drift-heartbeat interval to 12, set Claude Code `alwaysLoad` on the fallback MCP server, and keep untasked turns quiet while surfacing chain-propagation immediately across read and edit tools.
- Require `@cmoniq/cmoniq-config` `^0.5.0`, `@cmoniq/cmoniq-logging` `^0.7.0`, and `@cmoniq/cmoniq-ide-adapter` `^0.8.0`.

### Fixed

- Stagger append-only refresh phases, cap accountability path lists, and align append-only pacing, `observeOnly` deferral, and mid-turn delivery across all supported IDEs.

### Documentation

- Document `rizzstructions telemetry`, `rizzstructions feedback`, `attention.heartbeatInterval`, append-only `minSteps` pacing, and `observeOnly` IDE delivery across `README.md`, `docs/reference.md`, and `llms.txt`.

## 0.8.0 - 2026-12-23

### Added

- Add `rizzstructions onboard [dir] [--id <project-id>] [--config <dir>] [--json]`: a deterministic, zero-LLM read-only project directory inspector (supporting git repository roots, nested monorepo subdirectories, and plain non-git directories) that prints detected project signals, exact playbook write commands for project handbooks, project skills, and conditional instructions with all three prompt forms (`full`, `brief`, and `nudge`), and exact `validate` / `targets test` verification commands.

### Fixed

- Bring the registered MCP server declaration into sync during `rizzstructions update`.
- Scope `rizzstructions uninstall --purge` strictly to the playbook directory named in the tool registry without touching IDE configuration directories.
- Decrypt SOPS-encrypted MCP server secret files transparently when resolving scope MCP servers.
- Pin the detached `rizzstructions serve` daemon working directory to the system temporary directory so it never locks project worktrees.

### Documentation

- Document `rizzstructions onboard` and `rizzstructions ide` commands across `README.md`, `docs/reference.md`, and the bundled `use-rizzstructions` skill.

## 0.7.0 - 2026-12-22

### Added

- Wire bundled self-deck skill delivery and cleanup into `init`, `update`, and `uninstall`.
- Register declarative `mcpServer` metadata and delegate `rizzstructions ide` subcommands to `@cmoniq/cmoniq-ide-adapter`.

### Changed

- Replace `--remove-config` with `--purge` on `rizzstructions uninstall`.
- Relicense `@cmoniq/cmoniq-rizzstructions` from FSL-1.1-ALv2 to Apache-2.0, update package `homepage` to `https://cmoniq.eu/#tool-rizzstructions`, add thin GitHub Actions CI workflow and live npm/CI badges, and require `@cmoniq/cmoniq-config` `^0.4.0` and `@cmoniq/cmoniq-ide-adapter` `^0.7.0`.

### Fixed

- Clean IDE plugin slots and default configuration directories thoroughly during `uninstall`.

### Documentation

- Document `--purge` on `rizzstructions uninstall` and embed an architecture diagram across `README.md` and `llms.txt`.

## 0.6.4 - 2026-12-22

### changed

- align offline-mode conditional instruction with local SQLite and retired --local (SRQ-RIZ-020)
- ship verbatim FSL-1.1-ALv2 LICENSE and widen @cmoniq/cmoniq-ide-adapter to ^0.5.0 (SRQ-HRN-116)

### fixed

- the archive and the sequence number follow the last whole record of a history (SRQ-RIZ-051)
- inject offline instruction only in real outages and announce recovery (SRQ-RIZ-020)
- stop duplicate rizzstructions doctor output (SRQ-HRN-093)

### quality

- keep the archive tests in the file the requirement names (SRQ-RIZ-051)
- one ladder of the priorities, the purpose of the new functions, and the curated changelog of 0.6.1 (SRQ-RIZ-037, SRQ-RIZ-047, SRQ-HRN-093)

## 0.6.3 - 2026-12-22

### Fixed

- Move project handbook selection into the persistent `rizzstructions` service so active written paths (including nested git repositories), explicit host signals, and claimed task projects resolve consistently across both in-process and hook-per-process IDEs without switching on read-only tool calls, retiring client-side sticky drift state.
- Report remaining Codex plugin activation steps in `rizzstructions init`, refresh and re-register the Codex plugin copy during `rizzstructions update`, and have `rizzstructions doctor` verify Codex plugin readiness rather than only checking file presence.
- Point the Claude Code marketplace manifest (`marketplace.json`) at an existing plugin directory in the published package.
- Require `@cmoniq/cmoniq-ide-adapter` `^0.4.1` for Codex registration and plugin-slot readiness APIs.

### Documentation

- Update the technical reference for service-side project handbook resolution and Codex plugin registration across `init`, `update`, and `doctor`.

## 0.6.2 - 2026-12-22

### Changed

- Update offline-mode guidance to instruct explicit `rattorney land --local` when working disconnected.
- Align declared `engines.node` and README badges to Node.js `>=22.0.0`, normalize the package `bin` path, and link the README companion footer to `https://cmoniq.eu`.

### Fixed

- Bound history archive age and total byte size with automatic sweeps during append.
- Omit context marks and skip uncarried tool-hook deliveries on agentic IDEs whose hook capabilities do not support them.

## 0.6.1 - 2026-12-22

### Fixed

- Resolve the symlink of the command of the CLI before the guard that keeps a library from running its dispatch.

## 0.6.0 - 2026-12-22

### Added

- Replace generic requirement-search instructions with the active claimed task's governing requirements and concepts when task requirement context is available.

### Fixed

- Sharpen the four-ears request-reading cue for strict ear separation without cross-field copying.
- Stage TypeScript build output and swap compiled files into `dist/` atomically during rebuilds so running hosts never encounter missing modules.

### Documentation

- Document claimed-task requirement context injection in the request-contract documentation.

## 0.5.0 - 2026-12-21

### Added

- Additive lifecycle CLI (`init`, `update`, `doctor`, `uninstall`, `packs`) and Playbook mutation CLI (`validate`, `reminder`, `domain`, `skill`, `targets`).
- Selective `adopt` and `unadopt` for native `SKILL.md` files and sibling tool `rizzplay`s.
- `focus` CLI and `focus_work` MCP server with named `focusProfiles` and unloaded-focus withdrawal.
- Codex support, command-output triggers, Playbook Studio Live Context Mix and historic swimlane timeline, compaction preservation directives, and Public Tier 2 kit (`README.md`, `docs/quickstart.md`, `docs/reference.md`, `llms.txt`, and `assets/`).

### Changed

- Unified 3-form (`full`, `brief`, `nudge`) prompt model with attention-budgeted cadences and activation windows.
- Resolved config and state roots via `@cmoniq/cmoniq-config`.

### Fixed

- CLI and MCP server versions now read directly from `package.json` instead of hardcoding `0.1.0`.
- `update` preserves user-edited playbook rule files instead of overwriting starter domains.
- `createRizzstructionsTool` sets dispatch order `10` so `rizzstructions` runs after state-publishing hooks.
- Refused invalid `adopt` scope flags and scrubbed personal test fixtures.

## 0.3.0 - 2026-12-06

### added

- the rizzstructions service (`rizzstructions serve`): one loopback service for every program (OpenCode, Claude Code, Antigravity) accepting published session state, running work identification, and serving deliveries
- skills in the registry with three forms (`full`, `brief`, `nudge`), priorities, triggers, and an attention budget (`5000` tokens per `10` steps, `50/30/20` split) that paces injections via `context`
- structured, removable visual banners (`[rizz:<id>] ... [/rizz:<id>]`) for context injections and persisted skill scheduler state (`skill-states.json`) across service restarts
- Studio UI management for skills (forms, priority, triggers, placement, and cadence preview)
- Claude Code plugin (`hosts/claude-code`) and marketplace; `rizzstructions cue --host <agent> --stdin`; `npm run pack:claude-code` packs the plugin with its runtime at the package version

### changed

- adopted the new terminology across README, docs, and Studio: **target skillset** (was set), **usage manual** (was tool), **conditional instruction** (was cue), **full skill / skill brief / skill nudge**
- moved general-layer skills to `skill-store/` and retired the OpenCode skill gate; OpenCode now acts as a client of the rizzstructions service (`rizzstructions-opencode`)
- without `--config`, rules are read from `$RIZZSTRUCTIONS_CONFIG_DIR`, then `~/.config/rizzstructions`, and only then `~/.config/opencode`
- work identification runs through `quotapus` with deterministic signal fallback

## 0.2.0 - 2026-11-30

### added

- the studio can run in a view-only mode: it shows the rules of the sets and refuses every change
