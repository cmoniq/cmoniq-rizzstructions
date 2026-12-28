/**
 * Tests for the `deferred-wakeup` conditional instruction and machine-wide state flow
 * from rattorney into rizzstructions (`SRQ-RIZ-084`, `SRQ-RAT-196`, `SRQ-RAT-197`).
 */

import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, it } from "node:test"
import {
  DEFERRED_WAKEUP_RULE_ID,
  DEFERRED_WAKEUPS_STATE_NAMESPACE,
  evaluateDeferredWakeups,
  MAX_DEFERRED_WAKEUPS_PER_TURN,
  renderDeferredWakeupInstruction,
  startRizzstructionsService,
  type DeferredWakeupsSnapshot,
  type DeferredWakeupTask,
  type ServiceEventAnswer,
  type TargetRegistry,
} from "../src/index.js"

const JAN_02_MS = Date.parse("2027-01-02T12:00:00.000Z")
const JAN_01_MS = Date.parse("2027-01-01T12:00:00.000Z")

function makeTask(overrides: Partial<DeferredWakeupTask> = {}): DeferredWakeupTask {
  return {
    id: "task:2026-12-26T18-00-00-000Z-revisit-grouping",
    shortId: "t-abc123",
    title: "Revisit request grouping",
    project: "rattorney",
    status: "backlog",
    wakeUp: { after: "2027-01-02" },
    ...overrides,
  }
}

function makeSnapshot(tasks: readonly DeferredWakeupTask[]): DeferredWakeupsSnapshot {
  return { publishedAt: "2027-01-02T00:00:00.000Z", tasks }
}

function utcDaysFromNow(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}

