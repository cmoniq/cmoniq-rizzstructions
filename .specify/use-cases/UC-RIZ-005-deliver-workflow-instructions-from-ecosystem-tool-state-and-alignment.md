---
title: "UC-RIZ-005 — Deliver workflow instructions from ecosystem tool state and alignment"
draft_state: ai-generated
verified: 2026-12-10
ai_reason: "Created during Wave B3 requirements review (2026-12-10) by splitting live ecosystem-tool state and alignment cues out of UC-RIZ-001."
---

# UC-RIZ-005 — Deliver workflow instructions from ecosystem tool state and alignment

> **Status:** Built.
>
> **Required by:** [PRQ-RIZ-001](../intent/PRQ-RIZ-001-instructions-and-abilities-fit-the-context.md)
>
> **Realised by:** `src/service/sessions.ts`, `src/conditional-instructions/accountability.ts`, `src/conditional-instructions/response-opening.ts`, `src/conditional-instructions/offline-mode.ts`, `src/conditional-instructions/chain-propagation.ts`, `src/service/chain-report.ts`
>
> **Needs before it can be realised:** nothing

## The story

While an agent works under an active request contract in `rattorney` or edits files tracked by
`reqcoon`, Simon wants the agent reminded of its open requests, newly changed files, required reply
structure, and affected requirements at the exact moment they matter. *Ecosystem tools send their
live session state to rizzstructions, and rizzstructions delivers the fitting workflow instructions
into the session automatically.*

## Actors

developer (primary) · agent · ecosystem tools (`rattorney`, `reqcoon`)

## Trigger

An ecosystem tool sends updated session state (tagged with program, session ID, and namespace) to rizzstructions, or the agent changes a file of an internal project.

## Precondition

rizzstructions is running and connected to the session through `ide-adapter`.

## Basic flow

1. An ecosystem tool (such as `rattorney`) sends session state tagged with a program, session ID, and namespace to rizzstructions.
2. rizzstructions stores that state for that program and session ID and evaluates conditional instructions using that state.
3. While the session has an active request, rizzstructions shows the active requests to the agent, shows each newly changed file alongside the active requests, and after every configured number of tool calls asks the agent to compare its recent actions against the active requests.
4. When the agent changes a file of an internal project, rizzstructions shows the file's requirement chain from `reqcoon`'s report, or warns the agent if no requirement in `reqcoon`'s report includes that file.
5. When the agent is ready to reply about a validated request or a blocking question, rizzstructions tells the agent what the reply has to contain.

## Alternative flows

- **4a. The changed file is outside internal tracked projects or linked only as evidence:** rizzstructions injects no requirement-chain cue. Continues at step 5.

## Postcondition

**After success:** The agent stays aligned with active requests, changed-file requirement chains, and expected reply structure throughout the session.

**If it fails:** Delivery failures are reported without blocking the session.

## Acceptance criteria

| # | Criterion | How it is checked |
|---|---|---|
| 1 | Session state sent with `(program, session ID, namespace)` drives conditional instructions for that session without leaking across sessions | test |
| 2 | Active requests, newly changed files, periodic comparisons, and validated/blocking reply structures are delivered when their conditions hold | test |
| 3 | Editing a tracked internal file delivers its reqcoon requirement chain, and editing an unlinked internal file delivers a warning | test |
