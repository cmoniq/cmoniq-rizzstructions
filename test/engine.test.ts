import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import {
  PromptFormValidationError,
  RizzstructionsEngine,
  ServiceSessions,
  compileTargetInstructions,
  createResponseOpeningInstruction,
  renderResponseOpening,
  resolvePromptForms,
  selectPromptForm,
  validatePromptForms,
  type DeliverySink,
  type ContractOpeningSnapshot,
  type TargetRegistry,
  type TargetSessionSnapshot,
} from "../src/index.js"
import { compileRulePrompts } from "../src/targets/rules.js"
/**
 * Proves TST-RIZ-001, TST-RIZ-020, TST-RIZ-048 — the system requirements whose proof this suite carries.
 */

/** Collects what the engine writes into the transcript of a session. */
function transcriptSink(): { sink: DeliverySink; texts: string[] } {
  const texts: string[] = []
  return { sink: { pushTranscript: (text) => void texts.push(text) }, texts }
}

test("a prompt speaks its full form once, and time alone brings no form of it again", async () => {
  const engine = new RizzstructionsEngine()
  const { sink, texts } = transcriptSink()

  engine.register({
    id: "reminder",
    owner: "test",
    label: "reminder",
    on: "prompt",
    priority: "normal",
    forms: {
      full: "FULL REMINDER BODY LONGER THAN ONE STEP",
      brief: "BRIEF",
      nudge: "NUDGE",
    },
  })

  // The first step activates the prompt: it speaks its full form.
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(texts, ["FULL REMINDER BODY LONGER THAN ONE STEP"])

  // The context holds the text now: neither a step nor a new message brings any form of it.
  texts.length = 0
  for (let step = 0; step < 40; step += 1) {
    engine.noteUserPrompt("s1")
    await engine.evaluate("s1", "prompt", {}, sink)
  }
  assert.deepEqual(texts, [])
})

test("a triggered prompt stays quiet until its trigger matches and speaks its full form then", async () => {
  const engine = new RizzstructionsEngine()
  const { sink, texts } = transcriptSink()

  engine.register({
    id: "cleanup",
    owner: "test",
    label: "cleanup",
    on: "prompt",
    priority: "high",
    trigger: {
      when: { promptMatches: "scratch" },
      followUpAction: "Remove the scratch files you created.",
    },
    forms: { full: "CLEAN UP NOW", brief: "Clean up scratch files.", nudge: "Clean up scratch." },
  })

  // Without the trigger the prompt says nothing at all.
  await engine.evaluate("s1", "prompt", { text: "hello" }, sink)
  assert.deepEqual(texts, [])

  // The trigger matches: the prompt speaks its full form.
  await engine.evaluate("s1", "prompt", { text: "clean up the scratch" }, sink)
  assert.deepEqual(texts, ["CLEAN UP NOW"])
})

test("an until window closes the prompt for good and the closing is announced in the transcript", async () => {
  const engine = new RizzstructionsEngine()
  const { sink, texts } = transcriptSink()

  engine.register({
    id: "turn-scoped",
    owner: "test",
    label: "turn scoped",
    on: "prompt",
    priority: "high",
    until: "turn-end",
    forms: { full: "ONLY THIS TURN", brief: "Only this turn.", nudge: "This turn." },
  })

  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(texts, ["ONLY THIS TURN"])

  // The next turn closes the window: the prompt leaves and the transcript says so.
  texts.length = 0
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(texts.length, 1)
  assert.match(texts[0], /\[terraform\]/)
  assert.match(texts[0], /turn scoped/)
  assert.equal(
    engine.getTrace("s1").some((t) => t.ruleId === "turn-scoped" && t.action === "withdrawn"),
    true,
  )

  // A prompt whose window is over does not come back.
  texts.length = 0
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(texts, [])
})

