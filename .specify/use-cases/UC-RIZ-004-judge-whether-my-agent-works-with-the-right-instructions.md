---
title: "UC-RIZ-004 — Judge whether my agent works with the right instructions"
draft_state: ai-generated
verified: 2026-12-10
ai_reason: "Updated during Wave B3 requirements review (2026-12-10): focused on rizzstructions studio Live Context Mix UI after moving history recording/API/logging to UC-RIZ-006."
---

# UC-RIZ-004 — Judge whether my agent works with the right instructions

> **Status:** Built. Live Context Mix (including project-handbook timeline lanes grouped by handbook, `SRQ-RIZ-058`), playhead replay, offline history reads, and deterministic `rizzstructions adherence` evaluation (`SRQ-RIZ-086`) are implemented and verified.
>
> **Required by:** [PRQ-RIZ-001](../intent/PRQ-RIZ-001-instructions-and-abilities-fit-the-context.md), [PRQ-RIZ-002](../intent/PRQ-RIZ-002-important-instructions-stay-present.md)
>
> **Realised by:** `src/ui/sessions-panel.ts`, `src/ui/session-proxy.ts`, `src/ui/mix-model.ts`, `src/ui/mix-live-view.ts`, `src/ui/mix-panel.ts`, `src/ui/swimlane-model.ts`, `src/ui/swimlane-view.ts`, `src/ui/swimlane-panel.ts`, `src/ui/telemetry-palette.ts`, `src/adherence/catalog.ts`, `src/adherence/evaluate.ts`, `src/adherence/cli.ts`
>
> **Needs before it can be realised:** nothing

## The story

the developer watches an agent work and wonders whether it carries the right instructions — too many, too
few, the wrong ones, or the important ones too weakly. *The developer looks at the session in rizzstructions
studio and sees at a glance what the agent carries now and how that changed. Either the developer is content,
or the developer sees which instruction to change — and changes it (UC-RIZ-002).*

## Actors

developer (primary) · agent (supporting)

## Trigger

The developer wants to judge whether the instructions of a running or a past session fit the work.

## Precondition

rizzstructions has recorded the session history (UC-RIZ-006).

## Basic flow

1. The developer opens a running or a past session in the tab "Live Context Mix" of rizzstructions studio.
2. The live view shows every delivered prompt as a circle sized by weight in its labelled scope column, lifted to the top on delivery and sinking by one thirtieth per step without delivery; beside it, rizzstructions studio lists every prompt ordered by weight.
3. The developer selects a prompt in the list, the live view, or the timeline to inspect every delivery of that prompt and fetch the full text, follow-up action, and work of a chosen delivery.
4. The developer follows on the timeline how prompts entered, fired, withdrew, and crossed compactions, and scrubs the playhead to replay the live view at any past step before releasing it to follow live again.
5. The developer decides: content, or a change of a named prompt, scope, or priority.

## Alternative flows

- **1a. rizzstructions does not answer:** rizzstructions studio reads the session histories from disk. Continues at step 2.
- **1b. The session has no record yet:** rizzstructions studio shows an empty session. Ends without a judgement.

## Postcondition

**After success:** The developer has judged the session; any adjustment is made through UC-RIZ-002.

**If it fails:** Nothing changes; the view only reads.

## Acceptance criteria

| # | Criterion | How it is checked |
|---|---|---|
| 1 | For the session watched, the developer can say either "it fits" or which prompt, scope, or priority will be changed | use by the developer |
| 2 | Every prompt of the session, its share of the mix, and steps since last delivery can be read without colour and without hover | test |
| 3 | Every delivery of a prompt can be inspected with its form, reason, tokens, and on-demand text, both live and via timeline replay or offline disk fallback | test |
