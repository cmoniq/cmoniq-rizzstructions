import test from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { Rizzplay } from "@cmoniq/cmoniq-rizzler"
import {
  compileServiceRules,
  RizzstructionsEngine,
  sectionKindOf,
  ServiceSessions,
  startRizzstructionsService,
  type TargetRegistry,
} from "../src/index.js"
import { compileRizzplayPrompts } from "../src/rizzplays/prompts.js"
import { RuleCache } from "../src/service/rule-cache.js"
import { compileRuntimeCatalogue } from "../src/service/runtime-catalogue.js"
import { compileRegistrySkillCatalogue } from "../src/skills/registry-skill-catalogue.js"
import { resolveCatalogueSessionSkills } from "../src/skills/session.js"
import { machine, pushEntry, writeFailingPushModule, writeRegistry } from "./rizzplays-test-machine.js"
import {
  BASELINE_IDS,
  materializeBaselineWorkspace,
  SANITIZED_HOST,
} from "./fixtures/baseline-playbook-fixture.js"
import {
  createBaselineServiceSessions,
  startBaselineServiceHarness,
} from "./fixtures/baseline-runtime-fixture.js"
import { assertOrderedDeliveries, extractOrderedContextSections } from "./fixtures/baseline-order-assertions.js"

/**
 * Verification suite for t-ca78bf ("Compile playbook and rizzplay content into one runtime catalogue").
 *
 * Proves:
 * 1. All 8 content sources normalize into one runtime catalogue preserving wire IDs, owners,
 *    file references, check metadata, per-IDE surfaces, and distinct semantic lifetimes without
 *    duplicate delivery.
 * 2. Equivalent registry and governed rizzplay skills normalize to equivalent runtime behaviour;
 *    multi-scope skills select once; two tools sharing a local id stay completely independent.
 * 3. Focus vs general selection, called manuals, nested scopes, environment exclusions, disabled
 *    tools, and conditional triggers (including command output and request text).
 * 4. Invalid forms, missing bodies, lazy body reads, a broken deck alongside a good one, live
 *    wording updates, and cross-session isolation on RuleCache refresh.
 * 5. Packaged public import check confirming zero internal catalogue types leak into the public
 *    API and unmodified valid playbooks/rizzplays work cleanly.
 */

function writeCustomDeck(
  dir: string,
  tool: string,
  options: {
    readonly localId: string
    readonly body: string
    readonly trigger: Record<string, unknown>
    readonly surfaceCondition?: "cli" | "tools"
    readonly followUpCheck?: Record<string, unknown>
    readonly situationCheck?: Record<string, unknown>
  },
): void {
  mkdirSync(join(dir, "slices"), { recursive: true })
  mkdirSync(join(dir, "files"), { recursive: true })
  writeFileSync(join(dir, "slices", "skill.md"), `${options.body}\n`, "utf8")
  writeFileSync(join(dir, "files", "rem.md"), `Reminder body of ${tool}:${options.localId}.\n`, "utf8")
  const skill: Record<string, unknown> = {
    id: options.localId,
    license: "FSL-1.1-ALv2",
    title: `Skill ${tool} ${options.localId}`,
    description: { base: `Skill ${options.localId} for ${tool}.` },
    rizzplay: {
      priority: "normal",
      forms: { brief: `${tool} brief.`, nudge: `${tool} nudge.` },
      triggers: [options.trigger],
      ...(options.followUpCheck ? { followUpCheck: options.followUpCheck } : {}),
      ...(options.situationCheck ? { situationCheck: options.situationCheck } : {}),
    },
    sections: [{ id: "main", heading: "Main", slices: [{ file: "slices/skill.md" }] }],
  }
  if (options.surfaceCondition) {
    skill["when"] = { eq: { path: "target.surface", value: options.surfaceCondition } }
  }
  const deck = {
    schemaVersion: 1,
    tool,
    version: "1.0.0",
    skills: [skill],
    reminders: [
      {
        id: options.localId,
        title: `Reminder ${tool} ${options.localId}`,
        situation: `you run ${tool}`,
        triggers: [options.trigger],
        forms: { fullFile: "files/rem.md", brief: `${tool} rem brief.`, nudge: `${tool} rem nudge.` },
      },
    ],
    conditionalInstructions: [
      {
        id: options.localId,
        label: `Instruction ${tool} ${options.localId}`,
        on: ["tool.after"],
        trigger: { when: options.trigger, followUpAction: `Follow ${tool} check.` },
        until: "step-end",
        forms: { fullFile: "files/rem.md", brief: `${tool} ci brief.`, nudge: `${tool} ci nudge.` },
      },
    ],
  }
  writeFileSync(join(dir, "rizzdeck.json"), `${JSON.stringify(deck, null, 2)}\n`, "utf8")
}

