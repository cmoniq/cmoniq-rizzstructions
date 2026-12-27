---
title: "UC-RIZ-006 — Record, archive, and serve session history for inspection"
draft_state: ai-generated
verified: 2026-12-10
ai_reason: "Created during Wave B3 requirements review (2026-12-10) to hold session history persistence, archival, query/streaming, and structured step outcome logging separately from Studio UI (UC-RIZ-004)."
---

# UC-RIZ-006 — Record, archive, and serve session history for inspection

> **Status:** Built. History persistence, 2-day archival, session/record routes, used-text collection, and structured outcome logging with `identified_by` (`paths` or `focus`, `SRQ-RIZ-064`) are implemented and verified.
>
> **Required by:** [PRQ-RIZ-001](../intent/PRQ-RIZ-001-instructions-and-abilities-fit-the-context.md), [PRQ-RIZ-002](../intent/PRQ-RIZ-002-important-instructions-stay-present.md)
>
> **Realised by:** `src/service/history-store.ts`, `src/service/history-writer.ts`, `src/service/history-record.ts`, `src/service/history-routes.ts`, `src/service/history-protocol.ts`, `src/service/history-lines.ts`, `src/service/event-outcome.ts`, `src/service/handbook-resolution.ts`, `src/service/sessions.ts`
>
> **Needs before it can be realised:** nothing

## The story

To inspect an ongoing session mid-flight, reconnect after a refresh, replay a session from yesterday,
or trace what happened through `cmon-logging`, inspection tools need a durable, neutral record of
every event rizzstructions handled. *rizzstructions appends one record per handled event to a
per-session history, archives idle histories after 2 days, serves summaries and live/past records
with on-demand delivery text, and writes one structured outcome log line per handled event.*

## Actors

developer (primary) · inspection tools (`rizzstructions studio`, `cmon-logging`)

## Trigger

rizzstructions handles an event of a session, or a caller requests session summaries or past/live records.

## Precondition

rizzstructions is running with its state directory available.

## Basic flow

1. When rizzstructions handles an event of a session, rizzstructions appends one record (including active scopes, prompts, transitions, and deliveries) to the per-session history for that program and session.
2. When rizzstructions handles an event of a session, rizzstructions writes one structured outcome log line carrying `program`, `session`, `step`, `moment`, `seq`, `identified_by`, `deliveries`, `tokens`, and `duration_ms`.
3. When a caller asks for sessions, rizzstructions returns summaries of all unarchived session histories.
4. When a caller reads or follows a session from any sequence number, rizzstructions returns past records and streams live records, returning delivery texts only when requested.

## Alternative flows

- **1a. A session history receives no new record for 2 days:** rizzstructions moves that session history into an archive so the active session list stays fast and concise without deleting older traces.
- **1b. A session receives a used text for the first time:** rizzstructions adds the use, and a used text that is new, to the collection of used texts.

## Postcondition

**After success:** Inspection tools can join mid-session, resume after reconnect, and replay recent sessions with lightweight payloads, while `cmon-logging` carries one structured outcome line per handled event.

**If it fails:** Recording or archival failures never block prompt delivery to the coding session.

## Acceptance criteria

| # | Criterion | How it is checked |
|---|---|---|
| 1 | Each handled event appends one sequenced record per `(program, session)`, and histories idle for 2 days move to the archive | test |
| 2 | Callers can list unarchived session summaries and read/stream records from any sequence number, with delivery texts included only when requested | test |
| 3 | Each handled event writes one structured outcome log line with all named fields (`SRQ-RIZ-064`) | test |
