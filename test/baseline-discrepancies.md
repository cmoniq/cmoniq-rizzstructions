# Behavioural Baseline Discrepancies and Intentional Differences

Recorded during Phase 1 (`t-2574b9`: `t-2df09f`, `t-b10fb7`, `t-3c3699`, `t-b12f3d`, `t-9ebd19`)
before replacing the instruction runtime. No test encodes buggy behaviour as expected: every
unintended discrepancy is pinned as an SRQ-compliant `KNOWN DISCREPANCY` (`{ todo: ... }`) test
or evidence entry for successor tasks.

---

## 1. Engine-vs-service differences and lifecycle discrepancies (`t-b10fb7`)

### Engine-versus-service boundary differences

| Area | Public `RizzstructionsEngine` | `ServiceSessions` / HTTP service | Evidence / successor task |
|---|---|---|---|
| Registry skills (`targets.json` + `SKILL.md`) | Resolved in `t-6c37df`: unified under `owner: "skills"` inside `RizzstructionsEngine` via `compileUnifiedSkillInstructions`. | Resolved in `t-6c37df`: evaluated through the same `RizzstructionsEngine` unified ledger with single `SessionMemory` schema v3. | Resolved in `t-6c37df` |
| Delivery ordering at equal priority | `engine.listRules()` orders strictly by `priorityRank` and registration order. | `sortDeliveries()` orders by `priorityRank` -> group (`0` obligations/momentary, `1` `rule:*`, `2` `skill:*`/`:skill:`, `3` `reminder:*`) -> form. | `test/baseline-lifecycle-replay.test.ts` |
| `program` prompt suppression (`SRQ-RIZ-085`) | Not modeled in `RizzstructionsEngine.evaluate`. | Not modeled in `POST /event` (`ServiceEventRequest` carries no `origin`). Enforced only in `createRizzstructionsTool` (`src/tools/rizzstructions-tool.ts`). | `test/baseline-lifecycle-replay.test.ts` (Step 5) |
| Silent (`observeOnly`) compaction recovery (`SRQ-RIZ-067`, `SRQ-RIZ-103`) | Resolved in `t-6c37df`: `SessionRuntime.pendingCompaction` defers idle-skill pruning to the next speakable event uniformly. | Resolved in `t-6c37df`: `ServiceSessions` reads `engine.hasPendingCompaction(key)` from the single engine runtime. | Resolved in `t-6c37df` |
| Deletion (`session-deleted` vs `clearSession`) | `engine.clearSession(id)` drops session state silently with zero deliveries/withdrawals. | Resolved in `t-6c37df`: `ServiceSessions` drops deleted sessions silently with zero partial skill-only withdrawals. | Resolved in `t-6c37df` |
| Context section wrapping | Engine returns raw rule bodies; no SRQ-HRN-101 anchors. | `registryDeliveries` wraps deliveries in SRQ-HRN-101 `contextSectionText` / `terraformSection`. | `test/baseline-lifecycle-replay.test.ts` |

### Lifecycle SRQ discrepancies (`KNOWN DISCREPANCY` expected-fail evidence)

1. **Resolved in `t-ca78bf` — Solo rizzdeck wording edits now refresh live (`SRQ-RIZ-026`, `SRQ-RIZ-072`)**:
   - `catalogueInputRevision` in `src/service/catalogue-revision.ts` now fingerprints governed tool decks, configs, surfaces, and stored rizzplay files so `RuleCache` refreshes live without touching `targets.json`. Promoted to a passing regression test in `test/baseline-lifecycle-replay.test.ts`.
2. **Resolved in `t-ca78bf` — Governed rizzplay skills emit section kind `rizzstructions.skill` (`.specify/context.md`)**:
   - `sectionKindOf(promptId)` in `src/core/context-sections.ts` now classifies `rizzplay:<tool>:skill:<id>` as `"rizzstructions.skill"` and `rizzplay:<tool>:reminder:<id>` as `"rizzstructions.reminder"`. Promoted to a passing regression test in `test/baseline-lifecycle-replay.test.ts`.
3. **Resolved in `t-6c37df` — `session-deleted` drops state silently without partial skill-only terraforms**:
   - `ServiceSessions` no longer steps registry skills separately with `skills: []`; all rules and skills drop silently on `session-deleted`. Promoted to a passing regression test in `test/baseline-lifecycle-replay.test.ts`.

---

## 2. Intentional and unintended source / host differences (`t-3c3699`)

### Intentional source differences (registry skill vs governed rizzplay skill)

Every intentional difference below is backed by a passing test in `test/baseline-scopes-suppression-idle.test.ts`:

| ID | Difference | Backing test |
|---|---|---|
| S1 | **Identifier namespace**: registry skills use `skill:<id>:full` (service) / `skill:<id>` (origin), whereas governed rizzplay skills use `rizzplay:<tool>:skill:<id>` so multiple governed tools never collide. | `t-3c3699: intentional source differences between registry skills and governed rizzplay skills` |
| S2 | **Scope gating vs tool ownership**: a registry skill declared under a playbook scope (`targets.json` + `SKILL.md`) is gated by that scope unless named directly by focus (`SRQ-RIZ-003`), whereas a governed rizzplay skill is owned by an enabled tool in `cmoniq-tools.json` (`governedBy: "rizzstructions"`, `SRQ-RIZ-072`) and activates on its trigger without requiring a playbook domain focus. | `t-3c3699: intentional source differences between registry skills and governed rizzplay skills` |
| S3 | **Scope skill listing (`SRQ-RIZ-004`)**: waiting registry skills declared on a scope are listed with their `situation` inside that scope's rules prompt (`rule:domain:release-craft` names `registry-deploy`), whereas governed tool skills belong to `tool:<name>` and are not listed inside a playbook domain's rules file. | `t-3c3699: intentional source differences between registry skills and governed rizzplay skills` |

