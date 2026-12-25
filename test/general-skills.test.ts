import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { OpenCodeProgramContext } from "@cmoniq/cmoniq-ide-adapter"
import {
  type TargetRegistry,
} from "../src/index.js"
import { FakeCatalogue } from "./host-doubles.js"
import { attachRizzstructionsProgram, startServiceHarness, type ServiceHarness } from "./service-harness.js"

/**
 * A registry with one skill of the general layer that no scope names.
 *
 * The skill belongs to the general layer (`general.skills`) and its trigger is named in the
 * section of the skills: the work is what brings the skill into the session.
 */
const REGISTRY: TargetRegistry = {
  general: {
    description: "Global rules.",
    alwaysSkills: [],
    skills: ["explore-and-archive"],
  },
  skills: {
    "explore-and-archive": {
      priority: "high",
      brief: "Explore the domain and archive findings.",
      nudge: "Explore and archive.",
      triggers: [{ promptMatches: "explore" }],
    },
  },
}

const BODY =
  "---\nname: explore-and-archive\ndescription: explore a new domain\n---\nThe body of explore-and-archive"

interface Harness {
  hooks: Record<string, ((ev: any) => Promise<void> | void)[]>
  /** The transcript of the session: everything the host carries into the model call. */
  transcript: Array<{ type: string; text: string }>
  catalogue: FakeCatalogue
  service: ServiceHarness
  dir: string
  stop(): void
}

/**
 * A session of OpenCode with the client of the service and the service itself.
 *
 * The skills of the general layer live in the store beside `targets.json` — the place a
 * program does not scan. The service resolves them and hands the forms to the client.
 */
async function startHarness(registry: TargetRegistry = REGISTRY): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), "rizz-general-"))
  const path = join(dir, "general/skills/explore-and-archive/SKILL.md")
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, BODY)
  writeFileSync(join(dir, "targets.json"), JSON.stringify(registry, null, 2))

  const hooks: Record<string, ((ev: any) => Promise<void> | void)[]> = {}
  const transcript: Array<{ type: string; text: string }> = []
  const catalogue = new FakeCatalogue()
  const ctx = {
    session: {
      synthetic: async ({ text }: { sessionID: string; text: string }) => {
        transcript.push({ type: "synthetic", text })
      },
      hook(name: string, cb: (ev: any) => unknown) {
        ;(hooks[`session:${name}`] ??= []).push(cb as any)
      },
    },
    skill: catalogue.skill,
    tool: { transform: async () => {}, hook: () => {} },
  } as unknown as OpenCodeProgramContext

  const service = await startServiceHarness(dir)
  const client = await attachRizzstructionsProgram(ctx, {
    configDir: dir,
    serviceUrl: service.url,
    logDir: dir,
  })

  return { hooks, transcript, catalogue, service, dir, stop: () => client.detach() }
}

let generalTurn = 0

/**
 * Say something in a session and let the model call happen.
 *
 * The returned array is the context of that model call: the forms the attention budget
 * paced are in it.
 */
async function say(h: Harness, sessionID: string, text: string): Promise<string[]> {
  const before = h.transcript.length
  const messageID = `m${++generalTurn}`
  for (const hook of h.hooks["session:prompt"] ?? []) {
    await hook({ sessionID, messageID, prompt: { text } })
  }
  const system: { type: string; text: string }[] = []
  for (const hook of h.hooks["session:context"] ?? []) {
    await hook({ sessionID, system })
  }
  return h.transcript.slice(before).map((part) => part.text)
}

test("a skill of the general layer joins the session when its trigger answers to the work", async () => {
  const h = await startHarness()
  try {
    // The work does not call for the skill yet: it belongs to no session.
    const before = await say(h, "s1", "say hello")
    assert.doesNotMatch(before.join("\n"), /The body of explore-and-archive/)

    // The trigger answers to the work: the skill comes with its full form via context only.
    const context = await say(h, "s1", "explore the new domain")
    assert.match(context.join("\n"), /The body of explore-and-archive/)

    // The skill stays joined in the session even when the work changes (never withdrawn, and
    // refreshes with a paced nudge after the append-only minSteps interval).
    const after = await say(h, "s1", "now write the summary")
    assert.doesNotMatch(after.join("\n"), /\[terraform\]/)
    let refreshed = ""
    for (let i = 0; i < 20; i++) refreshed += (await say(h, "s1", `keep writing section ${i}`)).join("\n")
    assert.match(refreshed, /SKILL: explore-and-archive \(nudge\)/)
  } finally {
    await h.stop()
    await h.service.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})

test("the catalogue of the host is not touched when a skill of the general layer joins", async () => {
  const h = await startHarness()
  try {
    await say(h, "s1", "explore the new domain")

    assert.deepEqual(h.catalogue.added, [])
    assert.deepEqual(h.catalogue.removed, [])
  } finally {
    await h.stop()
    await h.service.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})
