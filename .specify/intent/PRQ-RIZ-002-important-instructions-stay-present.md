---
title: "PRQ-RIZ-002 — Important instructions stay present"
draft_state: ai-generated
verified: 2026-12-26
ai_reason: "Wording approved by the developer on 2026-12-26."
---

# PRQ-RIZ-002 — Important instructions stay present

> **Pillar:** 2 — Context ↔ Abilities
>
> **Vision:** [VIS-RIZ-001](../vision/VIS-RIZ-001-right-agent-guidance-at-the-right-moment.md)

## Statement

rizzstructions shall automatically give an agent its most important instructions when the work
needs them, and again after a compaction.

## Rationale

An instruction helps most when it arrives at the moment it applies, and a compaction can remove
it. Without reminders, the developer has to repeat his most important rules.

## Scope

**In scope:** the general reminders and their situations.

**Not in scope:** making sure that the agent follows an instruction; the rules of `rattorney`
themselves, which come from its charter.

## Success evidence

In a long session, every reminder arrives when its situation begins, without any action by the
developer.