### Intentional host differences (Claude Code, OpenCode, Codex, Antigravity)

Every intentional host difference below is backed by a passing test in `test/baseline-scopes-suppression-idle.test.ts`:

| ID | Difference | Backing test |
|---|---|---|
| H1 | **Context marks (`SRQ-HRN-101`)**: Claude Code and OpenCode wrap sections with SRQ-HRN-101 start/end anchors when `squirrelevant` is enabled (`supportsContextMarks: true`); Codex and Antigravity strip context marks (`supportsContextMarks: false`). | `t-3c3699: intentional host differences across Claude Code, OpenCode, Codex, and Antigravity` |
| H2 | **`compaction.after` speakability (`SRQ-RIZ-067`)**: Claude Code and OpenCode speak on compaction recovery immediately; Codex `PostCompact` has `canSay: false` (observe-only) and flushes deferred compaction recovery on the next speakable hook (`PreToolUse` / `UserPromptSubmit`) with zero uncarried drops. | `t-3c3699: intentional host differences across Claude Code, OpenCode, Codex, and Antigravity` |
| H3 | **`tool.after` speakability (`SRQ-RIZ-037`, `SRQ-RIZ-085`)**: Claude Code (`PostToolUse`) and OpenCode (`tool.after`) speak mid-turn on tool calls; Antigravity takes no text at `PostToolUse`, so `ide-adapter` keeps the text and puts it into the session at the `PreInvocation` before the next call of the model, with zero uncarried drops. | `t-3c3699: intentional host differences across Claude Code, OpenCode, Codex, and Antigravity` |
| H4 | **Withdrawal terraform fallback (`SRQ-RIZ-049`)**: agentic IDEs cannot natively withdraw prior transcript sections, so `ide-adapter` reports `withdraw` actions as uncarried and `rizzstructions` converts them via `reportActions` into a `say` terraform notice. | `t-3c3699: intentional host differences across Claude Code, OpenCode, Codex, and Antigravity` |

### Unintended source and runtime differences (evidence for successor tasks — not frozen as expected)

1. **Resolved in `t-6c37df` — Public engine `observeOnly` compaction defers idle skill pruning (`SRQ-RIZ-103`)**:
   - `SessionRuntime.pendingCompaction` records silent compaction in the unified ledger so the next speakable event runs idle-skill pruning once across both `RizzstructionsEngine` and `ServiceSessions`. Promoted to a passing regression test in `test/baseline-scopes-suppression-idle.test.ts`.
2. **Resolved in `t-6c37df` — Focus-named then triggered registry skill outside its owning domain stays retained symmetrically**:
   - Unified ledger tracks `activatedOutsideScope` so registry skills and governed rizzplay skills behave identically when focus moves after a trigger match. Promoted to a passing regression test in `test/baseline-scopes-suppression-idle.test.ts`.
3. **Resolved in `t-ca78bf` — Registry skill trigger evaluation now threads `machineEnv` (`src/skills/session.ts`)**:
   - `answersToTriggers` passes the session's `machineEnv` into `matchesPromptCondition` instead of dropping it to `env: []`.

---

## 3. Real IDE adapter output vs service history parity (`t-b12f3d`, resolved in `t-d4924c`)

Running the crowded baseline playbook through the real `ide-adapter` (`createClaudeCodeAdapter`,
`createOpenCodeAdapter`) against a live `startRizzstructionsService` with isolated `HistoryStore`
previously exposed three mismatches because `ServiceSessions.evaluate()` committed held state and
wrote history before `fillMessage()` enforced byte limits or downgrades. All three are now resolved
in `t-d4924c` (two-phase planning + server-side composition + `POST /handoff` commit after actual
host handoff) and promoted to passing regression tests in `test/baseline-ide-history-comparison.test.ts`:

| Case | Byte limit / trigger | Resolved behaviour (`t-d4924c`) | Status |
|---|---|---|---|
| Prompt overflow deferral | `ROOM_AT_PROMPT = 7,500` B | Step 1 (`prompt`) commits and records only complete sections fitting `<= 7,500` B; Step 2 (`post-tool`) commits and records the deferred overflow skills with exact form and bytes when actually emitted. | Resolved in `t-d4924c` |
| Tool-call overflow deferral | `ROOM_AT_TOOL_CALL = 9,500` B | Tool 1 (`post-tool`, `<= 9,500` B) commits and records only sections emitted on Tool 1; Tool 2 commits and records the deferred sections actually emitted on Tool 2. | Resolved in `t-d4924c` |
| Oversized skill downgrade | `> 9,500` B (`skill:oversized-manual-guide`, ~11 KB) | Real Claude Code and OpenCode hooks emit `form: "brief"` with source path, and `HistoryStore` + session ledger commit `form: "brief"` with exact emitted bytes. | Resolved in `t-d4924c` |

### Exact repeatable reproduction commands

Run from `08_devOps_projects/rizzstructions/`:

```bash
npm run build
node --test --import ./dist/test/suite-setup.js ./dist/test/baseline-ide-history-comparison.test.js
```

Run the complete Phase 1 baseline suite:

```bash
npm run build
node --test --import ./dist/test/suite-setup.js \
  ./dist/test/baseline-fixtures.test.js \
  ./dist/test/baseline-lifecycle-replay.test.js \
  ./dist/test/baseline-scopes-suppression-idle.test.js \
  ./dist/test/baseline-ide-history-comparison.test.js \
  ./dist/test/baseline-order-assertions.test.js
```
