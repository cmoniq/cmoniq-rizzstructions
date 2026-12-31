---
title: "UC-RIZ-003 — Keep my most important instructions in front of my agent"
draft_state: ai-generated
verified: 2026-12-26
ai_reason: "Wording approved by the developer on 2026-12-26."
---

# UC-RIZ-003 — Keep my most important instructions in front of my agent

> **Status:** Built.
>
> **Required by:** [PRQ-RIZ-002](../intent/PRQ-RIZ-002-important-instructions-stay-present.md)
>
> **Realised by:** `src/core/engine.ts`, `src/core/lifecycle-policy.ts`, `src/core/session-ledger.ts`, `src/core/session-ledger-commit.ts`, `src/core/known-text.ts`, `src/core/compose-message.ts`, `src/targets/reminders.ts`, `src/skills/held-skills.ts`, `src/tools/rizzstructions-tool.ts`
>
> **Needs before it can be realised:** nothing

## The story

the developer has written down his most important rules and skills once. After two hours and a compaction,
the agent should still follow them without drowning the context. *rizzstructions gives the agent every reminder, rule and skill in full when its situation begins, again in full after a compaction while the work still needs it, and stays silent in between.*

## Actors

developer (primary) · agent

## Trigger

An agent works through events of a session connected to `ide-adapter`.

## Precondition

The registry contains prompts and rizzstructions is wired as a tool of `ide-adapter`.

## Basic flow

1. When a reminder, a rule or a skill starts to belong to the session, rizzstructions injects its full form.
2. On every event, rizzstructions evaluates prompt triggers and `until` conditions (activating matched prompts with their follow-up actions and handling same-step handoffs).
3. While the context holds a prompt, rizzstructions stays silent about it. Only a conditional instruction whose trigger matches the moment again (not merely an already-open request via `requestMatches`) speaks, in its nudge form and at most once per message of the developer.
4. rizzstructions delivers every due prompt to the agent through `ide-adapter`.

## Alternative flows

- **2a. A skill trigger matches the work:** rizzstructions injects the full skill if the context does not hold it.
- **2b. An active prompt leaves the session (its scope leaves, focus drops it, or its `until` holds):** one-off conditional instructions end their activation window silently without writing a withdrawal notice while preserving once-per-turn nudge memory and recording the deactivation transition in session history; ongoing prompts (scope rules, reminders, skills, and standing obligations) stop being injected, record the deactivation transition in session history, and emit one origin-specific withdrawal notice (or terraform fallback when the agentic IDE cannot remove prior context) only while their text still stands in context — never for unsent items or texts already dropped by compaction.
- **3a. The session is compacted:** rizzstructions removes every skill that the work has not needed since the previous compaction, and injects the full form of every reminder, rule and skill that is still active.
- **4a. Any instruction cannot be delivered:** rizzstructions reports each missing instruction and the failure reason to the agent without blocking the session.

## Postcondition

**After success:** The agent receives every prompt when its situation begins across every connected agentic IDE, without drowning the context or blocking the session.

**If it fails:** Delivery failures are reported without blocking the session, and the registry stays unchanged.

## Acceptance criteria

| # | Criterion | How it is checked |
|---|---|---|
| 1 | Reminders, rules and skills speak in full when they start to belong to the session, and after a compaction while they still belong to the session | test |
| 2 | While the context holds a prompt, only a new match of a conditional instruction on the moment itself (excluding a standing `requestMatches` match on an already-open request) brings its nudge form, at most once per message; trigger activation, same-step handoff, silent one-off expiry, and explicit ongoing withdrawal notices (only while held in context) work | test |
| 3 | Due prompts deliver through `ide-adapter` on every event, and undeliverable instructions are reported without blocking | test |
