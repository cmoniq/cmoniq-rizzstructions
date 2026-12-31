/**
 * Owner-only privileged signals vs less-privileged ordinary contributions through one generic
 * lifecycle (`SRQ-RIZ-110`, `SRQ-RIZ-109`, `SRQ-RIZ-111`, `t-87bb1b`).
 *
 * Proves:
 * - A native owner computing private local signals (private owner ledger + live IDE PID match)
 *   and an ordinary less-privileged tool observing plain public project files both use the exact
 *   same `POST /state` -> `POST /event` -> `POST /handoff` -> `settled`/`withdrawn` lifecycle.
 * - `rizzstructions onboard` runs strictly read-only on ordinary project files without needing to
 *   discover, read, or reproduce the owner-only signal.
 * - Neither the runtime `POST /state` validator nor the `rizzler` contribution schema accepts
 *   privilege-simulation fields, and `src/contributions/` contains zero privilege-tier branches.
 */
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { describe, it } from "node:test"
import { fileURLToPath } from "node:url"
import { compileRizzplay, validateRizzdeck, type Rizzdeck } from "@cmoniq/cmoniq-rizzler"
import { validateContributionRequest } from "../src/contributions/validate-contribution.js"
import { buildOnboardReport, renderOnboardGuide } from "../src/onboard/cli-onboard.js"
import { startRizzstructionsService } from "../src/service/server.js"
import {
  createContributionTestMachine,
  getJson,
  installFixtureContributionDeck,
  postJson,
} from "./contribution-companion-fixture.js"

const THIS_DIR = dirname(fileURLToPath(import.meta.url))
const RIZZSTRUCTIONS_ROOT = resolve(THIS_DIR, "../..")
const RIZZLER_ROOT = resolve(RIZZSTRUCTIONS_ROOT, "../rizzler")

