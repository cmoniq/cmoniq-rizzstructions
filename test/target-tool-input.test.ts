/**
 * The path of the tool input of OpenCode V2.
 *
 * OpenCode V2 sends `path` where the older hosts sent `filePath`; the session must read both.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type TargetRegistry } from "../src/index.js"
import { FakeQuotapus } from "./quotapus-double.js"
import { startSessionHarness } from "./service-harness.js"

test("OpenCode V2 tool input using path (not filePath) activates matched domains via recentPaths", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-v2-path-"))
  const quotapus = await FakeQuotapus.start()
  try {
    const registry: TargetRegistry = {
      general: { description: "Global rules.", alwaysSkills: ["follow-project-conventions"] },
      skills: {
        "follow-project-conventions": { brief: "Follow conventions brief.", nudge: "Follow conventions." },
        "use-cmon-logging": { brief: "Use cmon-logging brief.", nudge: "Use cmon-logging." },
      },
      targets: {
        harness: { description: "The harness.", rules: "targets/harness/AGENTS.md", skills: [] },
      },
      domains: {
        "general-development": {
          description: "General development.",
          rules: "domains/general-development/AGENTS.md",
          skills: ["use-cmon-logging"],
          match: { paths: ["src/", ".ts"], keywords: ["error message"] },
        },
      },
    }
    writeFileSync(join(dir, "targets.json"), JSON.stringify(registry))
    mkdirSync(join(dir, "targets", "harness"), { recursive: true })
    writeFileSync(join(dir, "targets", "harness", "AGENTS.md"), "# Harness")
    mkdirSync(join(dir, "domains", "general-development", "skills", "use-cmon-logging"), { recursive: true })
    writeFileSync(join(dir, "domains", "general-development", "AGENTS.md"), "# General Dev")
    writeFileSync(
      join(dir, "domains", "general-development", "skills", "use-cmon-logging", "SKILL.md"),
      "---\nname: use-cmon-logging\ndescription: use cmon-logging\n---\nBody",
    )

    const h = await startSessionHarness({ configDir: dir, modelEndpoint: quotapus.address })
    try {
      await h.say("s1", "check status")

      // OpenCode V2 sends { path } instead of { filePath } on read/edit/write.
      await h.run("tool:execute.before", {
        sessionID: "s1",
        tool: "read",
        input: { path: "08_devOps_projects/squirrelevant/src/server.ts" },
      })
      await h.run("session:context", { sessionID: "s1", system: [] })

      const snapshot = await h.service.stateOf<any>("s1", "target")
      assert.deepEqual(snapshot.activeDomains.map((d: any) => d.id), ["general-development"])
    } finally {
      await h.stop()
    }
  } finally {
    await quotapus.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})
