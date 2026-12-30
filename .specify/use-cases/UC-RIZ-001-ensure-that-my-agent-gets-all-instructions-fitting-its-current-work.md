---
title: "UC-RIZ-001 — Ensure that my agent gets all instructions fitting its current work"
draft_state: ai-generated
verified: 2026-12-10
ai_reason: "Updated during Wave B3 requirements review (2026-12-10) after moving workflow-state and alignment delivery to UC-RIZ-005 and migrating delivery onto ide-adapter."
---

# UC-RIZ-001 — Ensure that my agent gets all instructions fitting its current work

> **Status:** Built. The project handbooks that fit the work take over the session — the handbook of the repository that is worked on, and the handbook of one project nested in it — and scopes that no longer fit leave the session.
>
> **Required by:** [PRQ-RIZ-001](../intent/PRQ-RIZ-001-instructions-and-abilities-fit-the-context.md)
>
> **Realised by:** `src/tools/project-handbooks-tool.ts`, `src/targets/handbooks.ts`, `src/classifier/identify.ts`, `src/service/identification.ts`, `src/adapters/quotapus.ts`, `src/adapters/mcp-servers.ts`
>
> **Needs before it can be realised:** nothing

## The story

The developer works on a server repository and needs help from a companion assistant service. The developer does not want to list any rules or
skills. *The agent automatically gets the repository's instructions and abilities, and those for talking
to the companion service, without the developer choosing or naming anything.*

## Actors

developer (primary) · agent

## Trigger

The developer gives an agent work, or the work in a session moves to another project.

## Precondition

The registry describes the scopes, and rizzstructions is connected through `ide-adapter`.

## Basic flow

1. The developer describes the work.
2. rizzstructions identifies the scopes that fit the work: the project handbook of the repository that is worked on, the project handbook of at most one project nested in that repository, and any matching usage manuals and craft domains (filtered to the machine environment).
3. rizzstructions activates every fitting scope and makes the instructions and abilities of each active scope available to the agent.
4. rizzstructions publishes the active scopes of the session for the host interface.
5. The agent works.

## Alternative flows

- **2a. Deterministic signals are not clear:** rizzstructions requests model identification only through `quotapus`. If `quotapus` gives no answer, rizzstructions identifies the work with the deterministic signals alone. Continues at step 3.
- **2b. A prompt or scope declares a different machine environment:** rizzstructions omits that prompt or scope on this machine. Continues at step 3.
- **5a. The work moves on to another project:** rizzstructions activates the scopes that fit now and withdraws any scope that no longer fits (keeping the repository handbook when work shifts to another nested project inside the same repository). Continues at step 4.
- **any. The host reloads or rizzstructions restarts:** rizzstructions restores the recorded active scopes and prompt state of the session.

## Postcondition

**After success:** The agent holds the instructions and abilities of every scope that fits its work, without the developer naming anything.

**If it fails:** A project handbook without a `use` scope is never added as a usage manual, and read-only file paths never switch the active project handbook.

## Acceptance criteria

| # | Criterion | How it is checked |
|---|---|---|
| 1 | Fitting project handbooks (repository + at most one nested project), usage manuals, and craft domains activate automatically without the developer naming them | test |
| 2 | When the work moves on, scopes update automatically and departed scopes leave | test |
| 3 | Model identification routes only through quotapus and falls back to deterministic signals when quotapus gives no answer | test |
| 4 | Active scopes and prompt state survive host reloads and rizzstructions restarts | test |