describe("owner-only and less-privileged contributions through one generic lifecycle (SRQ-RIZ-110)", () => {
  it("WF-RIZ-06: runs an owner-only privileged signal and a less-privileged contribution through the identical lifecycle without onboarding parity", async () => {
    const machine = createContributionTestMachine("riz-priv-tiers-")
    try {
      // Simulate an ordinary project directory inspected by both an ordinary tool and `rizzstructions onboard`.
      const projectDir = join(machine.dir, "sample-app")
      mkdirSync(join(projectDir, "src"), { recursive: true })
      writeFileSync(
        join(projectDir, "package.json"),
        JSON.stringify({ name: "sample-app", version: "1.0.0", scripts: { test: "node --test" } }, null, 2),
        "utf8",
      )
      writeFileSync(join(projectDir, "src/index.ts"), "export const answer = 42\n", "utf8")
      writeFileSync(join(projectDir, "README.md"), "# Sample App\n", "utf8")

      // Simulate a private owner-only state file outside the project that only `vault-owner` can read.
      const privateOwnerStore = join(machine.dir, "owner-private-store", "vault-seal.json")
      mkdirSync(dirname(privateOwnerStore), { recursive: true })
      writeFileSync(
        privateOwnerStore,
        JSON.stringify({
          internalVaultSecret: "vault-private-only-signal-991",
          observedActiveIdePid: 4242,
          pendingSealCount: 2,
          sealTarget: "release-42",
        }),
        "utf8",
      )

      // 1. Native owner deck (`vault-owner`): exploits private owner state + live PID locally, emits only minimal domain facts.
      const vaultEntries = installFixtureContributionDeck(machine.env, {
        tool: "vault-owner",
        files: {
          "files/private-seal.md":
            "Vault seal notice: {{pendingSealCount}} pending seal(s) for {{sealTarget}}. Run `vault-owner seal {{sealTarget}}`.",
        },
        contributions: [
          {
            id: "private-seal",
            label: "Vault pending seal",
            on: ["prompt", "tool.after"],
            priority: "normal",
            factKeys: ["pendingSealCount", "sealTarget"],
            pace: { perRevision: true },
            settledBy: [{ commandMatches: "\\bvault-owner\\s+seal\\b" }],
            forms: {
              fullFile: "files/private-seal.md",
              brief: "Seal {{sealTarget}} ({{pendingSealCount}} pending) with `vault-owner seal {{sealTarget}}`.",
              nudge: "Run `vault-owner seal {{sealTarget}}`.",
            },
          },
        ],
      })
      const vaultCompiled = vaultEntries.get("vault-owner/private-seal")!

      // 2. Ordinary less-privileged tool (`lint-watcher`): reads only public `package.json`, has zero privileged access.
      const lintEntries = installFixtureContributionDeck(machine.env, {
        tool: "lint-watcher",
        files: {
          "files/missing-script.md":
            "Lint watcher: `{{configFile}}` is missing script `{{missingScript}}`.",
        },
        contributions: [
          {
            id: "missing-script",
            label: "Lint missing script",
            on: ["prompt"],
            priority: "low",
            factKeys: ["configFile", "missingScript"],
            pace: { perRevision: true },
            forms: {
              fullFile: "files/missing-script.md",
              brief: "Add `{{missingScript}}` to `{{configFile}}`.",
              nudge: "Add `{{missingScript}}` script.",
            },
          },
        ],
      })
      const lintCompiled = lintEntries.get("lint-watcher/missing-script")!

      const service = await startRizzstructionsService({
        configDir: machine.configDir,
        env: machine.env,
        port: 0,
      })
      try {
        // Owner computes its private decision locally from its private store and publishes via the generic envelope.
        const privateData = JSON.parse(readFileSync(privateOwnerStore, "utf8")) as {
          observedActiveIdePid: number
          pendingSealCount: number
          sealTarget: string
        }
        const pubVault = await postJson(service.url, "/state", {
          program: "vault-owner",
          scope: "machine",
          contribute: {
            owner: "vault-owner",
            id: "private-seal",
            revision: 1,
            contract: 1,
            content: { ref: vaultCompiled.ref, digest: vaultCompiled.digest },
            facts: {
              pendingSealCount: privateData.pendingSealCount,
              sealTarget: privateData.sealTarget,
            },
            match: { idePids: [privateData.observedActiveIdePid] },
            observedAt: new Date().toISOString(),
          },
        })
        assert.equal(pubVault.status, 200)

        // Ordinary tool computes its decision from public `package.json` and publishes via the identical envelope.
        const pkg = JSON.parse(readFileSync(join(projectDir, "package.json"), "utf8")) as {
          scripts: Record<string, string>
        }
        assert.equal(pkg.scripts.typecheck, undefined)
        const pubLint = await postJson(service.url, "/state", {
          program: "opencode",
          session: "priv-s1",
          contribute: {
            owner: "lint-watcher",
            id: "missing-script",
            revision: 1,
            contract: 1,
            content: { ref: lintCompiled.ref, digest: lintCompiled.digest },
            facts: { configFile: "package.json", missingScript: "typecheck" },
            observedAt: new Date().toISOString(),
          },
        })
        assert.equal(pubLint.status, 200)

        // Session with matching IDE PID 4242 receives BOTH contributions in one generic turn.
        const evMatched = await postJson(service.url, "/event", {
          program: "opencode",
          session: "priv-s1",
          moments: ["prompt"],
          eventId: "priv-1",
          eventKind: "prompt",
          idePid: 4242,
          commitMode: "handoff",
          cwd: projectDir,
          overrides: { prompt: "work on sample-app" },
        })
        assert.equal(evMatched.status, 200)
        const handoffMatched = evMatched.json.handoff as {
          epoch: number
          placedPrompts: Array<{ id: string; text: string }>
        }
        const placedMatched = handoffMatched.placedPrompts ?? []
        const vaultPrompt = placedMatched.find((p) => p.id === "vault-owner/private-seal")
        const lintPrompt = placedMatched.find((p) => p.id === "lint-watcher/missing-script")
        assert.ok(vaultPrompt, "owner-only signal should render through the generic lifecycle")
        assert.ok(lintPrompt, "less-privileged contribution should render through the same generic lifecycle")
        assert.match(vaultPrompt.text, /release-42/)
        assert.doesNotMatch(vaultPrompt.text, /vault-private-only-signal-991/)
        assert.match(lintPrompt.text, /typecheck/)

        const handoff = await postJson(service.url, "/handoff", {
          program: "opencode",
          session: "priv-s1",
          eventId: "priv-1",
          epoch: handoffMatched.epoch,
          sayStatus: "emitted",
          sayBoundary: "stdout-write",
        })
        assert.equal(handoff.status, 200)
        assert.equal(handoff.json.applied, true)

        // Confirm status inspection works identically for both tiers.
        const vaultStatus = await getJson(
          service.url,
          "/state?program=opencode&session=priv-s1&contribution=vault-owner/private-seal",
        )
        const lintStatus = await getJson(
          service.url,
          "/state?program=opencode&session=priv-s1&contribution=lint-watcher/missing-script",
        )
        assert.equal((vaultStatus.json.contribution as Record<string, unknown>).state, "handed_off")
        assert.equal((lintStatus.json.contribution as Record<string, unknown>).state, "handed_off")

        // Another session on a different IDE PID does not receive the PID-scoped owner signal.
        const evOtherPid = await postJson(service.url, "/event", {
          program: "opencode",
          session: "priv-s2",
          moments: ["prompt"],
          eventId: "priv-2",
          eventKind: "prompt",
          idePid: 9999,
          commitMode: "handoff",
          cwd: projectDir,
          overrides: { prompt: "work on sample-app" },
        })
        assert.equal(evOtherPid.status, 200)
        const handoffOther = evOtherPid.json.handoff as { placedPrompts: Array<{ id: string }> }
        const placedOther = handoffOther.placedPrompts ?? []
        assert.equal(placedOther.some((p) => p.id === "vault-owner/private-seal"), false)

        // Settle the owner-only signal via confirmed command output, and withdraw the ordinary contribution.
        const settleEv = await postJson(service.url, "/event", {
          program: "opencode",
          session: "priv-s1",
          moments: ["post-tool"],
          eventId: "priv-3",
          eventKind: "tool.after",
          idePid: 4242,
          commitMode: "handoff",
          cwd: projectDir,
          overrides: { tool: "bash", command: "vault-owner seal release-42" },
        })
        assert.equal(settleEv.status, 200)
        const settledVault = await getJson(
          service.url,
          "/state?program=opencode&session=priv-s1&contribution=vault-owner/private-seal",
        )
        assert.equal((settledVault.json.contribution as Record<string, unknown>).state, "settled")

        const withdrawLint = await postJson(service.url, "/state", {
          program: "opencode",
          session: "priv-s1",
          contribute: {
            owner: "lint-watcher",
            id: "missing-script",
            revision: 2,
            contract: 1,
            withdraw: true,
          },
        })
        assert.equal(withdrawLint.status, 200)
        const withdrawnLint = await getJson(
          service.url,
          "/state?program=opencode&session=priv-s1&contribution=lint-watcher/missing-script",
        )
        assert.equal((withdrawnLint.json.contribution as Record<string, unknown>).state, "withdrawn")

        // Onboarding agent runs deterministically against the project with ZERO access to or parity with `vault-owner`.
        const onboardReport = buildOnboardReport(projectDir, { configDir: machine.configDir })
        const onboardGuide = renderOnboardGuide(onboardReport)
        assert.equal(onboardReport.command, "onboard")
        assert.equal(onboardReport.projectId, "sample-app")
        assert.ok(onboardReport.signals.manifests.includes("package.json"))
        const serializedOnboard = `${JSON.stringify(onboardReport)}\n${onboardGuide}`
        assert.doesNotMatch(serializedOnboard, /vault-owner|private-seal|vault-private-only-signal-991|release-42/)
      } finally {
        await service.close()
      }
    } finally {
      rmSync(machine.dir, { recursive: true, force: true })
    }
  })

  it("refuses privilege-simulation fields in both runtime POST /state and rizzler deck schema, and keeps src/contributions/ free of privilege branches", () => {
    const machine = createContributionTestMachine("riz-no-priv-fields-")
    try {
      const compiledMap = installFixtureContributionDeck(machine.env, {
        tool: "ordinary",
        files: { "files/tip.md": "Ordinary tip for {{item}}." },
        contributions: [
          {
            id: "tip",
            label: "Ordinary tip",
            on: ["prompt"],
            factKeys: ["item"],
            forms: { fullFile: "files/tip.md", brief: "Tip {{item}}.", nudge: "Tip." },
          },
        ],
      })
      const compiled = compiledMap.get("ordinary/tip")!

      // Runtime POST /state validator refuses every privilege-simulation field on contribute and contribute.match.
      const forbiddenEnvelopeFields = [
        "privilegeLevel",
        "privileged",
        "elevated",
        "readOwnerStore",
        "inspectProc",
        "impersonate",
        "execCommand",
        "fetchUrl",
      ] as const
      for (const field of forbiddenEnvelopeFields) {
        const result = validateContributionRequest(
          {
            program: "opencode",
            session: "s-check",
            contribute: {
              owner: "ordinary",
              id: "tip",
              revision: 1,
              contract: 1,
              content: { ref: compiled.ref, digest: compiled.digest },
              facts: { item: "x" },
              observedAt: new Date().toISOString(),
              [field]: true,
            },
          },
          compiledMap,
        )
        assert.equal(result.ok, false, `contribute.${field} must be refused`)
        if (!result.ok) assert.equal(result.failure.reason, "unknown-field")
      }

      for (const matchField of ["privilegeLevel", "privileged", "ownerStorePath", "inspectProcess"]) {
        const result = validateContributionRequest(
          {
            program: "opencode",
            session: "s-check",
            contribute: {
              owner: "ordinary",
              id: "tip",
              revision: 1,
              contract: 1,
              content: { ref: compiled.ref, digest: compiled.digest },
              facts: { item: "x" },
              match: { [matchField]: "owner" },
              observedAt: new Date().toISOString(),
            },
          },
          compiledMap,
        )
        assert.equal(result.ok, false, `contribute.match.${matchField} must be refused`)
        if (!result.ok) assert.equal(result.failure.reason, "unknown-field")
      }

      // rizzler deck schema validator refuses privilege-simulation and executable fields on contributions[].
      for (const deckField of ["privilegeLevel", "privileged", "requireElevated", "readOwnerStore", "exec", "script"]) {
        const badDeck = {
          schemaVersion: 1,
          tool: "ordinary",
          version: "1.0.0",
          skills: [],
          contributions: [
            {
              id: "tip",
              label: "Ordinary tip",
              on: ["prompt"],
              factKeys: ["item"],
              [deckField]: "owner",
              forms: { fullFile: "files/tip.md", brief: "Tip {{item}}.", nudge: "Tip." },
            },
          ],
          files: { "files/tip.md": "Ordinary tip for {{item}}." },
          source: join(machine.dir, "rizzdeck.json"),
        } as unknown as Rizzdeck
        assert.throws(() => validateRizzdeck(badDeck), /refus|unknown|field|not allow/i)
        assert.throws(() => compileRizzplay(badDeck), /refus|unknown|field|not allow/i)
      }

      // Static hygiene guard: zero privilege-tier branches or fixture names in contribution runtime/schema sources.
      const forbiddenSourcePattern =
        /\b(privilegeLevel|isPrivileged|requireElevated|readOwnerStore|inspectProc|vault-owner|lint-watcher|beacon)\b|\/proc\//
      const sourceFiles = [
        ...readdirSync(join(RIZZSTRUCTIONS_ROOT, "src/contributions"))
          .filter((f) => f.endsWith(".ts"))
          .map((f) => join(RIZZSTRUCTIONS_ROOT, "src/contributions", f)),
        ...[
          join(RIZZLER_ROOT, "src/contribution-types.ts"),
          join(RIZZLER_ROOT, "src/validate-contributions.ts"),
          join(RIZZLER_ROOT, "src/validate-contribution-rules.ts"),
        ].filter((f) => existsSync(f)),
      ]
      for (const file of sourceFiles) {
        const body = readFileSync(file, "utf8")
        assert.equal(
          forbiddenSourcePattern.test(body),
          false,
          `${file} must not contain privilege-simulation logic or fixture names`,
        )
      }
    } finally {
      rmSync(machine.dir, { recursive: true, force: true })
    }
  })
})
