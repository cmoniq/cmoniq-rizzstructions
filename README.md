<!-- generated: public-kit.readme-header -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/lockup-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./assets/lockup-light.svg" />
    <img src="./assets/lockup-light.svg" alt="rizzstructions by Cmoniq — Just-in-time agent instructions, playbooks, and craft domains" width="740" height="110" />
  </picture>
</p>

<p align="center"><strong>Your agent gets the exact rule, handbook, or skill it needs at the exact moment it applies — paced across full, brief, and nudge forms without bloating every turn.</strong></p>

<p align="center">
  <img src="./assets/badges.svg" alt="Apache-2.0 · Node.js >= 22 · Multi-IDE · Playbook Studio" width="568" />
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@cmoniq/cmoniq-rizzstructions"><img src="https://img.shields.io/npm/v/%40cmoniq%2Fcmoniq-rizzstructions?style=flat-square&amp;color=0EB39C&amp;label=npm" alt="npm version" /></a>
  &nbsp;
  <a href="https://github.com/cmoniq/cmoniq-rizzstructions/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/cmoniq/cmoniq-rizzstructions/ci.yml?branch=main&amp;style=flat-square&amp;label=CI" alt="CI status" /></a>
</p>

<p align="center">
  <a href="docs/quickstart.md"><strong>Quickstart</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="docs/reference.md"><strong>Technical Reference</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="llms.txt"><strong><code>llms.txt</code> (For Agents)</strong></a>
</p>
<!-- /generated -->

---

**rizzstructions** (`@cmoniq/cmoniq-rizzstructions`) delivers conditional, event-driven reminders, project handbooks, craft domains, and skills across OpenCode, Claude Code, Codex, and Antigravity. Instead of dumping every rule into one static prompt, it matches the active repository, edited paths, hosts, and keywords deterministically and delivers every instruction in full when its situation begins, then stays silent while the context of the agent holds it.

