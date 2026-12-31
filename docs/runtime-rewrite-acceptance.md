# Replacement Runtime Final Acceptance Report (`t-10ecea`)

This report records reproducible end-to-end acceptance evidence for the
`rizzstructions-runtime-rewrite` chain across `@cmoniq/cmoniq-rizzler`,
`@cmoniq/cmoniq-ide-adapter`, `@cmoniq/cmoniq-rizzstructions`, `@cmoniq/cmoniq-quotapus`,
`@cmoniq/cmoniq-rattorney`, `@cmoniq/cmoniq-reqcoon`, `@cmoniq/cmoniq-wotter`, and
`@cmoniq/cmoniq-map`.

Scope note: this is acceptance of the runtime rewrite only. No automatic npm release, live
playbook tuning, onboarding redesign, model benchmark, or modification of the January audit is
performed here.

---

## 1. Cross-IDE Replay & Baseline Comparison (Checks 1 & 3)

Reproducible command (run inside `08_devOps_projects/rizzstructions/`):

```bash
npm run build
node --test --import ./dist/test/suite-setup.js \
  dist/test/runtime-rewrite-ide-acceptance.test.js \
  dist/test/runtime-rewrite-resilience-acceptance.test.js \
  dist/test/baseline-ide-history-comparison.test.js \
  dist/test/baseline-lifecycle-replay.test.js \
  dist/test/baseline-scopes-suppression-idle.test.js \
  dist/test/contribution-packed-boundary.test.js
```

### Observed Replay Metrics (4 Real `ide-adapter` Adapters)

| Host Adapter | Representative Steps | Max Prompt Bytes (Limit 7,500 B) | Max Tool Bytes (Limit 9,500 B) | Quoted Command / Unrelated Read | Silent One-Off Expiry | Explicit Withdrawal Replacement (`Tool.report`) | Duplicates | Measured Hook Latency |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `claude-code` (`2.1.340`) | 7 | `<= 7,500` B | `<= 9,500` B | Silent | Confirmed (0 notices) | Confirmed (`replaced=3, uncarried=0`) | 0 | 8–71 ms |
| `opencode` (`2.5.1`) | 7 | `<= 7,500` B | `<= 9,500` B | Silent | Confirmed (0 notices) | Confirmed (`replaced=3, uncarried=0`) | 0 | 6–19 ms |
| `codex` (`0.177.4`) | 7 | `<= 7,500` B | `<= 9,500` B | Silent | Confirmed (0 notices) | Confirmed (`replaced=3, uncarried=0`) | 0 | 6–17 ms |
| `antigravity` (`1.5.27`) | 7 | `<= 7,500` B | `0` B (`canSay: false` on `PostToolUse`) | Silent | Confirmed (0 notices) | Confirmed (`replaced=6, uncarried=0`) | 0 | 5–15 ms |

### Baseline Comparison & Explained Behavioural Differences

- **Selected vs. emitted bytes & history parity:** Under crowded workloads exceeding `7,500` B
  on `prompt` or `9,500` B on `tool.after`, `POST /event` (`commitMode: "handoff"`) plans and
  composes server-side without crediting unemitted or deferred items. History and session state
  commit strictly on `POST /handoff` (`sayStatus: "emitted"`), achieving 1-to-1 emitted-vs-history
  parity (`missingFromIde: []`, `missingFromHistory: []`, `formMismatches: []`) — resolving all
  three Phase 1 overflow/downgrade mismatches recorded in `test/baseline-discrepancies.md`.
- **Silent one-off expiry vs. explicit ongoing withdrawal:** Triggered momentary instructions
  expire silently at `until` (`step-end` / `turn-end`) with zero withdrawal prose, whereas
  emitted ongoing scopes/rules/skills emit explicit `withdraw` actions that `ide-adapter`
  reports as unsupported (`Tool.report()`) and `rizzstructions` converts into `say` terraform
  notices.
- **Intentional host differences (`H1`–`H4`):**
  - `claude-code` and `opencode` emit `squirrelevant` context marks when enabled; `codex` and
    `antigravity` strip them (`supportsContextMarks: false`).
  - `antigravity` `PostToolUse` is observe-only (`canSay: false`): state/scope/contribution
    updates flush on the next `PreInvocation`.
  - `codex` `PostCompact` is observe-only (`canSay: false`): compaction recovery defers cleanly
    to the next speakable hook (`PreToolUse` / `UserPromptSubmit`).