test("t-ca78bf (Check 1): all eight content sources compile into one catalogue distinguishing lifetime from content source with stable metadata", async () => {
  const workspace = materializeBaselineWorkspace({ hasRattorney: true })
  try {
    // Enrich one reminder, one instruction, and one skill with followUpCheck + situationCheck metadata.
    const registry = JSON.parse(readFileSync(join(workspace.playbookDir, "targets.json"), "utf8")) as TargetRegistry
    const withChecks: TargetRegistry = {
      ...registry,
      skills: {
        ...registry.skills,
        [BASELINE_IDS.registrySkill]: {
          ...registry.skills![BASELINE_IDS.registrySkill]!,
          followUpCheck: { commandMatches: "\\bdeployctl\\s+verify\\b" },
          situationCheck: { commandMatches: "\\bdeployctl\\b" },
        },
      },
      general: {
        ...registry.general,
        reminders: (registry.general?.reminders ?? []).map((r) =>
          r.id === BASELINE_IDS.reminder ? { ...r, followUpCheck: { tools: ["bash"] } } : r,
        ),
      },
    }
    workspace.rewritePlaybook("targets.json", `${JSON.stringify(withChecks, null, 2)}\n`)

    const catalogue = await compileRuntimeCatalogue({
      registry: withChecks,
      configDir: workspace.playbookDir,
      machineEnv: SANITIZED_HOST.linuxEnv,
      env: workspace.env,
      program: "claude-code",
    })

    // 1. Handbooks, manuals, domains -> playbook + while-eligible + file reference
    const handbook = catalogue.byId.get(BASELINE_IDS.handbookRule)
    assert.equal(handbook?.contentSource, "playbook")
    assert.equal(handbook?.kind, "handbook")
    assert.equal(handbook?.lifetime, "while-eligible")
    assert.equal(handbook?.owner, "project-handbooks")
    assert.ok(handbook?.source?.endsWith(`targets/${BASELINE_IDS.handbook}/AGENTS.md`))

    const manual = catalogue.byId.get(BASELINE_IDS.usageManualRule)
    assert.equal(manual?.contentSource, "playbook")
    assert.equal(manual?.kind, "manual")
    assert.equal(manual?.lifetime, "while-eligible")

    const domain = catalogue.byId.get(BASELINE_IDS.domainRule)
    assert.equal(domain?.contentSource, "playbook")
    assert.equal(domain?.kind, "domain")
    assert.equal(domain?.lifetime, "while-eligible")

    // 2. Reminders -> always-on vs sticky-reminder + preserved followUpCheck
    const alwaysRem = catalogue.byId.get(BASELINE_IDS.reminderRule)
    assert.equal(alwaysRem?.contentSource, "playbook")
    assert.equal(alwaysRem?.lifetime, "always-on")
    assert.deepEqual(alwaysRem?.followUpCheck, { tools: ["bash"] })

    const waitingRem = catalogue.byId.get(BASELINE_IDS.waitingReminderRule)
    assert.equal(waitingRem?.contentSource, "playbook")
    assert.equal(waitingRem?.lifetime, "sticky-reminder")

    // 3. Conditional instructions -> momentary
    const momentary = catalogue.byId.get(BASELINE_IDS.momentaryRule)
    assert.equal(momentary?.contentSource, "playbook")
    assert.equal(momentary?.kind, "instruction")
    assert.equal(momentary?.lifetime, "momentary")

    // 4. Registry skill vs equivalent governed rizzplay skill -> SAME semantic lifetime, DIFFERENT content source, stable wire IDs
    const regSkill = catalogue.byId.get(BASELINE_IDS.registrySkillOrigin)
    const rizzSkill = catalogue.byId.get(BASELINE_IDS.governedSkillRule)
    assert.equal(regSkill?.contentSource, "playbook")
    assert.equal(regSkill?.kind, "skill")
    assert.equal(regSkill?.lifetime, "idle-prunable-skill")
    assert.equal(regSkill?.wireId, BASELINE_IDS.registrySkillDelivery)
    assert.equal(regSkill?.deliveryPath, "engine")
    assert.deepEqual(regSkill?.followUpCheck, { commandMatches: "\\bdeployctl\\s+verify\\b" })
    assert.deepEqual(regSkill?.situationCheck, { commandMatches: "\\bdeployctl\\b" })
    assert.equal(catalogue.byOwner.has("skills"), true, "registry skills run through the unified engine under owner 'skills'")

    assert.equal(rizzSkill?.contentSource, "rizzplay")
    assert.equal(rizzSkill?.kind, "skill")
    assert.equal(rizzSkill?.lifetime, "idle-prunable-skill")
    assert.equal(rizzSkill?.wireId, BASELINE_IDS.governedSkillRule)
    assert.equal(rizzSkill?.owner, BASELINE_IDS.governedTool)
    assert.equal(rizzSkill?.governedBy, BASELINE_IDS.governedTool)
    assert.equal(rizzSkill?.surface, "cli")
    assert.ok(rizzSkill?.source?.endsWith(".json"))
    assert.equal(sectionKindOf(regSkill!.wireId), "rizzstructions.skill")
    assert.equal(sectionKindOf(rizzSkill!.wireId), "rizzstructions.skill")

    // 5. Built-in renderers -> builtin + explicit semantic lifetime
    const preserve = catalogue.byId.get("compaction-preservation")
    assert.equal(preserve?.contentSource, "builtin")
    assert.equal(preserve?.lifetime, "compaction-directive")
    assert.equal(catalogue.byId.has("deferred-wakeup"), false, "retired deferred-wakeup is no longer built-in")
    assert.equal(catalogue.byId.has("accountability-card"), false, "retired accountability-card is no longer built-in")
    assert.equal(catalogue.byId.has("request-reading"), false, "retired request-reading is no longer built-in")
  } finally {
    workspace.cleanup()
  }
})