<!-- generated: public-kit.readme-glance -->
- **Why** — Right rule at the right moment · In full once, then silent · Zero-friction multi-IDE coexistence · Selective `adopt` and Playbook Studio → [more](#why-rizzstructions)
- **Better with** — <img src="./assets/companions/rattorney.svg" alt="" width="20" height="20" align="absmiddle" /> rattorney · <img src="./assets/companions/squirrelevant.svg" alt="" width="20" height="20" align="absmiddle" /> squirrelevant · <img src="./assets/companions/tracehound.svg" alt="" width="20" height="20" align="absmiddle" /> tracehound · <img src="./assets/companions/quotapus.svg" alt="" width="20" height="20" align="absmiddle" /> quotapus → [gains](#better-with-cmoniq)
- **Start** — `npm install -g @cmoniq/cmoniq-rizzstructions` then `rizzstructions packs` → [Get Started](#get-started)
- **Surface** — `rizzstructions init` / `update` / `doctor` / `uninstall` · `rizzstructions packs` / `validate` · `rizzstructions onboard [dir]` · `rizzstructions reminder` / `domain` / `skill` / `targets` · `rizzstructions adopt` / `unadopt` · `rizzstructions rizzplays list` / `show` · `rizzstructions focus` / `mcp` · `rizzstructions ide` · `rizzstructions hook` / `serve` / `trace` / `adherence` · `rizzstructions ui` → [Interface Surface](#interface-surface)
<!-- /generated -->

<!-- diagram-spec: ./assets/architecture.json -->
<p align="center">
  <img src="./assets/architecture.svg" alt="Session Signals and Playbook Sources -> rizzstructions Router and Pacer -> Active IDE Prompt and Playbook Studio" width="840" />
</p>

```text
WITHOUT rizzstructions — static AGENTS.md either stays tiny or bloats every turn:
  all project rules + all skills pasted upfront -> context burned on irrelevant instructions

WITH rizzstructions — deterministic routing + one full delivery per context:
  1. match       Layer 0 focus -> Layer 1 repo/path/host/keyword signals (<1 ms, zero LLM)
  2. window      opens conditional instructions on trigger, closes cleanly at turn-end or until-condition
  3. deliver     brings the full text once, again after a compaction, and stays silent while the context holds it
  4. govern      compiles sibling rizzplays & selectively adopts native skills without touching IDE settings
```

<p align="center"><sub><em>Event-driven instruction routing, one full text per context, and additive multi-IDE delivery.</em></sub></p>

## Why rizzstructions

- **Right rule at the right moment** — routes project handbooks (`develop` and `use` scopes), craft domains, and triggered skills deterministically in under 1 ms with zero LLM calls on Layer 0/1.
- **In full once, then silent** — delivers the full text when its situation begins and again after a compaction. While the context holds the text, only a conditional instruction whose trigger matches again speaks: as a one-line `nudge`, at most once per message of the developer.
- **Zero-friction multi-IDE coexistence** — installs additive plugin slots for OpenCode, Claude Code, Codex, and Antigravity without modifying `opencode.json`, `~/.claude/settings.json`, or user-authored native skills.
- **Selective `adopt` and Playbook Studio** — adopt any native `SKILL.md` or Cmoniq tool `rizzplay` into your playbook (`unadopt` restores standalone skills), validate via CLI, or inspect live context mix in `rizzstructions ui`.

<!-- generated: public-kit.readme-companions -->
## Better with Cmoniq

rizzstructions runs on its own. Each tool below adds a gain when it runs next to it.

<details>
<summary><img src="./assets/companions/rattorney.svg" alt="" width="20" height="20" align="absmiddle" />&nbsp; <strong>+ rattorney</strong> — Deliver rattorney's config-aware rizzplay and enforce task-focus abilities automatically in your IDE.</summary>

rizzstructions refreshes rattorney's compiled rizzplay through rattorney's push hook whenever rattorney's config changes, serves request-contract instructions by phase, and binds active task focus profiles without standalone skill duplication.

```bash
npm install -g @cmoniq/cmoniq-rattorney
rattorney init --yes
```

→ [github.com/cmoniq/cmoniq-rattorney](https://github.com/cmoniq/cmoniq-rattorney)

</details>

<details>
<summary><img src="./assets/companions/squirrelevant.svg" alt="" width="20" height="20" align="absmiddle" />&nbsp; <strong>+ squirrelevant</strong> — Keeps the active scopes and requests across compaction while squirrelevant's own hook preserves recall pointers and drops superseded injections.</summary>

On compaction.before, rizzstructions emits one preservation directive naming active scopes and active requests, while squirrelevant's parallel ide-adapter hook preserves bounded active recall pointers and every injected prompt carries an origin mark so squirrelevant cuts older copies cleanly.

```bash
npm install -g @cmoniq/cmoniq-squirrelevant
squirrelevant init --yes
```

→ [github.com/cmoniq/cmoniq-squirrelevant](https://github.com/cmoniq/cmoniq-squirrelevant)

</details>

<details>
<summary><img src="./assets/companions/tracehound.svg" alt="" width="20" height="20" align="absmiddle" />&nbsp; <strong>+ tracehound</strong> — Inspect every rule, handbook, and skill delivery event in one read-only cross-tool session timeline.</summary>

rizzstructions logs structured cmon_session and cmon_trace records via cmon-logging so tracehound can trace why each prompt fired alongside sibling tool events.

```bash
npm install -g @cmoniq/cmoniq-tracehound
tracehound install-skill
```

→ [github.com/cmoniq/cmoniq-tracehound](https://github.com/cmoniq/cmoniq-tracehound)

</details>

<details>
<summary><img src="./assets/companions/quotapus.svg" alt="" width="20" height="20" align="absmiddle" />&nbsp; <strong>+ quotapus</strong> — Deliver dismissible in-chat subscription-switch nudges from quotapus's live quota advice and route optional target identification through quotapus's local gateway.</summary>

quotapus pushes ranked subscription pools and active dismissals to rizzstructions' machine-wide state (POST /state, namespace: quota-advice) so rizzstructions emits low-noise switch nudges across OpenCode, Claude Code, Codex, and Antigravity, while rizzstructions optionally routes ambiguous target identification through quotapus's loopback gateway.

```bash
npm install -g @cmoniq/cmoniq-quotapus
quotapus init --yes
```

→ [github.com/cmoniq/cmoniq-quotapus](https://github.com/cmoniq/cmoniq-quotapus)

</details>

<sub>All Cmoniq tools: <a href="https://cmoniq.eu">cmoniq.eu</a></sub>
<!-- /generated -->

## Get Started

Requires **Node.js >= 22**. Runs 100% locally — only `breath-and-align` is enabled by default; all craft domains and additional reminders are opt-in.

```bash
npm install -g @cmoniq/cmoniq-rizzstructions   # 1. Install the CLI and Studio UI
rizzstructions packs                           # 2. Inspect available neutral starter packs
rizzstructions init --yes                      # 3. Write playbook, registry entry, and IDE plugin slots
rizzstructions doctor --json                   # 4. Verify playbook, registry, plugin slots, and service
```

### MCP Client Config

Add `rizzstructions mcp` (`io.github.cmoniq/rizzstructions`) to your MCP client configuration to expose the focus MCP server:

```json
{
  "mcpServers": {
    "rizzstructions": {
      "command": "rizzstructions",
      "args": ["mcp"]
    }
  }
}
```

[![rizzstructions MCP server on Glama](https://glama.ai/mcp/servers/cmoniq/cmoniq-rizzstructions/badges/score.svg)](https://glama.ai/mcp/servers/cmoniq/cmoniq-rizzstructions)

Browse the `rizzstructions` listing on [Glama](https://glama.ai/mcp/servers/cmoniq/cmoniq-rizzstructions) to inspect its quality score and metadata, or test MCP servers with the [Glama MCP Inspector](https://glama.ai/mcp/inspector).

> [!TIP]
> Ready to add a project handbook, dry-run routing, adopt a skill, or open the Studio UI? See the **[5-Minute Quickstart](docs/quickstart.md)** for a copy-paste agent setup prompt and workflow recipes.

## Interface Surface

| Command | Purpose |
| :--- | :--- |
| `rizzstructions init` / `update` / `doctor` / `uninstall` | Additive lifecycle management for playbook, tool registry, and IDE plugin slots |
| `rizzstructions packs` / `validate` | List neutral starter packs or validate `targets.json` and playbook files |
| `rizzstructions onboard [dir]` | Inspect any project directory read-only and print the binding rules of its contribution guides and exact playbook authoring and verification commands (`--json`) |
| `rizzstructions reminder` / `domain` / `skill` / `targets` | Mutate and test reminders, craft domains, skills, and project handbooks (`--json`) |
| `rizzstructions adopt` / `unadopt` | Adopt a native `SKILL.md` or Cmoniq tool's `rizzplay` (or restore standalone skills) |
| `rizzstructions rizzplays list` / `show` | Inspect compiled read-only `rizzplay` entries from sibling tools |
| `rizzstructions focus` / `mcp` | Declare active session abilities and expose the focus MCP server |
| `rizzstructions ide` | Manage IDE MCP wiring, agent permissions, and Cmoniq registry toggles (delegated to `@cmoniq/cmoniq-ide-adapter`) |
| `rizzstructions hook` / `serve` / `trace` / `adherence` | Run hook evaluation, background daemon, inspect delivery trace logs, or evaluate deterministic instruction adherence (`--json`) |
| `rizzstructions ui` | Launch the optional local Playbook Studio and Live Context Mix viewer |

<!-- generated: public-kit.readme-footer -->
## Documentation

| Document | What's Inside |
| :--- | :--- |
| **[Quickstart Guide](docs/quickstart.md)** | 5-minute install, copy-paste agent setup prompt, starter packs, target routing, and Studio UI |
| **[Technical Reference](docs/reference.md)** | Complete CLI commands and flags, 3-form prompt model, delivery rules, activation windows, target identification, rizzplays, and focus profiles |
| **[`llms.txt`](llms.txt)** | Compact machine-friendly entry point for coding agents |

## License

> [!NOTE]
> Licensed under **Apache License 2.0 (`Apache-2.0`)** — free, local, open source software running on your machine.

---

<p align="center">
  <img src="./assets/cmoniq-wordmark.svg" alt="Cmoniq" height="24" />
  <br />
  <sub>Part of the <strong>Cmoniq</strong> modular AI-engineering toolset &middot; <code>@cmoniq/cmoniq-rizzstructions</code></sub>
</p>
<!-- /generated -->