---

## 2. Upgrades, Outages, Compaction, Overlap & Deletion (Check 2)

Verified in `test/runtime-rewrite-resilience-acceptance.test.ts` and `test/handoff-resilience.test.ts`:

- **Legacy persisted state (`schemaVersion: 2` -> `3`):** Legacy files migrate transparently on
  load, tagging prior records `emissionStatus: "unconfirmed-legacy"` with zero crash or phantom
  suppression.
- **Hot reload:** Edits to `targets.json` and governed rizzplays refresh live via
  `catalogueInputRevision` without restarting `rizzstructions serve`.
- **Overlapping concurrent calls:** Per-session `SessionQueue` serializes concurrent `POST /event`
  calls so standing reminders and skills emit exactly once without corruption.
- **Forced interruption:** A dangling `POST /event` that never receives `POST /handoff` finalizes
  as `"unknown"` on the next event, rolling back first-time activations and retrying cleanly with
  zero phantom deliveries.
- **Outage fallback & reconnect:** Stopping the guidance service preserves mandatory local
  enforcement (standalone focus guard still refuses unfocused edits); restarting on the same
  `memoryDir` resumes cleanly with zero stale queued items.
- **Compaction & deletion:** Both speakable compaction (`claude-code` / `opencode`) and
  observe-only compaction (`codex`) recover held guidance cleanly; `session-deleted` drops all
  session state and contributions silently with zero partial withdrawals.

### Unobservable Host Outcomes & Residual Limitations

1. **Model attention / obedience is unobservable at the hook boundary:** `POST /handoff` proves
   delivery to the last observable host boundary (`stdout-write`, `hook-answer`,
   `synthetic-write`, `compaction-system`, `result-mutation`) only. It never claims the model
   read, retained, or obeyed the injected text.
2. **Observe-only `antigravity` `PostToolUse`:** Transient command-only triggers matched solely
   on an observe-only `PostToolUse` do not carry across turns; durable state/focus/contribution
   updates (`reqcoon/chain-propagation-instruction`, `rattorney/post-edit-mirror`,
   `rattorney/deferred-wakeup`, focus changes) flush on the next `PreInvocation`.
3. **Native transcript withdrawal:** None of the four IDEs natively deletes an earlier transcript
   message; withdrawal therefore relies on `Tool.report()` notice replacement.
4. **Sandbox-only test environment notes:** `reqcoon/test/records-service.test.ts` (14 CouchDB
   Docker container tests) requires `/var/run/docker.sock` (not mounted inside the sandbox;
   unrelated to the runtime rewrite), and `reqcoon/test/shared-map.test.ts` timed at `1146 ms`
   against a `1000 ms` threshold under sandbox overlay I/O.

---

## 3. Package Suites, Packed-Consumer Smoke, Architecture & Interface Map (Check 4)

### Full Package Verification Summary

| Package | Version | Verification Result |
| :--- | :---: | :--- |
| `@cmoniq/cmoniq-rizzler` | `0.8.0` | `npm test` — PASS (exit 0) |
| `@cmoniq/cmoniq-ide-adapter` | `0.17.0` | `npm test` — PASS (exit 0) |
| `@cmoniq/cmoniq-rizzstructions` | `0.15.0` | `npm test` — PASS (181 in-process + isolated files, exit 0) |
| `@cmoniq/cmoniq-quotapus` | `0.8.0` | `npm test` — PASS (exit 0) |
| `@cmoniq/cmoniq-rattorney` | `0.18.0` | `npm test` — PASS (exit 0) |
| `@cmoniq/cmoniq-reqcoon` | `0.10.1` | Guidance/workflow/contract suites 12/12 PASS; non-Docker suite 679/680 PASS (1 overlay timing test) |
| `@cmoniq/cmoniq-wotter` | `0.6.0` | `npm test` — PASS (exit 0) |
| `@cmoniq/cmoniq-map` | `0.1.1` | `npm test` — PASS (54/54); `test_cmoniq_map_private_map.mjs` PASS (7/7) |

