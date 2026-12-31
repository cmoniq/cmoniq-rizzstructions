import test from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const RIZZSTRUCTIONS_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)))
const RIZZLER_ROOT = resolve(RIZZSTRUCTIONS_ROOT, "../rizzler")
const QUOTAPUS_ROOT = resolve(RIZZSTRUCTIONS_ROOT, "../quotapus")
const WOTTER_ROOT = resolve(RIZZSTRUCTIONS_ROOT, "../wotter")
const RATTORNEY_ROOT = resolve(RIZZSTRUCTIONS_ROOT, "../rattorney")
const REQCOON_ROOT = resolve(RIZZSTRUCTIONS_ROOT, "../reqcoon")

function packAndExtract(packageDir: string, workDir: string, name: string): {
  readonly extractedDir: string
  readonly entries: readonly string[]
} {
  const packDir = join(workDir, `pack-${name}`)
  const extractedDir = join(workDir, `extract-${name}`)
  const npmCache = join(workDir, "npm-cache")
  mkdirSync(packDir, { recursive: true })
  mkdirSync(extractedDir, { recursive: true })
  mkdirSync(npmCache, { recursive: true })
  const tgzName = execFileSync("npm", ["pack", "--silent", "--pack-destination", packDir], {
    cwd: packageDir,
    encoding: "utf8",
    env: { ...process.env, npm_config_cache: npmCache, HOME: workDir },
  })
    .trim()
    .split(/\r?\n/)
    .pop()!
  const tgzPath = join(packDir, tgzName)
  assert.ok(existsSync(tgzPath), `expected tarball ${tgzPath}`)
  const listing = execFileSync("tar", ["-tzf", tgzPath], { encoding: "utf8" })
    .trim()
    .split(/\r?\n/)
  execFileSync("tar", ["-xzf", tgzPath, "-C", extractedDir])
  return { extractedDir: join(extractedDir, "package"), entries: listing }
}

