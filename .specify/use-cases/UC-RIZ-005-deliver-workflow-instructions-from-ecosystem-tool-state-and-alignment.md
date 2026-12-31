---
title: "UC-RIZ-005 — Deliver workflow instructions from ecosystem tool state and alignment"
draft_state: ai-generated
verified: 2026-12-26
ai_reason: "Wording approved by the developer on 2026-12-26."
---

# UC-RIZ-005 — Deliver workflow instructions from ecosystem tool state and alignment

> **Status:** Built.
>
> **Required by:** [PRQ-RIZ-001](../intent/PRQ-RIZ-001-instructions-and-abilities-fit-the-context.md)
>
> **Realised by:** `src/service/sessions.ts`, `src/contributions/contribution-catalogue.ts`, `src/contributions/contribution-store.ts`, `src/conditional-instructions/chain-propagation.ts`, `src/service/chain-report.ts`
>
> **Needs before it can be realised:** nothing

## The story

While an agent works under an active request contract in `rattorney` or edits files tracked by
`reqcoon`, the developer wants the agent reminded of its open requests, newly changed files, and affected requirements at the exact moment they matter. *Ecosystem tools send their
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
3. While the session has an active request, rizzstructions shows the active requests to the agent with every message of the developer, and asks once about each new file of a repository whether an active request needs the change.
4. When the agent changes a file of an internal project, rizzstructions shows the file's requirement chain from `reqcoon`'s report, or warns the agent if no requirement in `reqcoon`'s report includes that file.

## Alternative flows

- **4a. The changed file is outside internal tracked projects or linked only as evidence:** rizzstructions injects no requirement-chain cue. The use case ends.

## Postcondition

**After success:** The agent stays aligned with active requests and changed-file requirement chains throughout the session.

**If it fails:** Delivery failures are reported without blocking the session.

## Acceptance criteria

| # | Criterion | How it is checked |
|---|---|---|
| 1 | Session state sent with `(program, session ID, namespace)` drives conditional instructions for that session without leaking across sessions | test |
| 2 | Active requests and newly changed files are delivered when their conditions hold | test |
| 3 | Editing a tracked internal file delivers its reqcoon requirement chain, and editing an unlinked internal file delivers a warning | test |
