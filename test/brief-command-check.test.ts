import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import {
  extractCommandsFromFullText,
  findBriefsMissingCommands,
  type TargetRegistry,
} from "../src/index.js"
import { runDoctor } from "../src/lifecycle/doctor.js"
import { runValidateCommand } from "../src/manage/validate.js"

/**
 * Proves #22: canonical command extraction from full forms and advisory detection of briefs that
 * omit every command named in their full form via `findBriefsMissingCommands`, `validate --check-briefs`,
 * and `doctor`.
 */

test("extractCommandsFromFullText reads fenced shell blocks and recognized inline commands while skipping builtins and prose", () => {
  const full = [
    "Run `rizzstructions validate --config dir` before saving `targets.json`.",
    "",
    "```bash",
    "# comment should be ignored",
    "cd /tmp && env FOO=1 rizzler compile --check",
    "echo done && npm test",
    "```",
  ].join("\n")

  assert.deepEqual(extractCommandsFromFullText(full), [
    "rizzstructions validate",
    "rizzler compile",
    "npm test",
  ])
})

test("findBriefsMissingCommands reports reminders, rules, skills, and conditional instructions omitting full-form commands", () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-brief-check-"))
  try {
    mkdirSync(join(dir, "targets", "demo", "skills", "deploy-demo"), { recursive: true })
    writeFileSync(
      join(dir, "targets", "demo", "AGENTS.md"),
      "# Demo\n\n```bash\nnpm test\n```\n",
      "utf8",
    )
    writeFileSync(
      join(dir, "targets", "demo", "skills", "deploy-demo", "SKILL.md"),
      "# Deploy\n\n```bash\nwrangler deploy\n```\n",
      "utf8",
    )

    const registry: TargetRegistry = {
      general: {
        reminders: [
          {
            id: "missing-cmd-reminder",
            title: "Missing command",
            forms: {
              full: "Always run `rattorney land` from a linked worktree.",
              brief: "Land branches cleanly from a linked worktree.",
              nudge: "Land cleanly.",
            },
          },
          {
            id: "good-cmd-reminder",
            title: "Has command",
            forms: {
              full: "Always run `rattorney land` from a linked worktree.",
              brief: "Run rattorney land from a linked worktree.",
              nudge: "Use rattorney land.",
            },
          },
          {
            id: "prose-only-reminder",
            title: "Pure prose",
            forms: {
              full: "Keep explanations concise and cite exact files.",
              brief: "Stay concise and cite files.",
              nudge: "Be concise.",
            },
          },
        ],
      },
      targets: {
        demo: {
          rules: "targets/demo/AGENTS.md",
          rulesBrief: "Keep demo tests green before merging.",
          rulesNudge: "Keep demo tests green.",
          skills: ["deploy-demo"],
          conditionalInstructions: [
            {
              id: "ci-missing",
              label: "CI missing cmd",
              on: ["tool.after"],
              forms: {
                full: "Run `rizzler compile --check` after deck edits.",
                brief: "Keep compiled deck files synchronized after edits.",
                nudge: "Sync compiled deck.",
              },
            },
          ],
        },
      },
      skills: {
        "deploy-demo": {
          brief: "Deploy the demo worker safely to production.",
          nudge: "Deploy demo safely.",
        },
      },
    }

    const gaps = findBriefsMissingCommands(registry, { configDir: dir })
    assert.deepEqual(
      gaps.map((g) => ({ id: g.id, location: g.location, commands: g.commands })),
      [
        {
          id: "missing-cmd-reminder",
          location: "general.reminders[0]",
          commands: ["rattorney land"],
        },
        {
          id: "target:demo",
          location: "targets.demo.rules",
          commands: ["npm test"],
        },
        {
          id: "ci-missing",
          location: "targets.demo.conditionalInstructions[0]",
          commands: ["rizzler compile"],
        },
        {
          id: "skill:deploy-demo",
          location: "skills.deploy-demo",
          commands: ["wrangler deploy"],
        },
      ],
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("validate --check-briefs and doctor report missing brief commands without failing a valid playbook", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-validate-briefs-"))
  try {
    const registry: TargetRegistry = {
      general: {
        reminders: [
          {
            id: "check-me",
            title: "Check me",
            forms: {
              full: "Run `rizzstructions validate --config .` before committing.",
              brief: "Verify the playbook before every commit.",
              nudge: "Verify the playbook.",
            },
          },
        ],
      },
    }
    writeFileSync(join(dir, "targets.json"), JSON.stringify(registry, null, 2), "utf8")

    let captured = ""
    const origWrite = process.stdout.write.bind(process.stdout)
    process.stdout.write = ((chunk: string | Uint8Array) => {
      captured += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8")
      return true
    }) as typeof process.stdout.write
    try {
      const code = await runValidateCommand(["--config", dir, "--check-briefs", "--json"])
      assert.equal(code, 0)
    } finally {
      process.stdout.write = origWrite
    }

    const parsed = JSON.parse(captured) as { ok: boolean; briefGaps: { id: string; commands: string[] }[] }
    assert.equal(parsed.ok, true)
    assert.equal(parsed.briefGaps.length, 1)
    assert.equal(parsed.briefGaps[0].id, "check-me")
    assert.deepEqual(parsed.briefGaps[0].commands, ["rizzstructions validate"])

    const doctor = await runDoctor({ config: dir, env: { HOME: dir, XDG_CONFIG_HOME: dir } })
    const playbookCheck = doctor.checks.find((c) => c.name === "playbook")
    assert.ok(playbookCheck?.ok)
    assert.match(playbookCheck?.detail ?? "", /1 brief\(s\) omit commands from their full form/)
    assert.match(playbookCheck?.detail ?? "", /--check-briefs/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
