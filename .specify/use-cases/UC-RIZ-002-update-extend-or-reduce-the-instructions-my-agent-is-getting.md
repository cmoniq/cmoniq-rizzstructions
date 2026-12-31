---
title: "UC-RIZ-002 — Update, extend, or reduce the instructions my agent is getting"
draft_state: ai-generated
verified: 2026-12-10
ai_reason: "Updated during Wave B3 requirements review (2026-12-10) to include the prompt matrix and strict three-form validation."
---

# UC-RIZ-002 — Update, extend, or reduce the instructions my agent is getting

> **Status:** Built.
>
> **Required by:** [PRQ-RIZ-001](../intent/PRQ-RIZ-001-instructions-and-abilities-fit-the-context.md), [PRQ-RIZ-002](../intent/PRQ-RIZ-002-important-instructions-stay-present.md)
>
> **Realised by:** `src/ui/server.ts`, `src/ui/page.ts`, `src/ui/prompt-matrix.ts`, `src/ui/rizzdecks-view.ts`, `src/ui/registry-validation.ts`, `src/core/prompt.ts`, `src/targets/registry.ts`
>
> **Needs before it can be realised:** nothing

## The story

the developer wants to add a rule for his board, shorten a reminder, and remove a skill that he no
longer needs. He does not want to pass any of this on to an agent. *He changes it once in
rizzstructions studio. From then on, agents automatically get the new version when it fits their work.*

## Actors

developer (primary) · agent

## Trigger

The developer wants to inspect, add, change, or remove prompts or scopes in the registry.

## Precondition

The developer can edit the registry in rizzstructions studio.

## Basic flow

1. The developer opens rizzstructions studio and inspects the prompt matrix showing condition, follow-up action, until, and text for every entry.
2. The developer adds, changes, or removes a prompt or scope and its settings (forms, priority, trigger, follow-up action, until).
3. The developer tests an example in rizzstructions studio to see which scopes fit, why each project handbook joined, and which fitting project handbooks did not join.
4. The developer saves the change.
5. rizzstructions validates that every prompt defines all three forms (`full`, `brief`, and `nudge`) and replaces the registry as a whole.

## Alternative flows

- **1a. The message belongs to a rizzdeck:** The developer reads in the tab "Rizzdecks" when the message comes, how often the message came and which other Cmoniq tools the message concerns. The developer changes the message in the rizzdeck of the Cmoniq tool, not in rizzstructions studio. Ends without a change of the registry.
- **4a. The save request does not come from rizzstructions studio:** rizzstructions refuses the request (CSRF protection). Ends without a change.
- **4b. Any prompt is missing a form or a scope references an unknown domain:** rizzstructions reports a validation error instead of falling back silently. Continues at step 2.

## Postcondition

**After success:** The change is saved atomically, and agents receive the updated registry automatically.

**If it fails:** If rizzstructions refuses the change, the registry stays unchanged.

## Acceptance criteria

| # | Criterion | How it is checked |
|---|---|---|
| 1 | rizzstructions studio displays the prompt matrix and saves valid edits to the registry as a whole | test |
| 2 | rizzstructions studio shows every fitting scope and project-handbook join reasoning for an example | test |
| 3 | Missing prompt forms fail validation without silent fallback, and save requests outside rizzstructions studio are refused | test |
| 4 | For every message of a rizzdeck, the developer can read the trigger, the number of deliveries and the connected Cmoniq tools. | test |