test("the closing of one prompt can open another one in the same moment", async () => {
  const engine = new RizzstructionsEngine()
  const { sink, texts } = transcriptSink()

  engine.register({
    id: "old",
    owner: "test",
    label: "old",
    on: "prompt",
    priority: "high",
    until: { promptMatches: "ready" },
    forms: { full: "OLD WINDOW", brief: "Old window.", nudge: "Old." },
  })
  engine.register({
    id: "new",
    owner: "test",
    label: "new",
    on: "prompt",
    priority: "high",
    trigger: { when: { promptMatches: "ready" }, followUpAction: "Take the new way." },
    forms: { full: "NEW WINDOW", brief: "New window.", nudge: "New." },
  })

  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", { text: "start" }, sink)
  assert.deepEqual(texts, ["OLD WINDOW"])

  // The same event closes the first window and opens the second one.
  texts.length = 0
  await engine.evaluate("s1", "prompt", { text: "ready" }, sink)
  assert.equal(texts.length, 2)
  assert.match(texts[0], /\[terraform\]/)
  assert.equal(texts[1], "NEW WINDOW")
})

test("a prompt with an environment filter stays out of a session on another machine environment", async () => {
  const engine = new RizzstructionsEngine({ env: ["linux"] })
  const { sink, texts } = transcriptSink()

  engine.register({
    id: "wsl-only",
    owner: "test",
    label: "wsl only",
    on: "prompt",
    priority: "high",
    env: ["wsl"],
    forms: { full: "WSL ONLY", brief: "WSL only.", nudge: "WSL." },
  })

  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(texts, [])
  assert.equal(
    engine.getTrace("s1").some((t) => t.reason === "env-mismatch"),
    true,
  )

  // On the machine the prompt belongs to, it speaks.
  engine.setMachineEnv(["wsl"])
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(texts, ["WSL ONLY"])
})

