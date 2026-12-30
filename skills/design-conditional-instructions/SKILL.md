---
name: "design-conditional-instructions"
description: "Discovers and authors just-in-time conditional instructions for project rizzdecks by mapping deterministic process steps, observable command outcomes, next-step follow-up actions, withdrawal conditions, and cmoniq-config gating. Use when designing or auditing a project's rizzdeck, workflow transitions, or conditional instructions in rizzstructions; not for managing general reminders or target routing."
license: "Apache-2.0"
---

# Design conditional instructions

## 1. Purpose and Project Fit

A conditional instruction delivers **just-in-time guidance at a deterministic process step**: when an event or state transition occurs, `rizzstructions` injects only the facts that matter in that state and what the agent must do next (`followUpAction`), then withdraws the instruction automatically once the next step fires (`until`).

Keep always-loaded skills lean by moving step-specific rules, outcome handling, and next-step transitions out of static skill bodies and into conditional instructions.

### Which projects benefit

| Project shape | Use conditional instructions? | Why |
|---|---|---|
| Stateful or multi-step CLI tools (e.g. `rattorney`, `reqoncile`, `taskybara`, `reqcoon`, `rizzler`) | **Yes** | Commands produce distinct outcomes (`planned`, `drifted`, `refused`, `handoff`, `dirty`) that demand specific follow-up actions. |
| Operational, deploy, or verification workflows (e.g. server stacks, smoke-test pipelines, QMS/review flows) | **Yes** | Pre-flight and post-step states carry fragile invariants and explicit recovery steps. |
| Pure stateless single-call libraries (e.g. a config reader or redactor helper) | **No** | No multi-step workflow or outcome branching exists — adding conditional instructions creates noise without value. |

## 2. Discover Conditional Instructions from State Transitions

Walk through the project's real workflows in four steps:

1. **Map deterministic state transitions:** list every state-changing command, hook, file-edit boundary, or contract phase the agent passes through (`on: ["tool.after"]`, `"tool.before"`, `"prompt"` — matched with `commandMatches`, `contractPhases`, `pathContains`, or `tools`).
2. **Split observable outcomes:** for each `tool.after` command, separate the distinct outputs (`outputMatches`) that leave the system in different states — for example `planned` vs `drifted` vs `refused`/`not audited`, `paused` vs `ready`, or `handoff`/`uncommitted` vs `landed`.
3. **Define one tight activation window per outcome:**
   - State the non-obvious **facts of this state** (what happened, what was or was not mutated, what is preserved).
   - State the exact **next step** in `followUpAction`.
   - Set an explicit **`until`** so the prompt withdraws as soon as the state ends: prefer a `PromptCondition` matching the next step (e.g. `{ "commandMatches": "reqoncile\\s+audit\\b" }`), or `"step-end"` / `"turn-end"` for single-step guards. Avoid `"scope-end"` for transient step guidance.
   - Remove the duplicated step prose from always-loaded skill sections once the conditional instruction owns it.
4. **Add pre-step guards only where a wrong reflex causes damage:** use `on: ["tool.before"]` (`until: "step-end"`) when agents routinely reach for a raw command instead of the project's command (such as `git merge` instead of `rattorney land`, or raw `opencode run` instead of queueing a batch task), or before a flag that mutates external state.

## 3. Author in the Project Rizzdeck and Gate on `cmoniq-config`

Author each discovered conditional instruction inside **that project's own `rizzdeck/`** (`<project>/rizzdeck/rizzdeck.json`, with its full text in `<project>/rizzdeck/files/<id>.md`), never hand-edited in a compiled rizzplay.

### Gate on `cmoniq-config` and installed tools

Conditional instructions must reflect how the tool is actually configured on the machine. Define named predicates in `conditions` and attach `when` (and optionally `priorityWhen`) to each conditional instruction:

| Path prefix | Source at compile time | Example |
|---|---|---|
| `config.*` | Tool config merged over `configDefaults` via `cmoniq-config` | `{ "eq": { "path": "config.requireReadyNow", "value": true } }` |
| `tools.*` | Enabled tools in `cmoniq-tools.json` | `{ "eq": { "path": "tools.quotapus.enabled", "value": true } }` |
| `target.*` | Target delivery surface | `{ "eq": { "path": "target.surface", "value": "cli" } }` |

When a `when` condition is false for a machine's `cmoniq-config`, `rizzler` omits the conditional instruction completely — disabled features never inject stale steps.

### Preserve standalone fallback

Attach `standaloneFallback` (`skill`, `section`, `callout`) whenever the guidance still matters on machines running standalone `SKILL.md` files without `rizzstructions`. `rizzler` folds the text into that section only when the instruction's `when` condition holds.

