import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runCliInProcess, type CliRunResult } from "./in-process-cli.js"

function run(args: readonly string[], options: { readonly cwd?: string; readonly stdin?: string } = {}): Promise<CliRunResult> {
  return runCliInProcess(args, options)
}

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix))
}

function seedProjectAndConfig(work: string): { repo: string; cfg: string } {
  const repo = join(work, "sample-mono")
  const cfg = join(work, "playbook")
  mkdirSync(join(repo, ".git"), { recursive: true })
  mkdirSync(join(repo, "packages", "core", "src"), { recursive: true })
  mkdirSync(join(cfg, "targets", "sample-mono"), { recursive: true })
  writeFileSync(
    join(repo, "package.json"),
    JSON.stringify({
      name: "sample-mono",
      exports: { ".": "./dist/index.js", "./hooks": "./hooks/dist/index.js" },
      scripts: { test: "jest", build: "tsc --build", lint: "eslint ." },
    }),
    "utf8",
  )
  writeFileSync(join(repo, "packages", "core", "src", "index.ts"), "export const ok = true\n", "utf8")
  writeFileSync(join(cfg, "targets.json"), "{}\n", "utf8")
  return { repo, cfg }
}

test("validate --project-dir catches missing/unprefixed repo paths and allows real paths & package exports", async () => {
  const work = makeTempDir("rizz-hygiene-paths-")
  try {
    const { repo, cfg } = seedProjectAndConfig(work)
    const rulesFile = join(cfg, "targets", "sample-mono", "AGENTS.md")
    writeFileSync(
      rulesFile,
      [
        "# sample-mono",
        "- Real source: `packages/core/src/index.ts` and `package.json`.",
        "- Export subpath: `sample-mono/hooks` (declared in package.json exports).",
        "- Build output ignored: `packages/core/lib/index.js` and `dist/bundle.js`.",
        "- Hallucinated / unprefixed paths: `lib/internal.js`, `.ts/.tsx`, `packages/core/src/missing.ts`.",
      ].join("\n"),
      "utf8",
    )

    const targetDoc = {
      description: "Sample monorepo",
      colour: "info",
      rules: "targets/sample-mono/AGENTS.md",
      rulesBrief: "Run focused `yarn jest packages/core/src/index.test.ts` after edits.",
      rulesNudge: "Verify with `yarn jest packages/core/src/index.test.ts`.",
      match: { paths: [repo] },
    }
    const setRes = await run(["targets", "set", "sample-mono", "--stdin", "--config", cfg], {
      stdin: JSON.stringify(targetDoc),
    })
    assert.equal(setRes.status, 0, setRes.stderr)

    const failRes = await run(["validate", "--config", cfg, "--project-dir", repo, "--json"])
    assert.equal(failRes.status, 1)
    const failJson = JSON.parse(failRes.stdout) as {
      ok: boolean
      missingPaths: Array<{ path: string }>
      postEditBloat: unknown[]
    }
    assert.equal(failJson.ok, false)
    assert.deepEqual(
      failJson.missingPaths.map((m) => m.path).sort(),
      [".ts/.tsx", "lib/internal.js", "packages/core/src/missing.ts"],
    )
    assert.equal(failJson.postEditBloat.length, 0)

    // Fix the cited paths and verify pass
    writeFileSync(
      rulesFile,
      [
        "# sample-mono",
        "- Real source: `packages/core/src/index.ts` and `package.json`.",
        "- Export subpath: `sample-mono/hooks`.",
        "- Build output ignored: `packages/core/lib/index.js`.",
      ].join("\n"),
      "utf8",
    )
    const okRes = await run(["validate", "--config", cfg, "--project-dir", repo, "--json"])
    assert.equal(okRes.status, 0, okRes.stderr)
    const okJson = JSON.parse(okRes.stdout) as {
      ok: boolean
      hygiene: { checkedPaths: number; missingPaths: unknown[]; postEditBloat: unknown[] }
    }
    assert.equal(okJson.ok, true)
    assert.ok(okJson.hygiene.checkedPaths >= 2)
    assert.equal(okJson.hygiene.missingPaths.length, 0)
    assert.equal(okJson.hygiene.postEditBloat.length, 0)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

test("validate --project-dir refuses unfiltered whole-repo commands in tool.after hooks & briefs while allowing scoped commands and prohibitions", async () => {
  const work = makeTempDir("rizz-hygiene-bloat-")
  try {
    const { repo, cfg } = seedProjectAndConfig(work)
    writeFileSync(join(cfg, "targets", "sample-mono", "AGENTS.md"), "# sample-mono\n- `packages/core/src/index.ts`\n", "utf8")

    const bloatedTarget = {
      description: "Sample monorepo",
      colour: "info",
      rules: "targets/sample-mono/AGENTS.md",
      rulesBrief: "Run `npm run build` and `npm test` after every edit.",
      rulesNudge: "Run `make lint`.",
      match: { paths: [repo] },
      conditionalInstructions: [
        {
          id: "post-edit-verify",
          label: "Verify after edits",
          on: "tool.after",
          priority: "normal",
          trigger: {
            when: { tools: ["edit", "write"], pathContains: ["packages/"] },
            followUpAction: "Run `npm run build` then `npm test`.",
          },
          until: "turn-end",
          forms: {
            full: "Run `npm run build` and `yarn build` after edits.",
            brief: "Run `npm run build`.",
            nudge: "Run `npm test`.",
          },
        },
      ],
    }
    const setRes = await run(["targets", "set", "sample-mono", "--stdin", "--config", cfg], {
      stdin: JSON.stringify(bloatedTarget),
    })
    assert.equal(setRes.status, 0, setRes.stderr)

    const failRes = await run(["validate", "--config", cfg, "--project-dir", repo, "--json"])
    assert.equal(failRes.status, 1)
    const failJson = JSON.parse(failRes.stdout) as {
      ok: boolean
      postEditBloat: Array<{ field: string; matched: string }>
    }
    assert.equal(failJson.ok, false)
    assert.ok(failJson.postEditBloat.length >= 4, `expected bloat hits, got ${JSON.stringify(failJson.postEditBloat)}`)

    // Replace with scoped commands and an explicit prohibition ("never run make test") -> passes cleanly
    const scopedTarget = {
      ...bloatedTarget,
      rulesBrief: "Never run `npm run build` or `make test`; run `yarn test packages/core/src/index.test.ts`.",
      rulesNudge: "Run `TEST_ONLY=core make test-only`.",
      conditionalInstructions: [
        {
          ...bloatedTarget.conditionalInstructions[0],
          trigger: {
            when: { tools: ["edit", "write"], pathContains: ["packages/"] },
            followUpAction: "Run `npm test -- packages/core/src/index.test.ts`.",
          },
          forms: {
            full: "Avoid `yarn build`; run `yarn test packages/core/src/index.test.ts`.",
            brief: "Run `npm test -- packages/core/src/index.test.ts`.",
            nudge: "Verify: `TEST_ONLY=core make test-only`.",
          },
        },
      ],
    }
    const setRes2 = await run(["targets", "set", "sample-mono", "--stdin", "--config", cfg], {
      stdin: JSON.stringify(scopedTarget),
    })
    assert.equal(setRes2.status, 0, setRes2.stderr)

    const okRes = await run(["validate", "--config", cfg, "--project-dir", repo, "--json"])
    assert.equal(okRes.status, 0, okRes.stderr)
    assert.equal((JSON.parse(okRes.stdout) as { ok: boolean }).ok, true)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

test("onboard scaffolded templates pass validate --project-dir out of the box and refuse invalid --project-dir", async () => {
  const work = makeTempDir("rizz-hygiene-onboard-")
  try {
    const { repo, cfg } = seedProjectAndConfig(work)
    const onboardRes = await run(["onboard", repo, "--config", cfg, "--json"])
    assert.equal(onboardRes.status, 0, onboardRes.stderr)
    const report = JSON.parse(onboardRes.stdout) as {
      projectId: string
      commands: { validate: string }
      templates: {
        rulesRelPath: string
        rulesMarkdown: string
        skillId: string
        skillDocument: Record<string, unknown>
        targetDocument: Record<string, unknown>
      }
    }
    assert.ok(report.commands.validate.includes("--project-dir"), "onboard validate command should include --project-dir")

    writeFileSync(join(cfg, report.templates.rulesRelPath), report.templates.rulesMarkdown, "utf8")
    const sk = await run(["skill", "set", report.templates.skillId, "--stdin", "--config", cfg], {
      stdin: JSON.stringify(report.templates.skillDocument),
    })
    assert.equal(sk.status, 0, sk.stderr)
    const tg = await run(["targets", "set", report.projectId, "--stdin", "--config", cfg], {
      stdin: JSON.stringify(report.templates.targetDocument),
    })
    assert.equal(tg.status, 0, tg.stderr)

    const val = await run(["validate", "--config", cfg, "--project-dir", repo, "--json"])
    assert.equal(val.status, 0, val.stderr)
    assert.equal((JSON.parse(val.stdout) as { ok: boolean }).ok, true)

    // Invalid --project-dir flags fail with exit 2
    const missingVal = await run(["validate", "--config", cfg, "--project-dir"])
    assert.equal(missingVal.status, 2)
    const missingDir = await run(["validate", "--config", cfg, "--project-dir", join(work, "nope")])
    assert.equal(missingDir.status, 2)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

test("validate --project-dir inspects scopes.develop targets and missing-registry refusal names --file", async () => {
  const work = makeTempDir("rizz-hygiene-scoped-")
  try {
    const { repo, cfg } = seedProjectAndConfig(work)
    const emptyCfg = join(work, "missing-cfg")
    mkdirSync(emptyCfg, { recursive: true })
    const noReg = await run(["validate", "--config", emptyCfg])
    assert.equal(noReg.status, 1)
    assert.match(noReg.stderr, /rizzstructions validate --file <path>/)

    const rulesFile = join(cfg, "targets", "sample-mono", "AGENTS.md")
    writeFileSync(rulesFile, "# sample-mono\n- Missing: `packages/core/src/ghost.ts`\n", "utf8")
    const scopedRegistry = {
      targets: {
        "sample-mono": {
          description: "Scoped monorepo handbook",
          colour: "info",
          scopes: {
            develop: {
              rules: "targets/sample-mono/AGENTS.md",
              rulesBrief: "Run `npm run build` after editing.",
              rulesNudge: "Run `npm test`.",
              match: { paths: [repo] },
            },
          },
        },
      },
    }
    writeFileSync(join(cfg, "targets.json"), JSON.stringify(scopedRegistry, null, 2), "utf8")

    const failRes = await run(["validate", "--config", cfg, "--project-dir", repo, "--json"])
    assert.equal(failRes.status, 1)
    const failJson = JSON.parse(failRes.stdout) as {
      ok: boolean
      missingPaths: Array<{ path: string }>
      postEditBloat: Array<{ owner: string; field: string }>
    }
    assert.equal(failJson.ok, false)
    assert.deepEqual(failJson.missingPaths.map((m) => m.path), ["packages/core/src/ghost.ts"])
    assert.ok(failJson.postEditBloat.some((b) => b.owner === "target:sample-mono:develop" && b.field === "rulesBrief"))
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})
