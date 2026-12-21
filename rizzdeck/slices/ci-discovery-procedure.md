Walk through the project's real workflows in four steps:

1. **Map deterministic state transitions:** list every state-changing command, hook, file-edit boundary, or contract phase the agent passes through (`on: ["tool.after"]`, `"tool.before"`, `"prompt"` — matched with `commandMatches`, `contractPhases`, `pathContains`, or `tools`).
2. **Split observable outcomes:** for each `tool.after` command, separate the distinct outputs (`outputMatches`) that leave the system in different states — for example `planned` vs `drifted` vs `refused`/`not audited`, `paused` vs `ready`, or `handoff`/`uncommitted` vs `landed`.
3. **Define one tight activation window per outcome:**
   - State the non-obvious **facts of this state** (what happened, what was or was not mutated, what is preserved).
   - State the exact **next step** in `followUpAction`.
   - Set an explicit **`until`** so the prompt withdraws as soon as the state ends: prefer a `PromptCondition` matching the next step (e.g. `{ "commandMatches": "reqoncile\\s+audit\\b" }`), or `"step-end"` / `"turn-end"` for single-step guards. Avoid `"scope-end"` for transient step guidance.
   - Remove the duplicated step prose from always-loaded skill sections once the conditional instruction owns it.
4. **Add pre-step guards only where a wrong reflex causes damage:** use `on: ["tool.before"]` (`until: "step-end"`) when agents routinely reach for a raw command instead of the project's command (such as `git merge` instead of `rattorney land`, or raw `opencode run` instead of queueing a batch task), or before a flag that mutates external state.