### Packed-Consumer & Boundary Proof

- `test/contribution-packed-boundary.test.ts` runs real `npm pack` tarballs for all 6 packages
  (`rizzler`, `rizzstructions`, `quotapus`, `wotter`, `rattorney`, `reqcoon`), verifies every
  retired companion policy module is absent from the packed `rizzstructions` tarball, and
  validates live envelopes across all extracted public entrypoints.
- `test/runtime-rewrite-resilience-acceptance.test.ts` exercises all 4 migrated companions
  together, separately (with disabled companions), and alongside a brand-new fixture companion
  (`fixture-companion/custom-tip`), proving zero new engine, history, or adherence branches are
  required.
- `test/companion-policy-boundary.test.ts` statically verifies zero companion-specific branches
  remain in generic runtime modules (`src/core/*`, `src/service/*`, `src/adherence/catalog.ts`).
- `check_interface_map.mjs` (55 parts, 192 interfaces) and `check_connections.mjs` (100 public
  connections) pass cleanly.

---

## 4. Interface Changes, Package Rollout Order & Recovery Procedure

### Interface Changes

- `rizzstructions` `service.json` advertises `"contributionContract": 1`.
- Loopback `POST /state` accepts `contribute` envelopes (session or `scope: "machine"`) and
  `GET /state?...&contribution=<owner>/<id>` reports `{ deliveredRevision, currentRevision, withdrawn }`.
- Loopback `POST /event` (`commitMode: "handoff"`) pairs with `POST /handoff` for confirmed
  delivery accounting (`SessionMemory` schema v3).
- Public interface map (`cmoniq-map`): added `ide-adapter -> reqcoon (hook)` and
  `reqcoon -> rizzstructions (http)`; removed `rizzstructions -> reqcoon (cli)`.

### Supported Package Rollout Order

1. `@cmoniq/cmoniq-rizzler` (compiled `contributions[]` + `followUpChecks`)
2. `@cmoniq/cmoniq-ide-adapter` (`reportsHandoff: true`, `Tool.onHandoff`, `orderTools`)
3. `@cmoniq/cmoniq-rizzstructions` (`contributionContract: 1`, `POST /handoff`, schema v3)
4. `@cmoniq/cmoniq-quotapus` (`quotapus/quota-advice`)
5. `@cmoniq/cmoniq-rattorney` (`rattorney/request-reading`, `accountability-card`, `post-edit-mirror`, `offline-mode`, `deferred-wakeup`)
6. `@cmoniq/cmoniq-reqcoon` (`reqcoon/requirement-identification`, `reqcoon/chain-propagation-instruction`)
7. `@cmoniq/cmoniq-wotter` (host-routed `stale-mcp-server` diagnosis & inter-poll recovery watcher)

### Migration & Recovery Steps