test("TST-RIZ-048: scopes declaring a non-matching environment stay out of the session and speak when the environment matches", async () => {
  const root = mkdtempSync(join(tmpdir(), "rizz-scope-env-"))
  try {
    const configDir = join(root, "config")
    const files: Record<string, string> = {
      "targets/wsl-handbook/AGENTS.md": "WSL HANDBOOK RULES",
      "targets/win-tool/USE.md": "WSL USAGE MANUAL RULES",
      "domains/wsl-craft/AGENTS.md": "WSL CRAFT DOMAIN RULES",
      "targets/host-box/AGENTS.md": "HOST-SPECIFIC HANDBOOK RULES",
      "targets/shared/AGENTS.md": "SHARED HANDBOOK RULES",
    }
    for (const [relative, content] of Object.entries(files)) {
      const fullPath = join(configDir, relative)
      mkdirSync(dirname(fullPath), { recursive: true })
      writeFileSync(fullPath, content, "utf8")
    }

    const registry: TargetRegistry = {
      targets: {
        "wsl-handbook": {
          description: "WSL-only project handbook.",
          env: ["wsl"],
          rules: "targets/wsl-handbook/AGENTS.md",
          rulesBrief: "WSL handbook brief.",
          rulesNudge: "WSL handbook nudge.",
          conditionalInstructions: [
            {
              id: "wsl-handbook-ci",
              label: "wsl handbook check",
              on: "prompt",
              forms: {
                full: "WSL HANDBOOK CI",
                brief: "WSL handbook CI brief.",
                nudge: "WSL handbook CI.",
              },
            },
          ],
        },
        "win-tool": {
          description: "Tool with a WSL-only usage manual.",
          scopes: {
            use: {
              env: ["wsl"],
              rules: "targets/win-tool/USE.md",
              rulesBrief: "WSL manual brief.",
              rulesNudge: "WSL manual nudge.",
              conditionalInstructions: [
                {
                  id: "wsl-use-ci",
                  label: "wsl usage manual check",
                  on: "prompt",
                  forms: {
                    full: "WSL USAGE MANUAL CI",
                    brief: "WSL manual CI brief.",
                    nudge: "WSL manual CI.",
                  },
                },
              ],
            },
          },
        },
        "host-box": {
          description: "Handbook tied to one hostname.",
          scopes: {
            develop: {
              env: ["workstation-a"],
              rules: "targets/host-box/AGENTS.md",
              rulesBrief: "Host box brief.",
              rulesNudge: "Host box nudge.",
            },
          },
        },
        shared: {
          description: "Handbook that belongs to every machine.",
          rules: "targets/shared/AGENTS.md",
          rulesBrief: "Shared brief.",
          rulesNudge: "Shared nudge.",
        },
      },
      domains: {
        "wsl-craft": {
          description: "WSL-only craft domain.",
          env: ["wsl"],
          rules: "domains/wsl-craft/AGENTS.md",
          rulesBrief: "WSL craft brief.",
          rulesNudge: "WSL craft nudge.",
          conditionalInstructions: [
            {
              id: "wsl-domain-ci",
              label: "wsl craft check",
              on: "prompt",
              forms: {
                full: "WSL CRAFT DOMAIN CI",
                brief: "WSL craft CI brief.",
                nudge: "WSL craft CI.",
              },
            },
          ],
        },
      },
    }

    const activeSnapshot: TargetSessionSnapshot = {
      handbooks: ["wsl-handbook", "host-box", "shared"],
      derived: true,
      unmatched: false,
      skills: [],
      lastPrompt: "check environment scopes",
      useTargets: [{ id: "win-tool", skills: [] }],
      activeDomains: [{ id: "wsl-craft", source: "project", skills: [] }],
    }

    const evaluateOn = async (machineEnv: readonly string[]): Promise<string[]> => {
      const engine = new RizzstructionsEngine({ env: machineEnv })
      engine.replaceOwnerRules("project-handbooks", [
        ...compileTargetInstructions(registry, "project-handbooks", machineEnv),
        ...compileRulePrompts(registry, configDir, "project-handbooks", machineEnv),
      ])
      engine.setState("s1", "target", activeSnapshot)
      const { sink, texts } = transcriptSink()
      await engine.evaluate("s1", "prompt", {}, sink)
      return texts
    }

    // On a non-matching Linux machine, every WSL-only and workstation-a scope stays out;
    // only the unfiltered shared scope speaks.
    const onOtherLinux = await evaluateOn(["linux", "workstation-b"])
    assert.deepEqual(onOtherLinux, ["SHARED HANDBOOK RULES"])

    // On a matching hostname (still Linux), host-box joins while WSL-only scopes stay out.
    const onMatchingHost = await evaluateOn(["linux", "workstation-a"])
    assert.ok(onMatchingHost.includes("SHARED HANDBOOK RULES"))
    assert.ok(onMatchingHost.includes("HOST-SPECIFIC HANDBOOK RULES"))
    assert.equal(onMatchingHost.some((text) => text.includes("WSL")), false)

    // On WSL, all three WSL-only scopes (project handbook, usage manual, craft domain) deliver
    // both their rules and their conditional instructions.
    const onWsl = await evaluateOn(["wsl", "workstation-b"])
    assert.ok(onWsl.includes("SHARED HANDBOOK RULES"))
    assert.ok(onWsl.includes("WSL HANDBOOK RULES"))
    assert.ok(onWsl.includes("WSL HANDBOOK CI"))
    assert.ok(onWsl.includes("WSL USAGE MANUAL RULES"))
    assert.ok(onWsl.includes("WSL USAGE MANUAL CI"))
    assert.ok(onWsl.includes("WSL CRAFT DOMAIN RULES"))
    assert.ok(onWsl.includes("WSL CRAFT DOMAIN CI"))
    assert.equal(onWsl.includes("HOST-SPECIFIC HANDBOOK RULES"), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("TST-RIZ-048: ServiceSessions keeps rules, conditional instructions, and skills of non-matching scopes out of the session", async () => {
  const root = mkdtempSync(join(tmpdir(), "rizz-service-scope-env-"))
  try {
    const configDir = join(root, "config")
    const files: Record<string, string> = {
      "targets/wsl-handbook/AGENTS.md": "WSL HANDBOOK BODY",
      "targets/wsl-handbook/skills/wsl-handbook-skill/SKILL.md":
        "---\nname: wsl-handbook-skill\ndescription: WSL handbook skill.\n---\nWSL HANDBOOK SKILL BODY",
      "targets/win-tool/USE.md": "WSL MANUAL BODY",
      "targets/win-tool/skills/wsl-use-skill/SKILL.md":
        "---\nname: wsl-use-skill\ndescription: WSL usage manual skill.\n---\nWSL MANUAL SKILL BODY",
      "domains/wsl-craft/AGENTS.md": "WSL DOMAIN BODY",
      "domains/wsl-craft/skills/wsl-domain-skill/SKILL.md":
        "---\nname: wsl-domain-skill\ndescription: WSL craft skill.\n---\nWSL DOMAIN SKILL BODY",
      "targets/shared/AGENTS.md": "SHARED HANDBOOK BODY",
      "targets/shared/skills/shared-skill/SKILL.md":
        "---\nname: shared-skill\ndescription: Shared skill.\n---\nSHARED SKILL BODY",
    }
    for (const [relative, content] of Object.entries(files)) {
      const fullPath = join(configDir, relative)
      mkdirSync(dirname(fullPath), { recursive: true })
      writeFileSync(fullPath, content, "utf8")
    }

    const registry: TargetRegistry = {
      skills: {
        "wsl-handbook-skill": { brief: "WSL handbook skill brief.", nudge: "WSL handbook skill." },
        "wsl-use-skill": { brief: "WSL manual skill brief.", nudge: "WSL manual skill." },
        "wsl-domain-skill": { brief: "WSL domain skill brief.", nudge: "WSL domain skill." },
        "shared-skill": { brief: "Shared skill brief.", nudge: "Shared skill." },
      },
      targets: {
        "wsl-handbook": {
          description: "WSL-only project handbook.",
          env: ["wsl"],
          rules: "targets/wsl-handbook/AGENTS.md",
          rulesBrief: "WSL handbook brief.",
          rulesNudge: "WSL handbook nudge.",
          skills: ["wsl-handbook-skill"],
          conditionalInstructions: [
            {
              id: "wsl-handbook-ci",
              label: "wsl handbook check",
              on: "prompt",
              forms: { full: "WSL HANDBOOK CI", brief: "WSL CI.", nudge: "WSL CI." },
            },
          ],
        },
        "win-tool": {
          description: "Tool with WSL-only usage manual.",
          scopes: {
            use: {
              env: ["wsl"],
              rules: "targets/win-tool/USE.md",
              rulesBrief: "WSL manual brief.",
              rulesNudge: "WSL manual nudge.",
              skills: ["wsl-use-skill"],
              conditionalInstructions: [
                {
                  id: "wsl-use-ci",
                  label: "wsl manual check",
                  on: "prompt",
                  forms: { full: "WSL MANUAL CI", brief: "WSL manual CI.", nudge: "WSL manual CI." },
                },
              ],
            },
          },
        },
        shared: {
          description: "Unfiltered shared handbook.",
          rules: "targets/shared/AGENTS.md",
          rulesBrief: "Shared brief.",
          rulesNudge: "Shared nudge.",
          skills: ["shared-skill"],
        },
      },
      domains: {
        "wsl-craft": {
          description: "WSL-only craft domain.",
          env: ["wsl"],
          rules: "domains/wsl-craft/AGENTS.md",
          rulesBrief: "WSL domain brief.",
          rulesNudge: "WSL domain nudge.",
          skills: ["wsl-domain-skill"],
          conditionalInstructions: [
            {
              id: "wsl-domain-ci",
              label: "wsl domain check",
              on: "prompt",
              forms: { full: "WSL DOMAIN CI", brief: "WSL domain CI.", nudge: "WSL domain CI." },
            },
          ],
        },
      },
    }
    writeFileSync(join(configDir, "targets.json"), JSON.stringify(registry, null, 2), "utf8")

    const machineDir = join(root, "machine")
    const isolatedEnv: NodeJS.ProcessEnv = {
      ...process.env,
      XDG_CONFIG_HOME: join(machineDir, "config"),
      XDG_STATE_HOME: join(machineDir, "state"),
      CMONIQ_TOOLS_FILE: join(machineDir, "config", "cmoniq", "cmoniq-tools.json"),
      RIZZSTRUCTIONS_CONFIG_DIR: configDir,
    }

    const activeSnapshot: TargetSessionSnapshot = {
      handbooks: ["wsl-handbook", "shared"],
      derived: true,
      unmatched: false,
      skills: [],
      lastPrompt: "work with scopes",
      useTargets: [{ id: "win-tool", skills: [] }],
      activeDomains: [{ id: "wsl-craft", source: "project", skills: [] }],
    }

    const runSession = async (machineEnv: readonly string[]) => {
      const sessions = new ServiceSessions({ configDir, env: isolatedEnv, machineEnv })
      sessions.publish({ program: "opencode", session: "s1", namespace: "target", value: activeSnapshot })
      const answer = await sessions.evaluate({ program: "opencode", session: "s1", moments: ["prompt"] })
      assert.equal(answer.ok, true)
      return answer.ok ? answer.deliveries.map((d) => d.text).join("\n") : ""
    }

    const linuxOutput = await runSession(["linux", "workstation-b"])
    assert.match(linuxOutput, /SHARED HANDBOOK BODY/)
    assert.match(linuxOutput, /SHARED SKILL BODY/)
    assert.doesNotMatch(linuxOutput, /WSL HANDBOOK/)
    assert.doesNotMatch(linuxOutput, /WSL MANUAL/)
    assert.doesNotMatch(linuxOutput, /WSL DOMAIN/)

    const wslOutput = await runSession(["wsl", "workstation-b"])
    assert.match(wslOutput, /SHARED HANDBOOK BODY/)
    assert.match(wslOutput, /SHARED SKILL BODY/)
    assert.match(wslOutput, /WSL HANDBOOK BODY/)
    assert.match(wslOutput, /WSL HANDBOOK CI/)
    assert.match(wslOutput, /WSL HANDBOOK SKILL BODY/)
    assert.match(wslOutput, /WSL MANUAL BODY/)
    assert.match(wslOutput, /WSL MANUAL CI/)
    assert.match(wslOutput, /WSL MANUAL SKILL BODY/)
    assert.match(wslOutput, /WSL DOMAIN BODY/)
    assert.match(wslOutput, /WSL DOMAIN CI/)
    assert.match(wslOutput, /WSL DOMAIN SKILL BODY/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("priority ordering and the replacement of the rules of an owner", async () => {
  // The service compiles the rules of every owner and hands them to an engine: the rules of
  // an owner are replaced as a whole, so that a rule that is gone does not speak any more.
  const engine = new RizzstructionsEngine()

  engine.replaceOwnerRules("plugin-x", [
    { id: "high", owner: "plugin-x", label: "high", on: "prompt", priority: "critical", forms: { full: "SECOND", brief: "Second.", nudge: "2nd" } },
    { id: "low", owner: "plugin-x", label: "low", on: "prompt", priority: "low", forms: { full: "FIRST", brief: "First.", nudge: "1st" } },
  ])

  const { sink, texts } = transcriptSink()
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(texts, ["SECOND", "FIRST"])

  // The rules of the owner are replaced as a whole: the stale ones do not speak any more.
  engine.replaceOwnerRules("plugin-x", [
    { id: "only", owner: "plugin-x", label: "only", on: "prompt", forms: { full: "NEW", brief: "New.", nudge: "New" } },
  ])
  texts.length = 0
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(texts, ["NEW"])
})

test("response-opening conditional instruction is silent during working, fires on validated/question with meanings only (no IDs)", async () => {
  const engine = new RizzstructionsEngine()
  engine.register(createResponseOpeningInstruction())

  const { sink, texts } = transcriptSink()

  // Working phase -> ZERO injection
  const workingSnap: ContractOpeningSnapshot = {
    phase: "working",
    isChatOnly: false,
    requests: [{ meaning: "Pin static WSL resolver", outcome: "in progress", thread: [] }],
    settled: [],
  }
  engine.setState("s1", "contract", workingSnap)
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(texts.length, 0)

  // Validated + question + settled -> fires right before reply with meaning-only opening & clarifying question enforcement
  const readySnap: ContractOpeningSnapshot = {
    phase: "validated",
    isChatOnly: false,
    requests: [
      {
        meaning: "Pin static WSL resolver",
        outcome: "completed",
        thread: ["Diagnose WSL DNS stalls", "Pin static WSL resolver"],
        evidence: "wsl_dns_check.sh 3/3 passed",
      },
      {
        meaning: "Run flaky integration suite",
        outcome: "judgement needed",
        thread: [],
        evidence: "2/3 passed, timeout on db fixture",
      },
      {
        meaning: "Add retry cap to sync script",
        outcome: "needs clarification",
        thread: [],
        questions: ["Should sync fail fast or warn after retries exhaust?"],
      },
    ],
    settled: [
      { meaning: "Diagnose WSL DNS stalls", kind: "superseded", commitUnlocked: false },
      { meaning: "Clean up legacy hooks", kind: "accepted", commitUnlocked: true },
    ],
  }
  engine.setState("s1", "contract", readySnap)
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(texts.length, 1)

  const text = texts[0]
  assert.match(text, /\*\*Requests in this message\*\*/)
  assert.match(text, /- \*\*Pin static WSL resolver\*\* · `completed` \*\(continues: Diagnose WSL DNS stalls → Pin static WSL resolver\)\*/)
  assert.match(text, /- \*\*Run flaky integration suite\*\* · `judgement needed`/)
  assert.match(text, /- \*\*Add retry cap to sync script\*\* · `needs clarification`/)
  assert.match(text, /\*Settled from earlier:\* \*\*Diagnose WSL DNS stalls\*\* \(superseded\) · \*\*Clean up legacy hooks\*\* \(accepted, commit unlocked\)/)
  assert.match(text, /MUST ask the clarifying question\(s\)/)
  assert.match(text, /Should sync fail fast or warn after retries exhaust\?/)
  assert.match(text, /ask for the user's judgement/)
  assert.match(text, /concise `tl;dr`/)
  assert.match(text, /Option \| Proposed action \| Confidence \| Reason \| Use if/)
  assert.match(text, /confidence level and concise reason on every proposal/)
  assert.match(text, /1A, 2B/)
  assert.match(text, /ACTION REQUIRED — do not close yet/)
  // The conditional instruction carries the scope of the reply: the work of other sessions that does not bear
  // on the work of this session stays out of it.
  assert.match(text, /only when that work is directly related to, and important for, the work of the session at hand/)

  // Clean completed turn (no judgement, no clarification, no uncommitted paths) -> offers Layer 2 escalation
  const cleanSnap: ContractOpeningSnapshot = {
    phase: "validated",
    isChatOnly: false,
    requests: [{ meaning: "Verify config", outcome: "completed", thread: [], evidence: "passed" }],
    settled: [],
  }
  engine.setState("s1", "contract", cleanSnap)
  texts.length = 0
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(texts.length, 1)
  assert.match(texts[0], /CLEAN — safe to close session/)
  assert.match(texts[0], /escalate to `ACTION REQUIRED/)

  // After response sent (phase -> reported) -> silent again
  engine.setState("s1", "contract", { ...readySnap, phase: "reported" })
  texts.length = 0
  engine.noteUserPrompt("s1")
  await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(texts.length, 0)
})

test("SRQ-RIZ-020 / SRQ-RIZ-037: response-opening caps modified paths once at 20 compact labels and does not force ACTION REQUIRED on accumulated session paths", () => {
  // 1. Clean completed turn with accumulated session paths allows CLEAN while reminding to verify uncommitted changes
  const singlePathText = renderResponseOpening({
    phase: "validated",
    isChatOnly: false,
    requests: [{ meaning: "Land the fix", outcome: "completed", thread: [], evidence: "suite green" }],
    paths: ["src/app.ts"],
    settled: [],
  })
  assert.ok(singlePathText)
  assert.match(singlePathText, /CLEAN — safe to close session/)
  assert.doesNotMatch(singlePathText, /\*\*MUST\*\* mark this reply `ACTION REQUIRED/)
  assert.match(singlePathText, /Files modified in this session[^\n]*src\/app\.ts/)
  assert.equal(singlePathText.match(/src\/app\.ts/g)?.length, 1, "modified path must appear once, not duplicated")

  // 2. Boundary: exactly 20 paths lists all 20 with no overflow suffix; 21 paths shows 20 of 21 + (+1 more)
  const twentyPaths = Array.from({ length: 20 }, (_, i) => `src/file-${i + 1}.ts`)
  const atCap = renderResponseOpening({
    phase: "validated",
    isChatOnly: false,
    requests: [{ meaning: "Refactor modules", outcome: "completed", thread: [] }],
    paths: twentyPaths,
    settled: [],
  })!
  assert.match(atCap, /src\/file-20\.ts/)
  assert.doesNotMatch(atCap, /\(\+\d+ more\)/)

  const twentyOnePaths = [...twentyPaths, "src/file-21.ts"]
  const overCap = renderResponseOpening({
    phase: "validated",
    isChatOnly: false,
    requests: [{ meaning: "Refactor modules", outcome: "completed", thread: [] }],
    paths: twentyOnePaths,
    settled: [],
  })!
  assert.match(overCap, /showing 20 of 21/)
  assert.match(overCap, /\(\+1 more\)/)
  assert.doesNotMatch(overCap, /src\/file-21\.ts/)

  // 3. Large 200-file session with long worktree paths stays well under the 7,500-byte prompt budget
  const longPaths = Array.from(
    { length: 200 },
    (_, i) => `.worktrees/de59e91b-dbba-49d6-b0b9-db3500fb79cf/08_devOps_projects/rizzstructions/src/module-${i}.ts`,
  )
  const hugeText = renderResponseOpening({
    phase: "validated",
    isChatOnly: false,
    requests: [{ meaning: "Run wide sweep", outcome: "completed", thread: [] }],
    paths: longPaths,
    settled: [],
  })!
  assert.match(hugeText, /showing 20 of 200/)
  assert.match(hugeText, /\(\+180 more\)/)
  assert.match(hugeText, /…\/rizzstructions\/src\/module-0\.ts/)
  assert.doesNotMatch(hugeText, /module-20\.ts/)
  assert.ok(
    Buffer.byteLength(hugeText, "utf8") < 4_000,
    `expected capped response-opening well under 7,500B prompt room, got ${Buffer.byteLength(hugeText, "utf8")}B`,
  )

  // 4. Hard Layer-1 blocker still fires for judgement-needed / clarification without repeating paths in reasons
  const blockedText = renderResponseOpening({
    phase: "question",
    isChatOnly: false,
    requests: [{ meaning: "Pick retry cap", outcome: "needs clarification", thread: [], questions: ["Keep 3 retries?"] }],
    paths: ["src/retry.ts"],
    settled: [],
  })!
  assert.match(blockedText, /\*\*MUST\*\* mark this reply `ACTION REQUIRED — do not close yet`/)
  assert.equal(blockedText.match(/src\/retry\.ts/g)?.length, 1, "path must still appear once even when Layer-1 blocker is active")
})

test("SRQ-RIZ-044: missing forms or unknown form requests fail loudly with no silent fallback", async () => {
  // Missing full, brief, or nudge reports exact missing forms loudly.
  assert.deepEqual(validatePromptForms({ full: "a", brief: "b", nudge: "c" }), [])
  assert.deepEqual(validatePromptForms({ brief: "b", nudge: "c" }), ["full"])
  assert.deepEqual(validatePromptForms({ full: "a", nudge: "c" }), ["brief"])
  assert.deepEqual(validatePromptForms({ full: "a", brief: "b" }), ["nudge"])
  assert.deepEqual(validatePromptForms({ full: "a", brief: "   ", nudge: "" }), ["brief", "nudge"])

  assert.throws(
    () => resolvePromptForms({ full: "only full" }, "test-prompt"),
    (err: unknown) => err instanceof PromptFormValidationError && /test-prompt/.test(err.message) && /brief, nudge/.test(err.message),
  )

  // Requesting an unknown form throws loudly instead of returning undefined or falling back.
  assert.throws(
    () => selectPromptForm({ full: "F", brief: "B", nudge: "N" }, "summary", "test-prompt"),
    (err: unknown) => err instanceof PromptFormValidationError && /Unknown prompt form "summary"/.test(err.message),
  )

  // Registering a static prompt without all three forms throws loudly at registration time.
  const engine = new RizzstructionsEngine()
  assert.throws(
    () => engine.register({ id: "incomplete-static", owner: "test", label: "incomplete", on: "prompt", forms: { full: "only full" } as any }),
    PromptFormValidationError,
  )

  // A dynamic render() returning incomplete forms is refused on evaluation too: the trace names the
  // prompt and the form it lacks, nothing of it is delivered, and the other prompts still speak.
  engine.register({
    id: "incomplete-dynamic",
    owner: "test",
    label: "incomplete dynamic",
    on: "prompt",
    render: () => ({ forms: { full: "only full", brief: "only brief" } as any }),
  })
  engine.register({ id: "complete", owner: "test", label: "complete", on: "prompt", forms: { full: "F", brief: "B", nudge: "N" } })
  const { sink, texts } = transcriptSink()
  const delivered = await engine.evaluate("s1", "prompt", {}, sink)
  assert.deepEqual(delivered.map(({ ruleId }) => ruleId), ["complete"])
  assert.deepEqual(texts, ["F"])
  const refusal = engine.getTrace("s1").find(({ ruleId }) => ruleId === "incomplete-dynamic")
  assert.equal(refusal?.action, "error")
  assert.match(refusal?.reason ?? "", /"incomplete-dynamic" is missing required form\(s\): nudge/)
})

test("a `when` that throws leaves out its own prompt only, and its open window stays open", async () => {
  const engine = new RizzstructionsEngine()
  const { sink, texts } = transcriptSink()
  let stateIsReadable = true
  engine.register({
    id: "reads-state",
    owner: "test",
    label: "reads state",
    on: "prompt",
    when: () => {
      if (!stateIsReadable) throw new Error("state not readable")
      return true
    },
    forms: { full: "STATE FULL", brief: "STATE BRIEF", nudge: "STATE NUDGE" },
  })
  engine.register({ id: "healthy", owner: "test", label: "healthy", on: "prompt", trigger: { when: { promptMatches: "go" }, followUpAction: "go on" }, forms: { full: "HEALTHY FULL", brief: "HEALTHY BRIEF", nudge: "HEALTHY NUDGE" } })

  // The window of the prompt opens while its state is readable.
  await engine.evaluate("s1", "prompt", { text: "wait" }, sink)
  assert.deepEqual(texts, ["STATE FULL"])

  // The state cannot be read: the evaluation resolves, and the other prompt of the event speaks.
  stateIsReadable = false
  const delivered = await engine.evaluate("s1", "prompt", { text: "go" }, sink)
  assert.deepEqual(delivered.map(({ ruleId }) => ruleId), ["healthy"])
  assert.deepEqual(texts, ["STATE FULL", "HEALTHY FULL"])
  const failure = engine.getTrace("s1").filter(({ ruleId }) => ruleId === "reads-state").at(-1)
  assert.equal(failure?.action, "error")
  assert.equal(failure?.reason, "state not readable")

  // The window that was open stays open: nothing withdrew the prompt, and it does not speak in full again.
  stateIsReadable = true
  await engine.evaluate("s1", "prompt", { text: "wait" }, sink)
  assert.equal(engine.getTrace("s1").some(({ ruleId, action }) => ruleId === "reads-state" && action === "withdrawn"), false)
  assert.equal(texts.filter((text) => text === "STATE FULL").length, 1)
})