describe("deferred-wakeup deterministic evaluator (SRQ-RIZ-084)", () => {
  it("enforces AND semantics when both after and cue are present (1A)", () => {
    const task = makeTask({
      wakeUp: { after: "2027-01-02", cue: { keywords: ["grouping"] } },
    })
    const snapshot = makeSnapshot([task])

    // Before date with matching keyword -> silent.
    assert.equal(
      evaluateDeferredWakeups({ snapshot, prompt: "check request grouping" }, JAN_01_MS),
      undefined,
    )
    // On/after date without matching cue -> silent.
    assert.equal(
      evaluateDeferredWakeups({ snapshot, prompt: "refactor commit ledger" }, JAN_02_MS),
      undefined,
    )
    // On/after date AND matching keyword -> fires.
    const match = evaluateDeferredWakeups({ snapshot, prompt: "review grouping rules" }, JAN_02_MS)
    assert.ok(match)
    assert.equal(match.shown.length, 1)
    assert.equal(match.shown[0]!.task.id, task.id)
    assert.match(match.shown[0]!.reason, /due since 2027-01-02 \+ matched keyword "grouping"/)
  })

  it("scopes date-only tasks to matching active session projects including simon-workbench (2A)", () => {
    const ratTask = makeTask({ id: "task:1", shortId: "t-111111", project: "rattorney", wakeUp: { after: "2027-01-02" } })
    const wbTask = makeTask({ id: "task:2", shortId: "t-222222", project: "simon-workbench", wakeUp: { after: "2027-01-02" } })
    const snapshot = makeSnapshot([ratTask, wbTask])

    // Unrelated project or no active project -> silent.
    assert.equal(evaluateDeferredWakeups({ snapshot, activeProjects: [] }, JAN_02_MS), undefined)
    assert.equal(evaluateDeferredWakeups({ snapshot, activeProjects: ["quotapus"] }, JAN_02_MS), undefined)

    // Workbench + rattorney session matches both.
    const both = evaluateDeferredWakeups(
      { snapshot, activeProjects: ["simon-workbench", "rattorney"] },
      JAN_02_MS,
    )
    assert.deepEqual(both?.shown.map((m) => m.task.id), ["task:1", "task:2"])

    // Workbench-only session matches only simon-workbench.
    const wbOnly = evaluateDeferredWakeups({ snapshot, activeProjects: ["simon-workbench"] }, JAN_02_MS)
    assert.deepEqual(wbOnly?.shown.map((m) => m.task.id), ["task:2"])
  })

  it("matches cue paths, commands (including invalid regex fallback), keywords (prompt & openRequests), and projects", () => {
    const pathTask = makeTask({ id: "task:p", shortId: "t-p00001", wakeUp: { cue: { paths: ["02_configs/opencode/"] } } })
    const cmdTask = makeTask({ id: "task:c", shortId: "t-c00001", wakeUp: { cue: { commands: ["rattorney\\s+land", "[invalid-regex"] } } })
    const kwTask = makeTask({ id: "task:k", shortId: "t-k00001", wakeUp: { cue: { keywords: ["plan"] } } })
    const projTask = makeTask({ id: "task:j", shortId: "t-j00001", wakeUp: { cue: { projects: ["squirrelevant"] } } })

    assert.ok(
      evaluateDeferredWakeups(
        { snapshot: makeSnapshot([pathTask]), paths: ["C:\\repo\\02_configs\\opencode\\opencode.json"] },
        JAN_02_MS,
      ),
    )
    assert.ok(
      evaluateDeferredWakeups(
        { snapshot: makeSnapshot([cmdTask]), commands: ["rattorney land --finish"] },
        JAN_02_MS,
      ),
    )
    // Invalid regex falls back safely to substring match without throwing.
    assert.ok(
      evaluateDeferredWakeups(
        { snapshot: makeSnapshot([cmdTask]), commands: ["echo [invalid-regex test"] },
        JAN_02_MS,
      ),
    )
    // Word boundary prevents "plan" matching "explanation"; openRequests match works.
    assert.equal(
      evaluateDeferredWakeups({ snapshot: makeSnapshot([kwTask]), prompt: "give an explanation" }, JAN_02_MS),
      undefined,
    )
    assert.ok(
      evaluateDeferredWakeups(
        { snapshot: makeSnapshot([kwTask]), openRequests: ["Draft the migration plan"] },
        JAN_02_MS,
      ),
    )
    assert.ok(
      evaluateDeferredWakeups(
        { snapshot: makeSnapshot([projTask]), activeProjects: ["squirrelevant"] },
        JAN_02_MS,
      ),
    )
  })

  it("respects snoozedUntil, already-nudged dedup, per-turn cap of 2, and renders open/snooze/drop commands", () => {
    const snoozedTask = makeTask({
      id: "task:s",
      shortId: "t-s00001",
      wakeUp: { after: "2027-01-01", snoozedUntil: "2027-01-05" },
    })
    assert.equal(
      evaluateDeferredWakeups({ snapshot: makeSnapshot([snoozedTask]), activeProjects: ["rattorney"] }, JAN_02_MS),
      undefined,
    )
    assert.ok(
      evaluateDeferredWakeups(
        { snapshot: makeSnapshot([snoozedTask]), activeProjects: ["rattorney"] },
        Date.parse("2027-01-05T00:00:00.000Z"),
      ),
    )

    const tasks = [
      makeTask({ id: "task:1", shortId: "t-111111", title: "First waiting task" }),
      makeTask({ id: "task:2", shortId: "t-222222", title: "Second waiting task" }),
      makeTask({ id: "task:3", shortId: "t-333333", title: "Third waiting task" }),
    ]
    const capped = evaluateDeferredWakeups(
      { snapshot: makeSnapshot(tasks), activeProjects: ["rattorney"] },
      JAN_02_MS,
    )
    assert.ok(capped)
    assert.equal(capped.shown.length, MAX_DEFERRED_WAKEUPS_PER_TURN)
    assert.equal(capped.overflowCount, 1)

    const forms = renderDeferredWakeupInstruction(capped, JAN_02_MS)
    assert.match(forms.full, /t-111111/)
    assert.match(forms.full, /rattorney task update t-111111 --status open/)
    assert.match(forms.full, /rattorney task snooze t-111111 --until 2027-01-09/)
    assert.match(forms.full, /rattorney task close t-111111 --resolution dropped/)
    assert.match(forms.full, /\+1 more due/)
    assert.match(forms.brief, /t-222222/)
    assert.match(forms.nudge, /\+1 more due/)

    // Dedup skips already-nudged IDs and surfaces the 3rd task cleanly.
    const nextTurn = evaluateDeferredWakeups(
      { snapshot: makeSnapshot(tasks), activeProjects: ["rattorney"], nudgedTaskIds: ["task:1", "task:2"] },
      JAN_02_MS,
    )
    assert.deepEqual(nextTurn?.shown.map((m) => m.task.id), ["task:3"])
    assert.equal(nextTurn?.overflowCount, 0)

    // Same-turn budget (shownThisTurn) caps additional evaluations within the same turn.
    const partialTurn = evaluateDeferredWakeups(
      { snapshot: makeSnapshot(tasks), activeProjects: ["rattorney"], shownThisTurn: 1 },
      JAN_02_MS,
    )
    assert.deepEqual(partialTurn?.shown.map((m) => m.task.id), ["task:1"])
    assert.equal(partialTurn?.overflowCount, 2)
    assert.equal(
      evaluateDeferredWakeups(
        { snapshot: makeSnapshot(tasks), activeProjects: ["rattorney"], shownThisTurn: MAX_DEFERRED_WAKEUPS_PER_TURN },
        JAN_02_MS,
      ),
      undefined,
    )
  })
})

