# Changelog

The changelog of `rizzstructions`. Every release adds a section at the top, and the section
of the newest release is the text of the release of the Forgejo — unchanged, so the release
and the changelog cannot drift apart.

## Unreleased

### added

- `rizzstructions update [--config <dir>] [--json]` brings a machine to the current version of rizzstructions: it re-applies the parts of the installation that an upgrade changes — the wiring of the IDEs and the entry of rizzstructions in the tools registry — and it never writes the playbook or its rules files, the `AGENTS.md` of a domain included, the way `init --force` does. A machine that is up to date is left as it is: the command reports `nothing changed` and writes no file. A machine that carries no installation is refused, with the verdict, the cause and the way out
- the entry of rizzstructions in the registry of the tools of the machine names both of its tools — `createRizzstructionsTool` and `createProjectHandbooksTool` — so the interface of the agentic IDEs loads both of them, and `rizzstructions uninstall` takes both of them out with the entry
- `rizzstructions adopt <tool>` hands the skills of a tool to rizzstructions: the registry names `governedBy: "rizzstructions"`, the rizzplay of the tool is written by the tool itself and the native skills the tool had written are deleted — only those, and only when they lie in the skill folder of an IDE
- `rizzstructions unadopt <tool>` gives the skills of a tool back to the tool: its rizzplay is taken out of the store, its standalone skills are written into the skill folders of the IDEs (`--ide auto` or the names of the IDEs) and the registry records the exact paths that were written
- `rizzstructions adopt <path-to-SKILL.md>` takes a native skill file — the `SKILL.md` of an IDE or of a third party — into the playbook: the body of the skill, its entry in the registry and its id in the scope it belongs to; with `--remove-native` the file it took is deleted as well, but only when it lies in the skill folder of an IDE
- the prompts of a rizzplay are read-only in the command line and in the studio: a command that names such an id is refused (`REFUSED: <id> is governed by <tool>; change it with the configuration of <tool> ... or hand it back with \`rizzstructions unadopt <tool>\``), the read commands — `targets list`, `targets describe` and `trace` — name the tool that governs every prompt they show, and the studio shows the prompts of the tools with the badge of their tool, with every control of them disabled
- `skills/enrich-an-adopted-skill/SKILL.md` — the bundled agent skill that pairs with the import of a native skill: it says how to write the brief, the nudge, the priority and the triggers that the file of a third party does not answer

### changed

- every rizzplay has one writer: the tool that owns the deck writes it, through rizzler. The refresh of rizzstructions hashes the deck and the config files that the entry of the tool names, compares the hash with the hash of the rizzplay in the store, and calls the push function that the entry names when the rizzplay is missing or the hash no longer holds; rizzstructions compiles the rizzdeck of no tool itself (SRQ-RIZ-072)
- a tool whose entry names no push function, or whose push function fails, keeps the rizzplay that the store holds, and `rizzstructions doctor` names the tool and the reason
- both tools of rizzstructions work without options: the playbook of the machine, the directory of the session and the file the badge of the host reads are the defaults of the tools themselves — the tool writes the state of the session into that file, in the format the badge reads
- `rizzstructions init` names the tools that could be adopted — a tool with a rizzdeck that rizzstructions does not govern — and writes nothing of them
- `rizzstructions init` makes the playbook ignore the generated files: the store of the rizzplays is written into the playbook, and a playbook that is a git work tree does not carry it into a commit
- `rizzstructions adopt <tool>` writes the path of the rizzplay it compiled into the entry of the tool (`rizzplay`), and `rizzstructions unadopt <tool>` takes that path away again with the file it names
- `rizzstructions uninstall` gives the skills of the tools it governs back to the tools themselves before it takes itself out of the registry
- the registry key of a conditional instruction is now `conditionalInstructions` — in `general`, in `scopes.develop`, in `scopes.use`, in `domains.<id>` and in the flat legacy form
- the delivery of the project handbooks hears the origin of the interface and nothing else: the tool of the project handbooks hands the delivery the prompts of the developer only — a prompt a program sent and a prompt whose marks name no origin keep the project handbook of the session where it is, and the request of the session stays the one of the developer (SRQ-AIA-016)
- the exception of that rule: a prompt without a mark — the headless route of OpenCode (`opencode run --auto`) sends its prompts that way — does not classify the work any more, so a session of the headless route keeps the project handbook it has until a prompt with the mark of the developer arrives; the interface writes a WARN line that names the prompt
- the command line of a hook is now `rizzstructions hook --host <agent> --stdin`
- the code identifiers, the modules and the file names say **conditional instruction** and **project handbook**; the module of the conditional instructions is now `src/conditional-instructions/`

### removed

- the skip of the delivery on the metadata of the host: the mark of a program is the mark of the interface, and the interface reads it — the delivery reads the origin it names and nothing else
- the compile of the rizzdecks of the tools: rizzstructions does not compile a deck any more — the tool that owns the deck writes its rizzplay through rizzler, and rizzstructions asks the tool to do it
- the old names: no alias, no re-export, no second key — the reader knows one name only

### fixed

- a scope flag of `rizzstructions adopt` is refused when it carries no value or an empty value: `--domain` and `--target` without a value, or with `""`, are refused by their name instead of leaving the skill silently in the general layer
- a trigger of a skill brings the full skill only once the skill's share of the attention budget has paid back the last one: a trigger on the prompt matches on every step of a turn, and brought the full skill on every step, which filled the context of OpenCode until it compacted again and again (SRQ-RIZ-035)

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
