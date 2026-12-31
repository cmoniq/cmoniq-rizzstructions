import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { contextSectionText } from "../src/core/context-sections.js"
import { HistoryStore, startRizzstructionsService, type InjectionDelivery, type InjectionStepRecord } from "../src/index.js"
import { UsedTexts, type UsedTextLine } from "../src/service/used-texts.js"
import { recordOf } from "./history-harness.js"

/** A delivery with a frame of its own: the id of the frame differs in every delivery. */
function delivery(id: string, body: string, form: InjectionDelivery["form"] = "full"): InjectionDelivery {
  return { id, form, reason: "activation", tokens: 1, text: contextSectionText(id, "TITLE", body) }
}

function step(session: string, deliveries: readonly InjectionDelivery[], at = 1_700_000_000_000): InjectionStepRecord {
  return {
    ...recordOf(session, 1, "prompt"),
    at,
    scopes: { projectHandbooks: ["acme"], usageManuals: [], craftDomains: [] },
    deliveries,
  }
}

function usesIn(dir: string): UsedTextLine[] {
  const path = join(dir, "uses.jsonl")
  if (!existsSync(path)) return []
  return readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line) as UsedTextLine)
}

function withDir(run: (dir: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "rizz-used-texts-"))
  try {
    run(join(root, "used-texts"))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test("a text that comes again in a session is one use, and the same text in two sessions is kept once (WF-RIZ-09)", () => {
  withDir((dir) => {
    const used = new UsedTexts(dir)
    used.add(step("s1", [delivery("skill:fix:full", "Reproduce first.")]))
    used.add(step("s1", [delivery("skill:fix:full", "Reproduce first.")], 1_700_000_009_000))
    used.add(step("s2", [delivery("skill:fix:full", "Reproduce first.")]))

    const uses = usesIn(dir)
    const texts = readdirSync(join(dir, "texts"))
    assert.equal(texts.length, 1)
    assert.equal(readFileSync(join(dir, "texts", texts[0]!), "utf8"), "TITLE\nReproduce first.")
    assert.deepEqual(uses.map((use) => use.session), ["s1", "s2"])
    assert.deepEqual(uses[0], {
      at: "2023-11-14T22:13:20.000Z",
      program: "opencode",
      session: "s1",
      projectHandbooks: ["acme"],
      id: "skill:fix:full",
      reason: "activation",
      text: texts[0],
    })
  })
})

test("a changed text is a new used text with a use of its own, and the old one stays", () => {
  withDir((dir) => {
    const used = new UsedTexts(dir)
    used.add(step("s1", [delivery("skill:fix:full", "Version one.")]))
    used.add(step("s1", [delivery("skill:fix:full", "Version two.")]))
    assert.equal(readdirSync(join(dir, "texts")).length, 2)
    assert.equal(new Set(usesIn(dir).map((use) => use.text)).size, 2)
  })
})

test("only full prompts of skills, project handbooks, usage manuals and craft domains count", () => {
  withDir((dir) => {
    const counted = [
      "skill:fix:full",
      "rizzplay:rattorney:skill:commit-approval",
      "rule:target:acme",
      "rule:use:cloudflare",
      "rule:domain:testing",
    ]
    const others = ["reminder:general", "rizzplay:rattorney:reminder:worktrees", "accountability-card", "acme:runbook"]
    const used = new UsedTexts(dir)
    used.add(step("s1", [...counted, ...others].map((id) => delivery(id, `Text of ${id}`))))
    used.add(step("s2", (["brief", "nudge", "notice"] as const).map((form) => delivery("skill:fix:full", form, form))))
    assert.deepEqual(usesIn(dir).map((use) => use.id), counted)
    assert.equal(readdirSync(join(dir, "texts")).length, counted.length)
  })
})

test("a restart, a second writer and a line that a crash cut off add no use twice", () => {
  withDir((dir) => {
    const first = new UsedTexts(dir)
    const second = new UsedTexts(dir)
    first.add(step("s1", [delivery("skill:fix:full", "Reproduce first.")]))
    second.add(step("s1", [delivery("skill:fix:full", "Reproduce first.")]))
    new UsedTexts(dir).add(step("s1", [delivery("skill:fix:full", "Reproduce first.")]))
    assert.equal(usesIn(dir).length, 1)

    const path = join(dir, "uses.jsonl")
    writeFileSync(path, `${readFileSync(path, "utf8")}{"at":"cut`, "utf8")
    const afterCrash = new UsedTexts(dir)
    afterCrash.add(step("s1", [delivery("skill:fix:full", "Reproduce first.")]))
    afterCrash.add(step("s2", [delivery("skill:fix:full", "Reproduce first.")]))
    const lines = readFileSync(path, "utf8").trim().split("\n")
    assert.equal(lines.length, 3)
    assert.equal((JSON.parse(lines[2]!) as UsedTextLine).session, "s2")
  })
})

test("a collection that cannot be written never stops the history", () => {
  withDir((dir) => {
    const root = join(dir, "..")
    writeFileSync(dir, "a file stands where the folder belongs", "utf8")
    const history = new HistoryStore({ dir: join(root, "history") })
    const used = new UsedTexts(dir)
    history.subscribe((record) => used.add(record))
    const stored = history.append(step("s1", [delivery("skill:fix:full", "Reproduce first.")]))
    assert.equal(stored.seq, 1)
  })
})

test("the service adds what it delivers to the collection in the data folder of the user", async () => {
  const root = mkdtempSync(join(tmpdir(), "rizz-used-texts-service-"))
  const env = { ...process.env, HOME: root, XDG_STATE_HOME: join(root, "state"), XDG_DATA_HOME: join(root, "data") }
  const configDir = join(root, "playbook")
  mkdirSync(configDir)
  writeFileSync(join(configDir, "handbook.md"), "Always build first.\n", "utf8")
  writeFileSync(
    join(configDir, "targets.json"),
    JSON.stringify({ targets: { acme: { description: "Acme", rules: "handbook.md", rulesBrief: "Build.", rulesNudge: "Build.", match: { keywords: ["acme"] } } } }),
    "utf8",
  )
  const service = await startRizzstructionsService({ configDir, env })
  try {
    const post = async (route: string, body: object): Promise<void> => {
      const response = await fetch(`${service.url}${route}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ program: "opencode", session: "s1", ...body }),
      })
      assert.equal(response.status, 200, await response.text())
    }
    await post("/state", {
      namespace: "target",
      value: { handbooks: ["acme"], derived: true, unmatched: false, skills: [], lastPrompt: "", useTargets: [], activeDomains: [] },
    })
    await post("/event", { moments: ["prompt"], overrides: { prompt: "Please have a look at this." } })
    const uses = usesIn(join(root, "data", "rizzstructions", "used-texts"))
    assert.deepEqual(uses.map((use) => [use.id, use.projectHandbooks]), [["rule:target:acme", ["acme"]]])
  } finally {
    await service.close()
    rmSync(root, { recursive: true, force: true })
  }
})