describe("rizzstructions service end-to-end deferred-wakeup delivery (SRQ-RIZ-084)", () => {
  function setupHarness(dir: string, rattorneyEnabled = true, tasksEnabled = true): NodeJS.ProcessEnv {
    const registry: TargetRegistry = {
      general: { reminders: [] },
      targets: {
        rattorney: {
          description: "Request contract attorney",
          match: { repos: ["rattorney"], paths: ["08_devOps_projects/rattorney"], keywords: ["rattorney", "task"] },
          rules: "rules-rattorney.md",
        },
        quotapus: {
          description: "Quota manager",
          match: { repos: ["quotapus"], paths: ["08_devOps_projects/quotapus"], keywords: ["quotapus", "limits"] },
          rules: "rules-quotapus.md",
        },
      },
    }
    writeFileSync(join(dir, "targets.json"), JSON.stringify(registry))
    writeFileSync(join(dir, "rules-rattorney.md"), "Rattorney rules.\n")
    writeFileSync(join(dir, "rules-quotapus.md"), "Quotapus rules.\n")

    const rattorneyConfigDir = join(dir, "config", "rattorney")
    mkdirSync(rattorneyConfigDir, { recursive: true })
    const rattorneyConfigPath = join(rattorneyConfigDir, "config.json")
    writeFileSync(
      rattorneyConfigPath,
      JSON.stringify({ features: { requests: false, tasks: tasksEnabled } }),
    )
    const toolsFile = join(dir, "cmoniq-tools.json")
    writeFileSync(
      toolsFile,
      JSON.stringify({
        version: 1,
        tools: {
          rattorney: {
            package: "@cmoniq/cmoniq-rattorney",
            enabled: rattorneyEnabled,
            configFiles: [rattorneyConfigPath],
          },
        },
      }),
    )
    return {
      ...process.env,
      HOME: dir,
      XDG_STATE_HOME: join(dir, "state"),
      XDG_CONFIG_HOME: join(dir, "config"),
      CMONIQ_TOOLS_FILE: toolsFile,
    }
  }

  it("delivers once per session across restarts, scopes date-only tasks by project, defers observe-only cues, and respects snooze & cap", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rizz-deferred-wakeup-"))
    const env = setupHarness(dir, true, true)
    const memoryDir = join(dir, "session-memory")
    const start = () =>
      startRizzstructionsService({ configDir: dir, announce: false, memoryDir, env })

    let service = await start()
    const post = async (route: string, body: unknown): Promise<unknown> =>
      (await fetch(`${service.url}${route}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })).json()

    try {
      const yesterday = utcDaysFromNow(-1)
      const nextWeek = utcDaysFromNow(7)
      const snapshot: DeferredWakeupsSnapshot = {
        publishedAt: new Date().toISOString(),
        tasks: [
          makeTask({ id: "task:rat-date", shortId: "t-rat001", title: "Rattorney date review", project: "rattorney", wakeUp: { after: yesterday } }),
          makeTask({ id: "task:rat-date-2", shortId: "t-rat002", title: "Rattorney second date task", project: "rattorney", wakeUp: { after: yesterday } }),
          makeTask({ id: "task:rat-date-3", shortId: "t-rat003", title: "Rattorney third overflow task", project: "rattorney", wakeUp: { after: yesterday } }),
          makeTask({ id: "task:cmd-cue", shortId: "t-cmd001", title: "Deploy follow-up", project: "quotapus", wakeUp: { cue: { commands: ["deploy-prod"] } } }),
          makeTask({ id: "task:snoozed", shortId: "t-snz001", title: "Snoozed review", project: "rattorney", wakeUp: { after: yesterday, snoozedUntil: nextWeek } }),
        ],
      }

      await post("/state", {
        program: "rattorney",
        scope: "machine",
        namespace: DEFERRED_WAKEUPS_STATE_NAMESPACE,
        value: snapshot,
      })

      // Machine state is readable via GET /state?scope=machine.
      const stateAns = (await (
        await fetch(`${service.url}/state?scope=machine&namespace=${DEFERRED_WAKEUPS_STATE_NAMESPACE}`)
      ).json()) as { ok: boolean; value: DeferredWakeupsSnapshot }
      assert.equal(stateAns.ok, true)
      assert.equal(stateAns.value.tasks?.length, 5)

      // 1. Quotapus session stays silent for rattorney date-only tasks.
      const quotapusAns = (await post("/event", {
        program: "claude-code",
        session: "ses-qtp",
        moments: ["prompt"],
        overrides: { prompt: "check quotapus limits", repo: "quotapus" },
      })) as ServiceEventAnswer
      assert.equal(quotapusAns.deliveries.some((d) => d.id === DEFERRED_WAKEUP_RULE_ID), false)

      // 2. Rattorney session turn 1 receives capped 2 tasks (+1 more due), never the snoozed task.
      const turn1 = (await post("/event", {
        program: "antigravity",
        session: "ses-rat",
        moments: ["prompt"],
        overrides: { prompt: "inspect rattorney task engine", repo: "rattorney" },
      })) as ServiceEventAnswer
      const wake1 = turn1.deliveries.find((d) => d.id === DEFERRED_WAKEUP_RULE_ID)
      assert.ok(wake1, "expected deferred-wakeup delivery on turn 1")
      assert.match(wake1.text, /t-rat001/)
      assert.match(wake1.text, /t-rat002/)
      assert.doesNotMatch(wake1.text, /t-rat003/)
      assert.doesNotMatch(wake1.text, /t-snz001/)
      assert.match(wake1.text, /\+1 more due/)

      // 2b. A speakable post-tool event in the SAME turn 1 must NOT bypass the per-turn cap of 2.
      const sameTurnTool = (await post("/event", {
        program: "antigravity",
        session: "ses-rat",
        moments: ["post-tool"],
        overrides: { tool: "bash", command: "git status" },
      })) as ServiceEventAnswer
      assert.equal(
        sameTurnTool.deliveries.some((d) => d.id === DEFERRED_WAKEUP_RULE_ID),
        false,
        "turn 1 already surfaced 2 tasks; overflow task must wait for turn 2",
      )

      // 3. Turn 2 surfaces the 3rd overflow task once, without repeating t-rat001 or t-rat002.
      const turn2 = (await post("/event", {
        program: "antigravity",
        session: "ses-rat",
        moments: ["prompt"],
        overrides: { prompt: "keep working on rattorney" },
      })) as ServiceEventAnswer
      const wake2 = turn2.deliveries.find((d) => d.id === DEFERRED_WAKEUP_RULE_ID)
      assert.ok(wake2, "expected overflow task t-rat003 on turn 2")
      assert.match(wake2.text, /t-rat003/)
      assert.doesNotMatch(wake2.text, /t-rat001/)

      // 4. Service restart preserves nudgedWakeUps so turn 3 stays silent for all 3 already-nudged tasks.
      await service.close()
      service = await start()
      await post("/state", {
        program: "rattorney",
        scope: "machine",
        namespace: DEFERRED_WAKEUPS_STATE_NAMESPACE,
        value: snapshot,
      })
      const turn3 = (await post("/event", {
        program: "antigravity",
        session: "ses-rat",
        moments: ["prompt"],
        overrides: { prompt: "continue rattorney work" },
      })) as ServiceEventAnswer
      assert.equal(turn3.deliveries.some((d) => d.id === DEFERRED_WAKEUP_RULE_ID), false)

      // 5. Observe-only post-tool hook (Antigravity) remembers matching command without speaking,
      //    then surfaces t-cmd001 on the next speakable prompt.
      const obsTool = (await post("/event", {
        program: "antigravity",
        session: "ses-rat",
        moments: ["post-tool"],
        observeOnly: true,
        overrides: { tool: "bash", command: "deploy-prod --dry-run" },
      })) as ServiceEventAnswer
      assert.deepEqual(obsTool.deliveries, [])

      const turn4 = (await post("/event", {
        program: "antigravity",
        session: "ses-rat",
        moments: ["prompt"],
        overrides: { prompt: "what happened?" },
      })) as ServiceEventAnswer
      const wake4 = turn4.deliveries.find((d) => d.id === DEFERRED_WAKEUP_RULE_ID)
      assert.ok(wake4, "expected command-cued task deferred from observe-only post-tool")
      assert.match(wake4.text, /t-cmd001/)
      assert.match(wake4.text, /command "deploy-prod"/)

      // 6. Speakable post-tool hook (OpenCode / Claude Code) surfaces immediately on tool.after.
      const speakableTool = (await post("/event", {
        program: "opencode",
        session: "ses-oc",
        moments: ["post-tool"],
        overrides: { tool: "bash", command: "deploy-prod --apply" },
      })) as ServiceEventAnswer
      assert.ok(speakableTool.deliveries.some((d) => d.id === DEFERRED_WAKEUP_RULE_ID && /t-cmd001/.test(d.text)))
    } finally {
      await service.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("stays silent when rattorney is disabled in cmoniq-tools.json or tasks feature is off", async () => {
    for (const [rattorneyEnabled, tasksEnabled] of [
      [false, true],
      [true, false],
    ] as const) {
      const dir = mkdtempSync(join(tmpdir(), "rizz-wakeup-disabled-"))
      const env = setupHarness(dir, rattorneyEnabled, tasksEnabled)
      const service = await startRizzstructionsService({ configDir: dir, announce: false, env })
      try {
        await fetch(`${service.url}/state`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            program: "rattorney",
            scope: "machine",
            namespace: DEFERRED_WAKEUPS_STATE_NAMESPACE,
            value: makeSnapshot([makeTask({ wakeUp: { cue: { keywords: ["hello"] } } })]),
          }),
        })
        const ans = (await (
          await fetch(`${service.url}/event`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              program: "codex",
              session: "ses-disabled",
              moments: ["prompt"],
              overrides: { prompt: "hello world" },
            }),
          })
        ).json()) as ServiceEventAnswer
        assert.equal(ans.deliveries.some((d) => d.id === DEFERRED_WAKEUP_RULE_ID), false)
      } finally {
        await service.close()
        rmSync(dir, { recursive: true, force: true })
      }
    }
  })
})