test("t-88bd63: packed @cmoniq/cmoniq-rizzler and @cmoniq/cmoniq-rizzstructions tarballs expose the generic contribution boundary", async (t) => {
  const siblingDirs = [RIZZLER_ROOT, QUOTAPUS_ROOT, WOTTER_ROOT, RATTORNEY_ROOT, REQCOON_ROOT]
  if (siblingDirs.some((dir) => !existsSync(join(dir, "package.json")))) {
    t.skip("sibling workspace packages are unavailable in standalone repository")
    return
  }
  const workDir = mkdtempSync(join(tmpdir(), "riz-packed-boundary-"))
  try {
    const rizzlerPacked = packAndExtract(RIZZLER_ROOT, workDir, "rizzler")
    const rizzstructionsPacked = packAndExtract(RIZZSTRUCTIONS_ROOT, workDir, "rizzstructions")
    const quotapusPacked = packAndExtract(QUOTAPUS_ROOT, workDir, "quotapus")
    const wotterPacked = packAndExtract(WOTTER_ROOT, workDir, "wotter")
    const rattorneyPacked = packAndExtract(RATTORNEY_ROOT, workDir, "rattorney")
    const reqcoonPacked = packAndExtract(REQCOON_ROOT, workDir, "reqcoon")

    // 1. Verify packed tarball file inventories include contribution modules/types and exclude tests.
    for (const required of [
      "package/dist/src/index.js",
      "package/dist/src/index.d.ts",
      "package/dist/src/contribution-types.js",
      "package/dist/src/contribution-types.d.ts",
      "package/dist/src/validate-contributions.js",
      "package/dist/src/validate-contribution-rules.js",
      "package/skills/write-rizzdeck/SKILL.md",
      "package/rizzplay/rizzler.json",
    ]) {
      assert.ok(rizzlerPacked.entries.includes(required), `rizzler tarball missing ${required}`)
    }
    assert.equal(
      rizzlerPacked.entries.some((entry) => entry.startsWith("package/dist/test/")),
      false,
      "rizzler tarball must not ship test builds",
    )

    for (const required of [
      "package/dist/src/index.js",
      "package/dist/src/index.d.ts",
      "package/dist/src/contributions/contribution-types.js",
      "package/dist/src/contributions/contribution-types.d.ts",
      "package/dist/src/contributions/validate-contribution.js",
      "package/dist/src/contributions/validate-contribution-fields.js",
      "package/dist/src/contributions/contribution-matcher.js",
      "package/dist/src/contributions/contribution-store.js",
      "package/dist/src/contributions/contribution-catalogue.js",
      "package/dist/src/contributions/handle-contribution-http.js",
      "package/dist/src/contributions/session-contribution-sync.js",
      "package/dist/src/service/host-identity-state.js",
      "package/dist/src/conditional-instructions/host-routed-guidance.js",
      "package/docs/reference.md",
    ]) {
      assert.ok(rizzstructionsPacked.entries.includes(required), `rizzstructions tarball missing ${required}`)
    }
    assert.equal(
      rizzstructionsPacked.entries.some((entry) => entry.startsWith("package/dist/test/")),
      false,
      "rizzstructions tarball must not ship test builds",
    )
    assert.equal(
      rizzstructionsPacked.entries.includes("package/dist/src/conditional-instructions/quota-advice.js"),
      false,
      "rizzstructions tarball must not ship retired quota-advice policy code",
    )
    assert.equal(
      rizzstructionsPacked.entries.includes("package/dist/src/companions/quotapus-session-state.js"),
      false,
      "rizzstructions tarball must not ship retired quotapus-session-state adapter",
    )
    assert.equal(
      rizzstructionsPacked.entries.includes("package/dist/src/conditional-instructions/stale-mcp-server.js"),
      false,
      "rizzstructions tarball must not ship retired stale-mcp-server policy code",
    )
    assert.equal(
      rizzstructionsPacked.entries.includes("package/dist/src/service/session-ide-mcp-state.js"),
      false,
      "rizzstructions tarball must not ship retired session-ide-mcp-state code",
    )
    assert.equal(
      rizzstructionsPacked.entries.includes("package/dist/src/companions/wotter-session-state.js"),
      false,
      "rizzstructions tarball must not ship retired wotter-session-state adapter",
    )
    for (const retired of [
      "package/dist/src/conditional-instructions/request-reading.js",
      "package/dist/src/conditional-instructions/accountability.js",
      "package/dist/src/conditional-instructions/offline-mode.js",
      "package/dist/src/conditional-instructions/deferred-wakeup.js",
      "package/dist/src/companions/wakeup-session-state.js",
      "package/dist/src/service/session-wakeup-state.js",
      "package/dist/src/conditional-instructions/requirement-identification.js",
      "package/dist/src/conditional-instructions/chain-propagation.js",
      "package/dist/src/conditional-instructions/chain-index.js",
      "package/dist/src/conditional-instructions/chain-report.js",
      "package/dist/src/service/chain-report.js",
      "package/dist/src/requirements/ontology.js",
    ]) {
      assert.equal(
        rizzstructionsPacked.entries.includes(retired),
        false,
        `rizzstructions tarball must not ship retired rattorney policy module ${retired}`,
      )
    }

    for (const required of [
      "package/dist/src/index.js",
      "package/dist/src/guidance/request-reading-policy.js",
      "package/dist/src/guidance/accountability-card-policy.js",
      "package/dist/src/guidance/post-edit-mirror-policy.js",
      "package/dist/src/guidance/offline-mode-policy.js",
      "package/dist/src/guidance/deferred-wakeup-policy.js",
      "package/dist/src/guidance/contract-contributions.js",
      "package/rizzplay/rattorney.json",
    ]) {
      assert.ok(rattorneyPacked.entries.includes(required), `rattorney tarball missing ${required}`)
    }

    for (const required of [
      "package/dist/src/index.js",
      "package/dist/src/stale-mcp-guidance.js",
      "package/dist/src/stale-mcp-recovery-watcher.js",
      "package/dist/src/publish-mcp-servers.js",
      "package/docs/stale-mcp-guidance.md",
    ]) {
      assert.ok(wotterPacked.entries.includes(required), `wotter tarball missing ${required}`)
    }

    for (const required of [
      "package/dist/src/index.js",
      "package/dist/src/quota-advice-policy.js",
      "package/dist/src/quota-advice-contribution.js",
      "package/dist/src/rizzstructions-publish.js",
      "package/rizzdeck/rizzdeck.json",
      "package/rizzdeck/files/quota-advice.md",
      "package/rizzplay/quotapus.json",
    ]) {
      assert.ok(quotapusPacked.entries.includes(required), `quotapus tarball missing ${required}`)
    }

    for (const required of [
      "package/dist/src/index.js",
      "package/dist/src/guidance/chain-report.js",
      "package/dist/src/guidance/chain-index.js",
      "package/dist/src/guidance/chain-propagation-policy.js",
      "package/dist/src/guidance/requirement-identification-policy.js",
      "package/dist/src/guidance/reqcoon-contributions.js",
      "package/dist/src/guidance/reqcoon-session-tool.js",
      "package/rizzplay/reqcoon.json",
    ]) {
      assert.ok(reqcoonPacked.entries.includes(required), `reqcoon tarball missing ${required}`)
    }

    // 2. Import the real packed public entrypoints from the extracted tarballs and exercise compile -> validate,
    //    plus verify packed quotapus contribution envelopes against packed rizzstructions.
    const rizzlerEntry = pathToFileURL(join(rizzlerPacked.extractedDir, "dist/src/index.js")).href
    const rizzstructionsEntry = pathToFileURL(join(rizzstructionsPacked.extractedDir, "dist/src/index.js")).href
    const quotapusEntry = pathToFileURL(join(quotapusPacked.extractedDir, "dist/src/index.js")).href
    const wotterEntry = pathToFileURL(join(wotterPacked.extractedDir, "dist/src/index.js")).href
    const rattorneyEntry = pathToFileURL(join(rattorneyPacked.extractedDir, "dist/src/index.js")).href
    const reqcoonEntry = pathToFileURL(join(reqcoonPacked.extractedDir, "dist/src/index.js")).href
    const quotapusBundledRizzplay = join(quotapusPacked.extractedDir, "rizzplay/quotapus.json")
    const rattorneyBundledRizzplay = join(rattorneyPacked.extractedDir, "rizzplay/rattorney.json")
    const reqcoonBundledRizzplay = join(reqcoonPacked.extractedDir, "rizzplay/reqcoon.json")
    const workspaceNodeModules = resolve(RIZZSTRUCTIONS_ROOT, "../../node_modules")
    symlinkSync(workspaceNodeModules, join(workDir, "node_modules"), "dir")

    const smokeScript = `
      import assert from "node:assert/strict"
      import { spawn } from "node:child_process"
      import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
      import { join } from "node:path"
      const rizzler = await import(${JSON.stringify(rizzlerEntry)})
      const rizz = await import(${JSON.stringify(rizzstructionsEntry)})
      const quotapus = await import(${JSON.stringify(quotapusEntry)})
      const wotter = await import(${JSON.stringify(wotterEntry)})
      const rattorney = await import(${JSON.stringify(rattorneyEntry)})
      const reqcoon = await import(${JSON.stringify(reqcoonEntry)})
      assert.equal("evaluateQuotaSwitchNudge" in rizz, false)
      assert.equal("createQuotaAdviceInstruction" in rizz, false)
      assert.equal("createStaleMcpServerInstruction" in rizz, false)
      assert.equal("isReportedMcpServerStillStale" in rizz, false)
      assert.equal("createRequestReadingInstruction" in rizz, false)
      assert.equal("createAccountabilityInstructions" in rizz, false)
      assert.equal("createOfflineModeInstruction" in rizz, false)
      assert.equal("createDeferredWakeupInstruction" in rizz, false)
      assert.equal("evaluateDeferredWakeups" in rizz, false)
      assert.equal("createRequirementIdentificationInstruction" in rizz, false)
      assert.equal("createChainPropagationInstructions" in rizz, false)
      assert.equal("buildChainPropagationInstruction" in rizz, false)
      assert.equal("chainReport" in rizz, false)
      const compiled = rizzler.compileRizzplay({
        schemaVersion: 1,
        tool: "packed-tool",
        version: "1.0.0",
        skills: [],
        files: { "files/tip.md": "Packed says {{item}}." },
        source: "/tmp/packed-tool/rizzdeck.json",
        contributions: [{
          id: "tip",
          label: "Packed tip",
          on: ["prompt"],
          factKeys: ["item"],
          forms: { fullFile: "files/tip.md", brief: "Packed {{item}}.", nudge: "Packed." },
        }],
      })
      assert.equal(compiled.contributions.length, 1)
      const entry = compiled.contributions[0]
      assert.equal(rizz.CONTRIBUTION_CONTRACT_VERSION, 1)
      const valid = rizz.validateContributionRequest({
        program: "claude-code",
        session: "ses-packed",
        contribute: {
          owner: "packed-tool",
          id: "tip",
          revision: 1,
          contract: rizz.CONTRIBUTION_CONTRACT_VERSION,
          content: { ref: entry.ref, digest: entry.digest },
          facts: { item: "verified" },
          observedAt: new Date().toISOString(),
        },
      }, new Map([[entry.ref, entry]]))
      assert.equal(valid.ok, true)

      // Verify packed quotapus contribution envelope against packed rizzstructions validator.
      const qRizzplay = JSON.parse(readFileSync(${JSON.stringify(quotapusBundledRizzplay)}, "utf8"))
      const qCompiled = qRizzplay.contributions.find((c) => c.ref === "quotapus/quota-advice")
      assert.ok(qCompiled, "packed quotapus rizzplay must declare quotapus/quota-advice")
      const nowMs = Date.now()
      const decision = quotapus.evaluateMachineQuotaAdvice({
        readAt: new Date(nowMs).toISOString(),
        recommended: [
          {
            rank: 1,
            subscription: "claude",
            label: "Claude",
            pool: "general",
            primaryUrgency: 2.5,
            reason: "57% week left",
            week: { resetAt: new Date(nowMs + 40 * 3_600_000).toISOString() },
          },
          {
            rank: 2,
            subscription: "google",
            label: "Google",
            pool: "gemini",
            primaryUrgency: 1.5,
            reason: "95% week left",
            week: { resetAt: new Date(nowMs + 73 * 3_600_000).toISOString() },
          },
        ],
      }, { nowMs })
      assert.equal(decision.action, "publish")
      const qRequest = quotapus.buildQuotaAdviceContributionRequest(decision, {
        content: { ref: qCompiled.ref, digest: qCompiled.digest },
        revision: 1,
      })
      const qValidated = rizz.validateContributionRequest(qRequest, new Map([[qCompiled.ref, qCompiled]]))
      assert.equal(qValidated.ok, true)

      // Verify packed rattorney contribution envelopes (request-reading, accountability-card, post-edit-mirror, offline-mode)
      // against packed rizzstructions validator.
      const rRizzplay = JSON.parse(readFileSync(${JSON.stringify(rattorneyBundledRizzplay)}, "utf8"))
      const rCompiledMap = new Map(rRizzplay.contributions.map((c) => [c.ref, c]))
      for (const ref of [
        "rattorney/request-reading",
        "rattorney/accountability-card",
        "rattorney/post-edit-mirror",
        "rattorney/offline-mode",
        "rattorney/deferred-wakeup",
      ]) {
        assert.ok(rCompiledMap.has(ref), "packed rattorney rizzplay must declare " + ref)
      }
      const rRefs = rattorney.loadBundledContractContributionRefs(${JSON.stringify(rattorneyBundledRizzplay)})
      const rRequests = rattorney.buildContractContributionRequests({
        program: "claude-code",
        session: "ses-packed-rat",
        snapshot: {
          phase: "reading",
          isChatOnly: false,
          requests: [],
          activeRequests: [{ meaning: "Verify packed boundary", expectedResult: "all checks pass", phase: "working", current: true }],
          paths: ["src/packed.ts"],
          settled: [],
        },
        features: { requests: true },
        contentRefs: rRefs,
        mirrorStateDir: ${JSON.stringify(join(workDir, "packed-rat-mirror"))},
      })
      assert.equal(rRequests.length, 3, "packed rattorney builds request-reading, accountability-card, and post-edit-mirror")
      for (const req of rRequests) {
        const res = rizz.validateContributionRequest(req, rCompiledMap)
        assert.equal(res.ok, true, "packed rattorney contribution must validate: " + JSON.stringify(res))
      }
      const rOffline = rattorney.buildOfflineModeContributionRequest({
        program: "claude-code",
        session: "ses-packed-rat",
        offline: true,
        offlineSince: new Date(Date.now() - 45_000).toISOString(),
        contentRefs: rRefs,
        stateDir: ${JSON.stringify(join(workDir, "packed-rat-offline"))},
      })
      assert.ok(rOffline, "packed rattorney builds sustained offline-mode contribution")
      const rOfflineValidated = rizz.validateContributionRequest(rOffline, rCompiledMap)
      assert.equal(rOfflineValidated.ok, true)

      const rWakeup = rattorney.buildDeferredWakeupContributionRequest({
        program: "claude-code",
        session: "ses-packed-rat",
        tasks: [
          {
            id: "task:2026-12-30-packed-wake",
            shortId: "t-pck001",
            title: "Verify packed deferred wake-up",
            project: "rattorney",
            status: "backlog",
            wakeUp: { after: "2026-12-30" },
          },
        ],
        activeProjects: ["rattorney"],
        contentRefs: rRefs,
        stateDir: ${JSON.stringify(join(workDir, "packed-rat-wakeup"))},
        nowMs: Date.parse("2026-12-30T12:00:00.000Z"),
      })
      assert.ok(rWakeup, "packed rattorney builds deferred-wakeup contribution")
      const rWakeupValidated = rizz.validateContributionRequest(rWakeup, rCompiledMap)
      assert.equal(rWakeupValidated.ok, true)

      // Verify packed reqcoon contribution envelopes (requirement-identification + chain-propagation-instruction)
      // against packed rizzstructions validator.
      const rcRizzplay = JSON.parse(readFileSync(${JSON.stringify(reqcoonBundledRizzplay)}, "utf8"))
      const rcCompiledMap = new Map(rcRizzplay.contributions.map((c) => [c.ref, c]))
      for (const ref of ["reqcoon/requirement-identification", "reqcoon/chain-propagation-instruction"]) {
        assert.ok(rcCompiledMap.has(ref), "packed reqcoon rizzplay must declare " + ref)
      }
      const rcRefs = reqcoon.loadBundledReqcoonContributionRefs(${JSON.stringify(reqcoonBundledRizzplay)})
      const rcIdReq = reqcoon.buildRequirementIdentificationContributionRequest({
        program: "claude-code",
        session: "ses-packed-rc",
        revision: 1,
        contentRef: rcRefs.requirementIdentification,
        facts: {
          lines: ["Requirement identification (before the reading is recorded):", "- Search reqcoon."],
          briefText: "Identify governing requirements for demo.",
          nudgeText: "Name governing requirements (demo).",
        },
      })
      assert.equal(rizz.validateContributionRequest(rcIdReq, rcCompiledMap).ok, true)
      const rcChainReq = reqcoon.buildChainPropagationContributionRequest({
        program: "claude-code",
        session: "ses-packed-rc",
        revision: 1,
        contentRef: rcRefs.chainPropagation,
        facts: {
          lines: ["Requirement chain — the edit of src/app.ts touches the chain:", "- SRQ-DEM-001 — Keep chain aligned."],
          briefText: "Requirement chain: SRQ-DEM-001.",
          nudgeText: "Requirement chain touched (SRQ-DEM-001).",
        },
      })
      assert.equal(rizz.validateContributionRequest(rcChainReq, rcCompiledMap).ok, true)

      const unsupported = rizz.validateContributionRequest({
        program: "claude-code",
        session: "ses-packed",
        contribute: {
          owner: "packed-tool",
          id: "tip",
          revision: 1,
          contract: 99,
          content: { ref: entry.ref, digest: entry.digest },
          facts: { item: "verified" },
          observedAt: new Date().toISOString(),
        },
      }, new Map([[entry.ref, entry]]))
      assert.equal(unsupported.ok, false)
      assert.equal(unsupported.failure.reason, "unsupported-contract")

      // Verify packed wotter stale MCP guidance and inter-poll recovery watcher against packed rizzstructions.
      const wotterWorkDir = ${JSON.stringify(join(workDir, "packed-wotter-live"))}
      const wotterCfgDir = join(wotterWorkDir, "config")
      const wotterStateDir = join(wotterWorkDir, "state")
      mkdirSync(wotterCfgDir, { recursive: true })
      mkdirSync(wotterStateDir, { recursive: true })
      writeFileSync(join(wotterCfgDir, "targets.json"), JSON.stringify({ general: { reminders: [] }, targets: {} }))
      const wotterToolsFile = join(wotterWorkDir, "cmoniq-tools.json")
      writeFileSync(wotterToolsFile, JSON.stringify({ version: 1, tools: { wotter: { enabled: true } } }))
      const liveService = await rizz.startRizzstructionsService({
        configDir: wotterCfgDir,
        port: 0,
        announce: false,
        env: {
          ...process.env,
          HOME: wotterWorkDir,
          XDG_STATE_HOME: wotterStateDir,
          XDG_CONFIG_HOME: wotterCfgDir,
          CMONIQ_TOOLS_FILE: wotterToolsFile,
          RIZZSTRUCTIONS_STATE_DIR: wotterStateDir,
          RIZZSTRUCTIONS_CONFIG_DIR: wotterCfgDir,
          RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
        },
      })
      const staleProc = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
        env: { ...process.env, CMONIQ_MCP_BUILD_IDENTITY: "packed-outdated-1" },
        stdio: "ignore",
      })
      let watcher = null
      try {
        const wEnv = { ...process.env, RIZZSTRUCTIONS_SERVICE_URL: liveService.url }
        const initialEntries = [{ tool: "rattorney", pid: staleProc.pid, idePid: 81001, desiredIdentity: "packed-current-2" }]
        const diag = wotter.diagnoseStaleMcpServers(initialEntries)
        assert.equal(diag.guidance.length, 1)
        const published = await wotter.publishStaleMcpDiagnosis(diag, { env: wEnv })
        assert.equal(published, true)

        const ask = async (session, idePid) => {
          const res = await fetch(\`\${liveService.url}/event\`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ program: "claude-code", session, moments: ["prompt"], idePid, configDir: wotterCfgDir }),
          })
          assert.equal(res.status, 200)
          const data = await res.json()
          return data.deliveries.find((d) => d.id === "stale-mcp-server")?.text
        }
        assert.match((await ask("ses-packed-owner", 81001)) ?? "", /Your rattorney MCP server runs an outdated build/)
        assert.equal(await ask("ses-packed-other", 81002), undefined)

        watcher = wotter.startStaleMcpRecoveryWatcher(diag.stale, { env: wEnv, recheckIntervalMs: 25 })
        staleProc.kill("SIGKILL")
        await new Promise((r) => staleProc.once("exit", r))

        const deadline = Date.now() + 3000
        let cleared = false
        while (Date.now() < deadline) {
          if ((await ask("ses-packed-owner", 81001)) === undefined) {
            cleared = true
            break
          }
          await new Promise((r) => setTimeout(r, 25))
        }
        assert.equal(cleared, true, "packed wotter recovery watcher must clear stale guidance on packed rizzstructions before next poll")
      } finally {
        staleProc.kill("SIGKILL")
        await watcher?.stop()
        await liveService.close()
      }
    `
    execFileSync(process.execPath, ["--input-type=module", "-e", smokeScript], {
      env: { ...process.env, NODE_PATH: workspaceNodeModules },
      stdio: "pipe",
    })
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
})
