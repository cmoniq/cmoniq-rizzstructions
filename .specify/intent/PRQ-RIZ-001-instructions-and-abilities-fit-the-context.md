---
title: "PRQ-RIZ-001 — Instructions and abilities fit the context"
draft_state: ai-generated
verified: 2026-11-29
ai_reason: "Written from the proposal and the wording that the developer approved on 2026-11-29. He has not reviewed this page itself."
---

# PRQ-RIZ-001 — Instructions and abilities fit the context

> **Pillar:** 2 — Context ↔ Abilities
>
> **Vision:** [VIS-RIZ-001](../vision/VIS-RIZ-001-right-agent-guidance-at-the-right-moment.md)

## Statement

rizzstructions shall automatically keep an agent's instructions and abilities aligned
with the context of its work.

## Rationale

the developer works on several projects with different rules, skills and servers. If an agent
gets all of them, the important ones get lost. If it gets the wrong ones, it works by the rules of
another project. The context is what instructions and abilities are aligned **with**; it is not
something that rizzstructions delivers.

## Scope

**In scope:** rules, skills, conditional instructions and MCP servers for the project, for usage manuals and for domains;
instructions for the current situation, such as the reply to the developer; delivering instructions
for the goals of `rattorney` and reqcoon.

**Not in scope:** those goals themselves; the facts about a project; the content of the rules, which
the developer decides; enforcing them (gates and guards do that).

**Deferred:** proving project-handbook test commands via isolated syntax-fault injection (draft `06_agents_working_directory/process-review/drafts/handbook-test-proof-requirements-v1.md`; tracked in deferred task `t-5e5a75`, re-evaluate after follow-up benchmark study runs).

## Success evidence

Agents work by the right rules without the developer naming anything.
Each time the developer has to name or correct something, the automatic choice did not work.