test("t-ca78bf (Check 1): multiple scopes naming one skill select and deliver it once; two tools sharing a local id remain independent", async () => {
  const { env, dir } = machine()
  const home = join(dir, "home")
  const playbook = join(dir, "playbook")
  mkdirSync(home, { recursive: true })
  mkdirSync(join(playbook, "targets", "app", "skills", "shared-skill"), { recursive: true })
  mkdirSync(join(playbook, "domains", "craft", "skills", "shared-skill"), { recursive: true })

  // Same skill named across handbook develop, usage manual, and domain — must deduplicate to ONE entry and ONE delivery.
  writeFileSync(
    join(playbook, "targets", "app", "skills", "shared-skill", "SKILL.md"),
    "---\nname: shared-skill\ndescription: App copy\n---\n# Shared Skill App Body\n",
    "utf8",
  )
  writeFileSync(
    join(playbook, "domains", "craft", "skills", "shared-skill", "SKILL.md"),
    "---\nname: shared-skill\ndescription: Domain copy\n---\n# Shared Skill Domain Body\n",
    "utf8",
  )

  const registry: TargetRegistry = {
    skills: { "shared-skill": { brief: "Shared brief.", nudge: "Shared nudge." } },
    targets: {
      app: {
        description: "App target.",
        scopes: {
          develop: { skills: ["shared-skill"] },
          use: { skills: ["shared-skill"], match: { commands: ["appctl"] } },
        },
      },
    },
    domains: {
      craft: { description: "Craft domain.", skills: ["shared-skill"] },
    },
  }
  writeFileSync(join(playbook, "targets.json"), JSON.stringify(registry, null, 2), "utf8")

  // Two distinct governed tools ("alpha" and "beta") sharing the EXACT same local id "deploy-guide".
  const alphaDeck = join(dir, "decks", "alpha")
  const betaDeck = join(dir, "decks", "beta")
  writeCustomDeck(alphaDeck, "alpha", { localId: "deploy-guide", body: "Alpha deploy procedure.", trigger: { commandMatches: "\\balphactl\\b" } })
  writeCustomDeck(betaDeck, "beta", { localId: "deploy-guide", body: "Beta deploy procedure.", trigger: { commandMatches: "\\bbetactl\\b" } })

  const isolatedEnv: NodeJS.ProcessEnv = { ...env, HOME: home }
  writeRegistry(isolatedEnv, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions", enabled: true },
    alpha: { rizzdeck: alphaDeck, governedBy: "rizzstructions", enabled: true, pushFunction: pushEntry(dir, "alpha") },
    beta: { rizzdeck: betaDeck, governedBy: "rizzstructions", enabled: true, pushFunction: pushEntry(dir, "beta") },
  })

  try {
    const catalogue = await compileRuntimeCatalogue({ registry, configDir: playbook, machineEnv: SANITIZED_HOST.linuxEnv, env: isolatedEnv, program: "claude-code" })

    // Deduplicated registry skill tracks all 3 declaring scopes in canonical layer order.
    const compiledShared = catalogue.registrySkills.get("shared-skill")
    assert.ok(compiledShared)
    assert.equal(compiledShared.declaredScopes.length, 3)
    assert.deepEqual(
      compiledShared.declaredScopes.map((s) =>
        s.kind === "general" ? "general" : s.kind === "target" ? `${s.kind}:${s.owner}:${s.role}` : `${s.kind}:${s.owner}`,
      ),
      ["target:app:develop", "target:app:use", "domain:craft"],
    )

    // Both tools' colliding local ids compile as distinct catalogue entries with distinct owners & wire IDs.
    assert.ok(catalogue.byId.has("rizzplay:alpha:skill:deploy-guide"))
    assert.ok(catalogue.byId.has("rizzplay:beta:skill:deploy-guide"))
    assert.equal(catalogue.byId.get("rizzplay:alpha:skill:deploy-guide")?.owner, "alpha")
    assert.equal(catalogue.byId.get("rizzplay:beta:skill:deploy-guide")?.owner, "beta")
    assert.equal(sectionKindOf("rizzplay:alpha:skill:deploy-guide"), "rizzstructions.skill")
    assert.equal(sectionKindOf("rizzplay:alpha:reminder:deploy-guide"), "rizzstructions.reminder")

    // Live ServiceSessions: shared-skill arrives ONCE; alphactl triggers ONLY alpha, leaving beta silent.
    const sessions = new ServiceSessions({ configDir: playbook, env: isolatedEnv, machineEnv: SANITIZED_HOST.linuxEnv })
    sessions.publish({
      program: "claude-code",
      session: "s1",
      namespace: "target",
      value: {
        handbooks: ["app"],
        derived: true,
        unmatched: false,
        skills: [],
        lastPrompt: "work",
        useTargets: [{ id: "app", skills: [] }],
        activeDomains: [{ id: "craft", source: "project", skills: [] }],
      },
    })
    const alphaStep = await sessions.evaluate({
      program: "claude-code",
      session: "s1",
      moments: ["post-tool"],
      overrides: { tool: "bash", command: "alphactl run", output: "ok" },
    })
    assert.equal(alphaStep.deliveries.filter((d) => d.id.startsWith("skill:shared-skill")).length, 1, "multi-scope skill must be delivered exactly once")
    assert.match(alphaStep.deliveries.find((d) => d.id === "skill:shared-skill:full")!.text, /Shared Skill App Body/)
    assert.ok(alphaStep.deliveries.some((d) => d.id === "rizzplay:alpha:skill:deploy-guide"))
    assert.ok(alphaStep.deliveries.some((d) => d.id === "rizzplay:alpha:reminder:deploy-guide"))
    assert.ok(alphaStep.deliveries.some((d) => d.id === "rizzplay:alpha:instruction:deploy-guide"))
    assert.equal(alphaStep.deliveries.some((d) => d.id.startsWith("rizzplay:beta:")), false, "beta tool must stay independent and silent on alphactl")

    // Triggering beta fires ONLY beta; alpha stays held and silent.
    const betaStep = await sessions.evaluate({
      program: "claude-code",
      session: "s1",
      moments: ["post-tool"],
      overrides: { tool: "bash", command: "betactl run", output: "ok" },
    })
    assertOrderedDeliveries(
      betaStep.deliveries,
      [
        { id: "rizzplay:beta:instruction:deploy-guide", form: "full" },
        { id: "rizzplay:beta:skill:deploy-guide", form: "full" },
        { id: "rizzplay:beta:reminder:deploy-guide", form: "full" },
      ],
      { contextLabel: "independent second tool fires in normalized order (instruction -> skill -> reminder)" },
    )
    const betaRemSections = extractOrderedContextSections(betaStep.deliveries[2]!.text)
    assert.equal(betaRemSections[0]!.kind, "rizzstructions.reminder")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("t-ca78bf (Check 2): verifies focus vs general, called manuals, nested scopes, env exclusions, disabled tools, command output, and request text triggers", async () => {
  const workspace = materializeBaselineWorkspace({ includeDisabledTool: true })
  try {
    // Add an outputMatches trigger to BOTH registry skill and governed rizzplay skill + a general waiting skill.
    const registry = JSON.parse(readFileSync(join(workspace.playbookDir, "targets.json"), "utf8")) as TargetRegistry
    const extended: TargetRegistry = {
      ...registry,
      general: {
        ...registry.general,
        skills: ["general-out-skill"],
      },
      skills: {
        ...registry.skills,
        "general-out-skill": {
          situation: "a command reports OUTAGE_CODE_42",
          triggers: [{ outputMatches: "OUTAGE_CODE_42" }],
          brief: "General output skill brief.",
          nudge: "General output skill nudge.",
        },
      },
    }
    workspace.rewritePlaybook("targets.json", `${JSON.stringify(extended, null, 2)}\n`)
    workspace.rewritePlaybook(
      "general/skills/general-out-skill/SKILL.md",
      "---\nname: general-out-skill\ndescription: Output triggered general skill\n---\n# General Output Skill\nInspect outage code 42.\n",
    )

    // Add an outputMatches deck tool alongside beacon.
    const watchDeck = join(workspace.root, "decks", "watcher")
    writeCustomDeck(watchDeck, "watcher", {
      localId: "outage-guide",
      body: "Watcher outage code 42 playbook.",
      trigger: { outputMatches: "OUTAGE_CODE_42" },
    })
    const toolsFile = workspace.env["CMONIQ_TOOLS_FILE"]!
    const toolsDoc = JSON.parse(readFileSync(toolsFile, "utf8")) as { version: number; tools: Record<string, unknown> }
    toolsDoc.tools["watcher"] = {
      rizzdeck: watchDeck,
      governedBy: "rizzstructions",
      enabled: true,
      pushFunction: pushEntry(workspace.root, "watcher"),
    }
    writeFileSync(toolsFile, JSON.stringify(toolsDoc, null, 2), "utf8")

    const { sessions } = createBaselineServiceSessions(workspace, SANITIZED_HOST.linuxEnv)

    // 1. Unfocused general session: command output trigger fires BOTH general registry skill and governed rizzplay skill/instruction; disabled tool stays out.
    const outStep = await sessions.evaluate({
      program: "claude-code",
      session: "s-general",
      moments: ["post-tool"],
      overrides: { tool: "bash", command: "check-health", output: "ERROR: OUTAGE_CODE_42 detected", cwd: SANITIZED_HOST.cwd },
    })
    const outIds = outStep.deliveries.map((d) => d.id)
    assert.ok(outIds.includes("skill:general-out-skill:full"), "outputMatches activates general registry skill (SRQ-RIZ-073)")
    assert.ok(outIds.includes("rizzplay:watcher:skill:outage-guide"), "outputMatches activates governed rizzplay skill (SRQ-RIZ-073)")
    assert.ok(!outIds.includes(BASELINE_IDS.disabledToolSkillRule), "disabled tool stays out")

    // 2. Focused session: general waiting skill stays out when unfocused, while nested scopes + called manual + requestMatches trigger both skill sources and WSL scopes stay excluded.
    sessions.publish({
      program: "claude-code",
      session: "s-focused",
      namespace: "contract",
      value: {
        phase: "working",
        focus: { abilities: [`domain:${BASELINE_IDS.domain}`, `target:${BASELINE_IDS.wrongEnvHandbook}`, `domain:${BASELINE_IDS.wrongEnvDomain}`] },
        activeRequests: [{ meaning: "Deploy nested billing update", expectedResult: "healthy", phase: "working" }],
      },
    })
    const nestedStep = await sessions.evaluate({
      program: "claude-code",
      session: "s-focused",
      moments: ["post-tool"],
      overrides: {
        tool: "edit",
        path: `${SANITIZED_HOST.cwd}/catalog/billing/rate.ts`,
        cwd: SANITIZED_HOST.cwd,
        repo: SANITIZED_HOST.repo,
        output: "ERROR: OUTAGE_CODE_42",
      },
    })
    const focusedIds = nestedStep.deliveries.map((d) => d.id)
    assert.ok(focusedIds.includes(BASELINE_IDS.handbookRule), "repo handbook active")
    assert.ok(focusedIds.includes(BASELINE_IDS.nestedHandbookRule), "nested handbook active")
    assert.ok(focusedIds.includes(BASELINE_IDS.registrySkillDelivery), "requestMatches activates registry skill")
    assert.ok(focusedIds.includes(BASELINE_IDS.governedSkillRule), "requestMatches activates governed rizzplay skill")
    assert.ok(focusedIds.includes(BASELINE_IDS.requestOnlyMomentaryRule), "requestMatches activates momentary instruction")
    assert.ok(!focusedIds.includes("skill:general-out-skill:full"), "focus excludes unfocused general waiting skill (SRQ-RIZ-003)")
    assert.ok(!focusedIds.includes(BASELINE_IDS.wrongEnvHandbookRule), "WSL handbook excluded on Linux (SRQ-RIZ-048)")
    assert.ok(!focusedIds.includes(BASELINE_IDS.wrongEnvDomainRule), "WSL domain excluded on Linux (SRQ-RIZ-048)")

    // Called manual joins alongside nested scopes under focus.
    const manualStep = await sessions.evaluate({
      program: "claude-code",
      session: "s-focused",
      moments: ["post-tool"],
      overrides: { tool: "bash", command: "ledgerctl balance", output: "ok", cwd: SANITIZED_HOST.cwd },
    })
    assert.ok(manualStep.deliveries.some((d) => d.id === BASELINE_IDS.usageManualRule))
    assert.ok(manualStep.deliveries.some((d) => d.id === `skill:${BASELINE_IDS.usageManualSkill}:full`))
  } finally {
    workspace.cleanup()
  }
})

test("t-ca78bf (Check 3): handles invalid forms, missing bodies, broken deck alongside good deck, live wording update, and zero cross-session leakage on cache refresh", async () => {
  const { env, dir } = machine()
  const home = join(dir, "home")
  const playbook = join(dir, "playbook")
  mkdirSync(home, { recursive: true })
  mkdirSync(join(playbook, "domains", "craft", "skills", "good-skill"), { recursive: true })
  mkdirSync(join(playbook, "domains", "craft", "skills", "bad-forms-skill"), { recursive: true })
  writeFileSync(join(playbook, "domains", "craft", "AGENTS.md"), "Craft rules v1.\n", "utf8")
  writeFileSync(join(playbook, "domains", "craft", "skills", "good-skill", "SKILL.md"), "---\nname: good-skill\ndescription: Good\n---\nGood skill body v1.\n", "utf8")
  writeFileSync(join(playbook, "domains", "craft", "skills", "bad-forms-skill", "SKILL.md"), "---\nname: bad-forms-skill\ndescription: Bad\n---\nBody present.\n", "utf8")
  // missing-body-skill intentionally has NO SKILL.md on disk!

  const registry: TargetRegistry = {
    skills: {
      "good-skill": { brief: "Good brief.", nudge: "Good nudge." },
      "bad-forms-skill": { brief: "Only brief." }, // missing nudge -> refused
      "missing-body-skill": { brief: "Missing body brief.", nudge: "Missing body nudge." },
    },
    domains: {
      craft: {
        description: "Craft domain.",
        rules: "domains/craft/AGENTS.md",
        rulesBrief: "Craft brief.",
        rulesNudge: "Craft nudge.",
        skills: ["good-skill", "bad-forms-skill", "missing-body-skill"],
      },
    },
  }
  writeFileSync(join(playbook, "targets.json"), JSON.stringify(registry, null, 2), "utf8")

  // Good deck + broken deck (malformed JSON & failing push function) side by side.
  const goodDeck = join(dir, "decks", "goodtool")
  const brokenDeck = join(dir, "decks", "brokentool")
  writeCustomDeck(goodDeck, "goodtool", { localId: "live-skill", body: "Goodtool body v1.", trigger: { promptMatches: "\\blive\\b" } })
  mkdirSync(brokenDeck, { recursive: true })
  writeFileSync(join(brokenDeck, "rizzdeck.json"), "{ invalid json", "utf8")

  const isolatedEnv: NodeJS.ProcessEnv = { ...env, HOME: home }
  writeRegistry(isolatedEnv, {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions", enabled: true },
    goodtool: { rizzdeck: goodDeck, governedBy: "rizzstructions", enabled: true, pushFunction: pushEntry(dir, "goodtool") },
    brokentool: {
      rizzdeck: brokenDeck,
      governedBy: "rizzstructions",
      enabled: true,
      pushFunction: { entry: writeFailingPushModule(dir, "brokentool"), push: "pushRizzplay" },
    },
  })

  try {
    // 1. Verify lazy body reads: compiling the catalogue succeeds even with missing-body-skill and bad-forms-skill,
    //    and resolving only an inactive scope reads nothing until eligible.
    const skillCat = compileRegistrySkillCatalogue(registry, playbook)
    assert.equal(resolveCatalogueSessionSkills(skillCat, { handbooks: [], useTargets: [], domains: [] }).skills.length, 0)

    // 2. Also verify incomplete rizzplay forms refuse that rizz while valid neighbour still speaks.
    const partialRizzplay = {
      skills: [
        { id: "incomplete", title: "Incomplete", description: "Broken.", always: true, priority: "normal", triggers: [], forms: { full: "F", brief: "B" } },
        { id: "valid", title: "Valid", description: "Healthy.", always: true, priority: "normal", triggers: [], forms: { full: "Valid full.", brief: "Valid brief.", nudge: "Valid nudge." } },
      ],
      reminders: [],
      conditionalInstructions: [],
    } as unknown as Rizzplay
    const testEngine = new RizzstructionsEngine()
    for (const p of compileRizzplayPrompts(partialRizzplay, "demo")) testEngine.register(p)
    const delivered = await testEngine.evaluate("s-rp", "prompt", {}, { pushTranscript: () => {} })
    assert.deepEqual(delivered.map((d) => d.ruleId), ["rizzplay:demo:skill:valid"])
    const refusedTrace = testEngine.getTrace("s-rp").find((t) => t.ruleId === "rizzplay:demo:skill:incomplete" && t.action === "error")
    assert.ok(refusedTrace && /missing required form\(s\): nudge/.test(refusedTrace.reason ?? ""))

    // 3. RuleCache caches the post-refresh revision so consecutive unchanged calls return the
    //    same immutable RuntimeCatalogue instance without spurious recompilation.
    const cache = new RuleCache(SANITIZED_HOST.linuxEnv, isolatedEnv)
    const engineA = new RizzstructionsEngine()
    const engineB = new RizzstructionsEngine()
    const firstSnap = await cache.registerRules(engineA, registry, playbook, "claude-code")
    const secondSnap = await cache.registerRules(engineB, registry, playbook, "claude-code")
    assert.strictEqual(secondSnap, firstSnap, "unchanged post-refresh call must hit RuleCache")

    // 4. Live service with broken deck alongside good deck + two independent sessions (sA and sB).
    const sessions = new ServiceSessions({ configDir: playbook, env: isolatedEnv, machineEnv: SANITIZED_HOST.linuxEnv })
    sessions.publish({ program: "claude-code", session: "sA", namespace: "contract", value: { focus: { abilities: ["domain:craft"] } } })
    sessions.publish({ program: "claude-code", session: "sB", namespace: "contract", value: { focus: { abilities: [] } } })

    const sAFirst = await sessions.evaluate({ program: "claude-code", session: "sA", moments: ["prompt"], overrides: { prompt: "Run live check" } })
    assert.ok(sAFirst.deliveries.some((d) => d.id === "rule:domain:craft"))
    assert.ok(sAFirst.deliveries.some((d) => d.id === "skill:good-skill:full"))
    assert.ok(sAFirst.deliveries.some((d) => d.id === "rizzplay:goodtool:skill:live-skill"))
    assert.ok(sAFirst.missing.some((m) => m.id === "skill:bad-forms-skill" && m.reason === "text-refused"))
    assert.equal(sAFirst.deliveries.some((d) => d.id.includes("missing-body-skill")), false)

    // Session B has unloaded focus and never triggered "live": receives nothing from domain:craft or goodtool.
    const sBFirst = await sessions.evaluate({ program: "claude-code", session: "sB", moments: ["prompt"], overrides: { prompt: "Unrelated prompt" } })
    assert.deepEqual(sBFirst.deliveries, [])

    // 5. Live wording update on goodtool deck (without touching targets.json) triggers RuleCache refresh:
    //    Session A gets the updated goodtool text; Session B gets ZERO leaked state from Session A!
    const slicePath = join(goodDeck, "slices", "skill.md")
    writeFileSync(slicePath, "Goodtool body v2 live update.\n", "utf8")
    const bumped = Math.floor(Date.now() / 1000) + 10
    utimesSync(slicePath, bumped, bumped)

    const refreshedSnap = await cache.registerRules(engineA, registry, playbook, "claude-code")
    assert.notStrictEqual(refreshedSnap, firstSnap, "live deck change must invalidate RuleCache")
    const stableAfterRefresh = await cache.registerRules(engineB, registry, playbook, "claude-code")
    assert.strictEqual(stableAfterRefresh, refreshedSnap, "post-refresh revision must stay cached")

    const sAUpdated = await sessions.evaluate({ program: "claude-code", session: "sA", moments: ["post-tool"], overrides: { tool: "bash", command: "ls", output: "ok" } })
    assertOrderedDeliveries(sAUpdated.deliveries, [{ id: "rizzplay:goodtool:skill:live-skill", form: "full" }], {
      contextLabel: "live deck edit refreshes Session A",
      requiredSubstrings: ["Goodtool body v2 live update."],
    })

    const sBAfterRefresh = await sessions.evaluate({ program: "claude-code", session: "sB", moments: ["post-tool"], overrides: { tool: "bash", command: "ls", output: "ok" } })
    assert.deepEqual(sBAfterRefresh.deliveries, [], "RuleCache refresh must not leak Session A's scopes, triggers, or state into Session B")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("t-ca78bf (Check 4): packaged public import exposes no internal catalogue symbols and runs cleanly against unmodified playbooks and rizzplays", async () => {
  const testDir = dirname(fileURLToPath(import.meta.url))
  const pkgRoot = resolve(testDir, "..", "..")
  const distIndexUrl = pathToFileURL(join(pkgRoot, "dist", "src", "index.js")).href
  const publicApi = (await import(distIndexUrl)) as Record<string, unknown>

  // Public API must NOT be expanded with internal runtime catalogue types or helpers.
  for (const internalName of [
    "compileRuntimeCatalogue",
    "catalogueInputRevision",
    "compileRegistrySkillCatalogue",
    "resolveServiceSkillsFromCatalogue",
    "toolCatalogueEntries",
    "compileRizzplayEntries",
  ]) {
    assert.equal(internalName in publicApi, false, `internal helper "${internalName}" must not leak into public package exports`)
  }

  // Verify package exports declaration in package.json resolves to built dist/src/index.js and existing public exports work.
  const pkgJson = JSON.parse(readFileSync(join(pkgRoot, "package.json"), "utf8")) as {
    name: string
    exports?: { "."?: { import?: string; types?: string } }
  }
  assert.equal(pkgJson.exports?.["."]?.import, "./dist/src/index.js")
  assert.equal(typeof publicApi["compileServiceRules"], "function")
  assert.equal(typeof publicApi["startRizzstructionsService"], "function")
  assert.equal(typeof publicApi["RizzstructionsEngine"], "function")

  // Hermetically pack the tarball into a temp dir, unpack it, and verify the packaged public entry.
  const packDir = mkdtempSync(join(tmpdir(), "rizz-pack-import-"))
  const workspace = materializeBaselineWorkspace()
  const service = await startBaselineServiceHarness(workspace)
  try {
    const packEnv: NodeJS.ProcessEnv = {
      ...process.env,
      HOME: packDir,
      npm_config_cache: join(packDir, "npm-cache"),
    }
    const packed = execFileSync("npm", ["pack", "--pack-destination", packDir, "--json"], {
      cwd: pkgRoot,
      env: packEnv,
      encoding: "utf8",
    })
    const [tarball] = JSON.parse(packed) as Array<{ filename: string; files: Array<{ path: string }> }>
    const packagedPaths = new Set(tarball!.files.map((f) => f.path))
    assert.ok(packagedPaths.has("dist/src/index.js"), "package tarball includes public entry")
    assert.ok(packagedPaths.has("dist/src/service/runtime-catalogue.js"), "package tarball includes internal runtime catalogue")
    assert.ok(packagedPaths.has("dist/src/service/catalogue-revision.js"), "package tarball includes revision helper")
    assert.ok(packagedPaths.has("dist/src/skills/registry-skill-catalogue.js"), "package tarball includes registry skill catalogue")

    // Unpack the tarball and verify the packaged `dist/src/index.js` entry imports cleanly with workspace deps.
    const unpackedDir = join(packDir, "unpacked")
    mkdirSync(unpackedDir, { recursive: true })
    execFileSync("tar", ["-xzf", join(packDir, tarball!.filename), "-C", unpackedDir], { encoding: "utf8" })
    const packagedPkg = JSON.parse(readFileSync(join(unpackedDir, "package", "package.json"), "utf8")) as {
      exports?: { "."?: { import?: string } }
    }
    assert.equal(packagedPkg.exports?.["."]?.import, "./dist/src/index.js")
    const packagedDts = readFileSync(join(unpackedDir, "package", "dist", "src", "index.d.ts"), "utf8")
    assert.doesNotMatch(packagedDts, /runtime-catalogue|catalogue-revision|registry-skill-catalogue|catalogue-skills/)

    // Link workspace dependencies and execute a real import from the unpacked package tarball.
    const workspaceNodeModules = existsSync(join(pkgRoot, "node_modules", "@cmoniq"))
      ? join(pkgRoot, "node_modules")
      : resolve(pkgRoot, "..", "..", "node_modules")
    symlinkSync(workspaceNodeModules, join(unpackedDir, "package", "node_modules"), "dir")
    const unpackedEntryUrl = pathToFileURL(join(unpackedDir, "package", "dist", "src", "index.js")).href
    const unpackedApi = (await import(unpackedEntryUrl)) as {
      readonly compileServiceRules: typeof compileServiceRules
      readonly sectionKindOf: typeof sectionKindOf
    }
    assert.equal(unpackedApi.sectionKindOf(BASELINE_IDS.governedSkillRule), "rizzstructions.skill")
    assert.equal("compileRuntimeCatalogue" in unpackedApi, false)
    const unpackedRules = await unpackedApi.compileServiceRules(
      workspace.spec.registry,
      workspace.playbookDir,
      SANITIZED_HOST.linuxEnv,
      workspace.env,
      "claude-code",
    )
    assert.ok(unpackedRules.byOwner.has("project-handbooks"))
    assert.ok(unpackedRules.byOwner.has(BASELINE_IDS.governedTool))

    // Verify unmodified playbook + compiled rizzplay work end-to-end through the public compileServiceRules and service.
    const rules = await compileServiceRules(workspace.spec.registry, workspace.playbookDir, SANITIZED_HOST.linuxEnv, workspace.env, "claude-code")
    assert.ok(rules.byOwner.has("project-handbooks"))
    assert.ok(rules.byOwner.has("rizzstructions"))
    assert.ok(rules.byOwner.has(BASELINE_IDS.governedTool))

    await service.focusOn("claude-code", SANITIZED_HOST.sessionId, `target:${BASELINE_IDS.handbook}`, `domain:${BASELINE_IDS.domain}`)
    const answer = await service.postEvent("claude-code", SANITIZED_HOST.sessionId, ["prompt"], {
      prompt: "Prepare deploy",
      cwd: SANITIZED_HOST.cwd,
    })
    assert.ok(answer.deliveries.some((d) => d.id === BASELINE_IDS.registrySkillDelivery))
    assert.ok(answer.deliveries.some((d) => d.id === BASELINE_IDS.governedSkillRule))
    assert.equal(answer.deliveries.filter((d) => d.id === BASELINE_IDS.registrySkillDelivery).length, 1)
  } finally {
    await service.close()
    workspace.cleanup()
    rmSync(packDir, { recursive: true, force: true })
  }
})
