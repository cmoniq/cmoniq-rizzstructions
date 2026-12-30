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
