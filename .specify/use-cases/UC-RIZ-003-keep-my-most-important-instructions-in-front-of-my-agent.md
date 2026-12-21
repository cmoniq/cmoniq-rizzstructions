---
title: "UC-RIZ-003 — Keep my most important instructions in front of my agent"
draft_state: ai-generated
verified: 2026-12-10
ai_reason: "Updated during Wave B3 requirements review (2026-12-10) from the retired 0.3 schedule to the 0.4 attention-budget, cadence, trigger, withdrawal, and adapter-delivery model."
---

# UC-RIZ-003 — Keep my most important instructions in front of my agent

> **Status:** Built.
>
> **Required by:** [PRQ-RIZ-002](../intent/PRQ-RIZ-002-important-instructions-stay-present.md)
>
> **Realised by:** `src/core/engine.ts`, `src/core/budget.ts`, `src/core/cadence.ts`, `src/core/withdrawal.ts`, `src/targets/reminders.ts`, `src/skills/scheduler.ts`, `src/tools/rizzstructions-tool.ts`
>
> **Needs before it can be realised:** nothing

## The story

Simon has written down his most important rules and skills once. After two hours and a compaction,
the agent should still follow them without drowning the context. *rizzstructions gives the agent
full reminders at session start, full skills on entry, both in full after compaction, and paces
every active prompt through its `full`, `brief`, and `nudge` forms by priority and cadence.*

## Actors

developer (primary) · agent

## Trigger

An agent works through events of a session connected to `ide-adapter`.

## Precondition

The registry contains prompts and rizzstructions is wired as a tool of `ide-adapter`.

## Basic flow

1. On the first prompt of a session, rizzstructions injects the full form of every enabled general reminder; whenever a skill starts to belong to the session, rizzstructions injects the full form of that skill.
2. On every event, rizzstructions evaluates prompt triggers and `until` conditions (activating matched prompts with their follow-up actions and handling same-step handoffs).
3. While prompts remain active, rizzstructions paces their `full`, `brief`, and `nudge` forms according to each prompt's cadence (`budgeted` sharing the session attention budget by priority weight, or `every-n` with priority-scaled upgrades).
4. rizzstructions delivers every due prompt to the agent through `ide-adapter`.

## Alternative flows

- **2a. A skill trigger matches the work:** If the skill's share of the attention budget has paid back the last full skill injected by rizzstructions, rizzstructions injects the full skill immediately and counts that injection against that share.
- **2b. An injected prompt leaves the session (its scope leaves or its `until` holds):** rizzstructions stops injecting that prompt and withdraws it, or writes a withdrawal notice into the session if the agentic IDE cannot withdraw it.
- **3a. The session is compacted:** rizzstructions injects the full form of every enabled general reminder and active skill.
- **4a. Any instruction cannot be delivered:** rizzstructions reports each missing instruction and the failure reason to the agent without blocking the session.

## Postcondition

**After success:** The agent receives due prompts on schedule across every connected agentic IDE, without drowning the context or blocking the session.

**If it fails:** Delivery failures are reported without blocking the session, and the registry stays unchanged.

## Acceptance criteria

| # | Criterion | How it is checked |
|---|---|---|
| 1 | Enabled general reminders speak in full on the first prompt, skills speak in full on entry, and both speak in full on compaction | test |
| 2 | Active prompts are paced by `budgeted` or `every-n` cadence and priority, with trigger activation, same-step handoff, skill-trigger payback, and withdrawal notices | test |
| 3 | Due prompts deliver through `ide-adapter` on every event, and undeliverable instructions are reported without blocking | test |
