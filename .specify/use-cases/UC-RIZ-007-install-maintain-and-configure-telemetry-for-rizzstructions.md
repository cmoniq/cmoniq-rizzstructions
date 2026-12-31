---
title: "UC-RIZ-007 — Install, check, update, uninstall, and manage optional telemetry for rizzstructions"
draft_state: ai-generated
verified: 2026-12-27
ai_reason: "Approved by the developer (1A, 2026-12-27) from 06_agents_working_directory/process-review/drafts/2026-12-27-spec-reconciliation-cluster-requirements-v2.md."
---

# UC-RIZ-007 — Install, check, update, uninstall, and manage optional telemetry for rizzstructions

> **Status:** Built.
>
> **Required by:** [PRQ-RIZ-001](../intent/PRQ-RIZ-001-instructions-and-abilities-fit-the-context.md)
>
> **Realised by:** `src/cli.ts`, `src/lifecycle/`, `src/telemetry/`

## The story

A developer installs `rizzstructions` into one or more agentic IDEs without touching existing IDE settings or other Cmoniq tools, runs `doctor --json` or `update` to inspect and repair the setup, optionally manages default-off telemetry or voluntary feedback, and can cleanly remove `rizzstructions` with `uninstall [--purge]`.

## Actors

developer (primary) · coding agent · agentic IDEs · Cmoniq tools registry

## Trigger

The developer or an agent runs `rizzstructions init`, `update`, `doctor`, `uninstall`, `telemetry`, or `feedback`.

## Basic flow

1. On `init --yes`, `rizzstructions` writes missing starter playbook files (or overwrites with `--force`), registers `rizzstructions` in `cmoniq-tools.json` without changing other tools, and installs only the requested IDE plugin slots (`SRQ-RIZ-068`).
2. On `init`, `update`, `doctor`, and `uninstall` with `--json`, `rizzstructions` prints structured JSON on `stdout`, keeps run notes on `stderr`, and names the way out of every failing check (`SRQ-RIZ-069`).
3. On `telemetry` and `feedback`, `rizzstructions` keeps network telemetry off by default, reports status in `doctor --json`, dispatches opt-in daily/uninstall pulses only when enabled, records local usage counters, and cleans up `installId` on last-tool `--purge` (`SRQ-RIZ-078`).

## Alternative flows

- **1a. `rizzstructions init` runs without `--yes`:** `rizzstructions` writes no file, refuses the command, and names `rizzstructions init --yes` (`SRQ-RIZ-068`).
- **2a. A check fails or the playbook is damaged:** `rizzstructions` exits non-zero and names the failing place and repair command (`SRQ-RIZ-069`).

## Postcondition

**After success:** `rizzstructions` is installed, verified, updated, or removed cleanly without altering unrelated IDE files or sibling tool entries, and optional telemetry remains off unless explicitly enabled.

## Acceptance criteria

| # | Criterion | How it is checked |
|---|---|---|
| 1 | `init` refuses without `--yes`, installs with `--yes` without changing sibling registry entries or non-slot IDE files | `test/lifecycle-cli.test.ts`, `test/init-existing-playbook.test.ts` |
| 2 | Installation commands (`init`, `update`, `doctor`, `uninstall`) emit JSON on `stdout`, notes on `stderr`, and repair commands on failure | `test/lifecycle-cli.test.ts`, `test/lifecycle-update.test.ts`, `test/lifecycle-uninstall.test.ts` |
| 3 | Telemetry stays off by default, supports opt-in daily/uninstall pulses, redacted feedback, `--purge` cleanup, and local usage recording | `test/telemetry-cli.test.ts` |

Covered by `SRQ-RIZ-068`, `SRQ-RIZ-069` and `SRQ-RIZ-078` in [the system requirements](../system-requirements/rizzstructions.md).