### Minimal entry shape

- **`on` events must be canonical engine events:** `session.created`, `prompt`, `context`, `compaction`, `compaction.before`, `tool.before`, `tool.after`, or `session.deleted` (CLI-moment aliases like `pre-tool` / `post-tool` are refused by `rizzstructions validate`).
- **Match predicates live inside `trigger.when`:** place `tools`, `pathContains`, `namesPath` (also a path in a shell command), `addsText` (a text in a line that the call has written, known only at `tool.after`), `commandMatches`, `outputMatches`, `promptMatches`, `requestMatches`, and `contractPhases` inside `trigger.when`, never directly on `trigger`.
- **One work, two ways:** the conditions of a trigger are alternatives. `trigger.when` holds the first one and `trigger.any` the others; the window opens when one of them answers to the work. Use it when the same work reaches the machine in two shapes - a close of a tool through its tool and the same close through its command line.
- **Optional `followUpCheck` and `situationCheck` for adherence measurement:** when an instruction asks for an observable command, tool, or edited path and its `until` is not already a work condition, add `"followUpCheck": { "tools"?, "pathContains"?, "commandMatches"? }` so `rizzstructions adherence --json` measures whether deliveries are followed. When a rizz with a `followUpCheck` can be delivered outside the situation it guards, add `"situationCheck": { "tools"?, "pathContains"?, "commandMatches"? }` (requires `followUpCheck`) so unmatched deliveries where the situation never occurred count as `not-needed` instead of `not-followed`.
- **No playbook-internal paths in `forms`:** write self-contained imperatives instead of citing `targets/<id>/AGENTS.md`, `domains/<id>/AGENTS.md`, or `~/.config/rizzstructions/...`, following the canonical `full`/`brief`/`nudge` rules in `rizzstructions/docs/reference.md` ("Canonical prompt forms" — include the exact command from `full` in `brief`, verified with `rizzstructions validate --check-briefs`).

```json
{
  "id": "tool-after-plan-next-step",
  "label": "Execute or hand off planned work",
  "purpose": "Guides the agent to the next step after planning completes.",
  "when": { "condition": { "name": "quotapus-enabled" } },
  "on": ["tool.after"],
  "priority": "high",
  "trigger": {
    "when": {
      "commandMatches": "reqoncile\\s+plan-audits\\b",
      "outputMatches": "audit-plans"
    },
    "followUpAction": "Review the token estimate and run reqoncile audit --node <id> --project <id> --plan <plan-id>, or leave the plan for taskybara."
  },
  "until": { "commandMatches": "reqoncile\\s+audit\\b" },
  "forms": {
    "fullFile": "files/after-plan-next-step.md",
    "brief": "Audit plans are open tasks in rattorney and no model ran yet; review the token estimate and run reqoncile audit --plan <plan-id> or let taskybara pick it up.",
    "nudge": "Plans are queued; run reqoncile audit --plan <id> or hand off to taskybara."
  },
  "standaloneFallback": {
    "skill": "use-reqoncile",
    "section": "the-workflow",
    "callout": "note"
  }
}
```

## 4. Pitfalls and Verification Loop

- **Do not treat conditional instructions only as negative warnings.** Pre-command *"don't do X"* guards help for destructive or wrong-tool reflexes, but the highest leverage comes from `tool.after` + `outputMatches` transitions that explain the current state and next step.
- **Do not leave windows open past their step.** Match `until` to the completing command/phase or `"step-end"`/`"turn-end"`; an instruction left open for `"scope-end"` behaves like always-on ballast.
- **Do not use CLI-moment aliases in `on` or unnested predicates on `trigger`.** Always use canonical engine events (`tool.before`, `tool.after`, `session.created`, etc. — never `pre-tool`/`post-tool`) and nest `tools`, `pathContains`, `namesPath`, `addsText`, `commandMatches`, `outputMatches`, `promptMatches`, and `contractPhases` inside `trigger.when`.
- **Do not cite playbook-internal paths inside `forms`.** Referencing `targets/<id>/AGENTS.md`, `domains/<id>/AGENTS.md`, or `~/.config/rizzstructions/...` is refused by `rizzstructions validate` so agents never search user repos for playbook config files.
- **Do not omit `fullFile`, `brief`, or `nudge`.** All three forms are required and must state the same facts at different lengths — `brief` names the state and next action in one sentence; `nudge` stays around ten words.
- **Validate and compile after every edit:**
  ```bash
  rizzler validate
  rizzler compile
  rizzler compile --check
  rizzstructions validate --json
  ```
  Fix any missing `files/<id>.md`, unknown condition name, or drift until every check exits `0`.
