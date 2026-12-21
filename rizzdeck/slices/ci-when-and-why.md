A conditional instruction delivers **just-in-time guidance at a deterministic process step**: when an event or state transition occurs, `rizzstructions` injects only the facts that matter in that state and what the agent must do next (`followUpAction`), then withdraws the instruction automatically once the next step fires (`until`).

Keep always-loaded skills lean by moving step-specific rules, outcome handling, and next-step transitions out of static skill bodies and into conditional instructions.

### Which projects benefit

| Project shape | Use conditional instructions? | Why |
|---|---|---|
| Stateful or multi-step CLI tools (e.g. `rattorney`, `reqoncile`, `taskybara`, `reqcoon`, `rizzler`) | **Yes** | Commands produce distinct outcomes (`planned`, `drifted`, `refused`, `handoff`, `dirty`) that demand specific follow-up actions. |
| Operational, deploy, or verification workflows (e.g. server stacks, smoke-test pipelines, QMS/review flows) | **Yes** | Pre-flight and post-step states carry fragile invariants and explicit recovery steps. |
| Pure stateless single-call libraries (e.g. a config reader or redactor helper) | **No** | No multi-step workflow or outcome branching exists — adding conditional instructions creates noise without value. |