- **Normal upgrade:** Install packages in rollout order and run `wotter update` (or
  `rizzstructions doctor` + each tool's `update`) to refresh `cmoniq-tools.json` and compiled
  rizzplays in `~/.config/rizzstructions/.generated/rizzplays/`. Existing v2 session memory files
  migrate automatically on first load.
- **Mixed-version compatibility:** Owners check `service.json` `contributionContract >= 1`;
  older services fall back cleanly without breaking tool operations.
- **Recovery from corrupted state or stuck daemon:** Stop `rizzstructions serve`, remove or
  archive corrupt session JSON files in `~/.local/state/rizzstructions/memory/` (leaving
  `history/` untouched), clear stale `service.json`, and restart via `wotter update` or
  `rizzstructions serve`. Standalone focus enforcement (`focus_work`) and `rattorney` write
  gates remain functional throughout any guidance outage.

---

## 5. Five Native Integrations — Pinned Versions & Signal Provenance (Check 5)

| # | Native Integration | Pinned Package & Landed Ref | Supporting Code, Rizzdeck & Behavioural Evidence | Maintainer-Only / Owner-Only Knowledge | Independently Observable Signals |
| :---: | :--- | :--- | :--- | :--- | :--- |
| 1 | `quotapus` subscription advice (`quotapus/quota-advice`) | `@cmoniq/cmoniq-quotapus@0.8.0` (`t-f0e47e`) | `quotapus/rizzdeck/rizzdeck.json`, `rizzplay/quotapus.json`, `src/quota-advice-policy.ts`, `src/quota-advice-contribution.ts`, `src/rizzstructions-publish.ts`; `rizzstructions/test/quota-advice-cutover.test.ts` | Private provider/subscription pool urgency ratios (`>= 1.25x`), reset-window math, local dismissal ledger, provider-to-IDE model mapping | Active IDE program/model, `cmoniq-tools.json` enablement, session prompt timing |
| 2 | `rattorney` request, accountability & outage (`rattorney/request-reading`, `accountability-card`, `post-edit-mirror`, `offline-mode`) | `@cmoniq/cmoniq-rattorney@0.18.0` (`t-b0353c`) | `rattorney/rizzdeck/rizzdeck.json`, `rizzplay/rattorney.json`, `src/guidance/{request-reading,accountability-card,post-edit-mirror,offline-mode}-policy.ts`, `src/guidance/contract-contributions.ts`; `rattorney/test/{request-accountability,post-edit-mirror,offline-mode}-contributions.test.ts` | Private SQLite/CouchDB request contract phase, four-ears fields, blocked paths, `30 s` sustained outage state, repository file-change mirror history | Edited repo paths, `tool.after` events, `cmoniq-tools.json` toggles, `read_request` / `validate_request` tool calls |
| 3 | `rattorney` deferred wake-ups (`rattorney/deferred-wakeup`) | `@cmoniq/cmoniq-rattorney@0.18.0` (`t-cc27f0`, landed `67cc0e8e3`) | `rattorney/rizzdeck/rizzdeck.json`, `rizzplay/rattorney.json`, `src/guidance/deferred-wakeup-{policy,state,contribution}.ts`, `src/adapters/contract-wakeup-publish.ts`, `docs/deferred-wakeup-guidance.md`; `rattorney/test/deferred-wakeup-contributions.test.ts` | Private waiting-task backlog (`wakeUp.after`, `snoozedUntil`, `cue` AND semantics, project scoping, per-turn cap of 2, exact `revision -> taskIds` ledger) | User prompt text, executed commands, read/written paths, active project handbooks (`match.projects`) |
| 4 | `reqcoon` requirement lookup & chain propagation (`reqcoon/requirement-identification`, `chain-propagation-instruction`) | `@cmoniq/cmoniq-reqcoon@0.10.1` (`t-ab0e6d`, landed `5e4aa8dd1`) | `reqcoon/rizzdeck/rizzdeck.json`, `rizzplay/reqcoon.json`, `src/guidance/{requirement-identification-policy,chain-report,chain-index,workflow-hints,chain-propagation-policy,chain-propagation-state,chain-batch-publish,reqcoon-contributions,reqcoon-session-tool}.ts`, `docs/requirement-and-chain-guidance.md`; `reqcoon/test/reqcoon-{guidance-contributions,workflow-hints}.test.ts` | `.reqcoon/ontology.json` `avoid` vocabulary rules, `rattorney` claimed-task `textHash` staleness, `internal` vs `external` `reverseImpl` orphan surface, evidence-only (`test`/`doc`) suppression, `WF-*` workflow traces | Workspace `.reqcoon/projects/*` manifests, read/edited file paths, `reqcoon search`/`show` follow-up calls, `cmoniq-tools.json` + `rattorney` feature toggles |
| 5 | `wotter` stale MCP server diagnosis (`stale-mcp-server`) | `@cmoniq/cmoniq-wotter@0.6.0` (`t-2008e9`) | `wotter/src/{stale-mcp-guidance,stale-mcp-recovery-watcher,publish-mcp-servers}.ts`, `wotter/docs/stale-mcp-guidance.md`; `rizzstructions/test/stale-mcp-server.test.ts` | Live OS process inspection (`kill(pid, 0)` + allowlisted `/proc/<pid>/environ` `CMONIQ_MCP_BUILD_IDENTITY`), desired build identity comparison, inter-poll watcher clearing | Session host identity (`ide.pid`), `cmoniq-tools.json` enablement |
