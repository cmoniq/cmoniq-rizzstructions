import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { OpenCodeProgramContext } from "@cmoniq/cmoniq-ide-adapter"
import {
  createProjectHandbooks,
  type TargetRegistry,
} from "../src/index.js"
import { attachDelivery, FakeCatalogue } from "./host-doubles.js"
import { FakeQuotapus } from "./quotapus-double.js"
import { attachRizzstructionsProgram, startServiceHarness, type ServiceHarness } from "./service-harness.js"

/**
 * A registry with one project handbook, one usage manual and one craft domain — enough to tell
 * the three scopes of a session apart.
 *
 * The skills travel with the transcript of the session; the catalogue of the host is never
 * touched (the old rows about the catalogue are retired).
 */
const PUSH_REGISTRY: TargetRegistry = {
  general: {
    description: "Global rules.",
    alwaysSkills: ["follow-simons-conventions"],
  },
  skills: {
    "follow-simons-conventions": { brief: "Follow Simon's conventions brief.", nudge: "Follow conventions." },
    "noble-dev": { brief: "Develop Noble Rot brief.", nudge: "Noble Rot dev." },
    "marvin-dev": { brief: "Develop Marvin brief.", nudge: "Marvin dev." },
    "talk-to-marvin": { brief: "Talk to Marvin brief.", nudge: "Talk to Marvin." },
    "web-craft": { brief: "Web craft brief.", nudge: "Web craft." },
  },
  targets: {
    noble: {
      description: "The game prototype.",
      scopes: {
        develop: {
          rules: "targets/noble/AGENTS.md", rulesBrief: "Brief rules (targets/noble/AGENTS.md)", rulesNudge: "Nudge rules (targets/noble/AGENTS.md)",
          skills: ["noble-dev"],
          match: { paths: ["noble-rot/"] },
        },
      },
    },
    marvin: {
      description: "The personal assistant.",
      scopes: {
        develop: {
          rules: "targets/marvin/AGENTS.md", rulesBrief: "Brief rules (targets/marvin/AGENTS.md)", rulesNudge: "Nudge rules (targets/marvin/AGENTS.md)",
          skills: ["marvin-dev"],
          match: { paths: ["personal-hermes-stack/"] },
        },
        use: {
          rules: "targets/marvin/USE.md", rulesBrief: "Brief rules (targets/marvin/USE.md)", rulesNudge: "Nudge rules (targets/marvin/USE.md)",
          skills: ["talk-to-marvin"],
          match: { keywords: ["ping marvin"] },
        },
      },
    },
  },
  domains: {
    "web-design": {
      description: "The craft of a web interface.",
      rules: "domains/web-design/AGENTS.md", rulesBrief: "Brief rules (domains/web-design/AGENTS.md)", rulesNudge: "Nudge rules (domains/web-design/AGENTS.md)",
      skills: ["web-craft", "follow-simons-conventions"],
      match: { keywords: ["web design", "css layout"] },
    },
  },
}

const FILES: Record<string, string> = {
  "targets/noble/AGENTS.md": "# Noble rules",
  "targets/noble/skills/noble-dev/SKILL.md":
    "---\nname: noble-dev\ndescription: develop the game\n---\nThe body of noble-dev",
  "targets/marvin/AGENTS.md": "# Marvin rules",
  "targets/marvin/skills/marvin-dev/SKILL.md":
    "---\nname: marvin-dev\ndescription: develop marvin\n---\nThe body of marvin-dev",
  "targets/marvin/USE.md": "# Marvin usage manual",
  "targets/marvin/skills/talk-to-marvin/SKILL.md":
    "---\nname: talk-to-marvin\ndescription: talk to marvin\n---\nThe body of talk-to-marvin",
  "domains/web-design/AGENTS.md": "# Web design rules",
  "domains/web-design/skills/web-craft/SKILL.md":
    "---\nname: web-craft\ndescription: the craft of a web interface\n---\nThe body of web-craft",
}

interface Harness {
  hooks: Record<string, ((ev: any) => Promise<void> | void)[]>
  /** The transcript of the session: everything the host carries into the model call. */
  transcript: Array<{ type: string; text: string }>
  catalogue: FakeCatalogue
  status: Map<string, any>
  service: ServiceHarness
  tool: Awaited<ReturnType<typeof attachRizzstructionsProgram>>["tool"]
  dir: string
  stop(): Promise<void>
  /** The quotapus that answers the identification of the session. */
  quotapus: FakeQuotapus
}

/**
 * A session of OpenCode with the adapter of the project handbook, the client of the service
 * and the service itself: the adapter publishes the state, the client asks what is due.
 */
async function startHarness(registry: TargetRegistry = PUSH_REGISTRY): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), "rizz-push-"))
  for (const [name, content] of Object.entries(FILES)) {
    const path = join(dir, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  writeFileSync(join(dir, "cmoniq-tools.json"), JSON.stringify({ version: 1, tools: { squirrelevant: { enabled: true } } }))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(registry, null, 2))

  const hooks: Record<string, ((ev: any) => Promise<void> | void)[]> = {}
  const transcript: Array<{ type: string; text: string }> = []
  const status = new Map<string, any>()
  const catalogue = new FakeCatalogue()

  const ctx = {
    session: {
      synthetic: async ({ text }: { sessionID: string; text: string }) => void transcript.push({ type: "synthetic", text }),
      hook(name: string, cb: (ev: any) => unknown) { (hooks[`session:${name}`] ??= []).push(cb as any) },
    },
    skill: catalogue.skill,
    mcp: { transform: async () => {}, reload: async () => {} },
    tool: {
      transform: async () => {},
      hook(name: string, cb: (ev: any) => unknown) { (hooks[`tool:${name}`] ??= []).push(cb as any) },
    },
  } as unknown as OpenCodeProgramContext

  // The identification of the session asks quotapus, the one process of the machine
  // that talks to a model. The double of quotapus answers it.
  const quotapus = await FakeQuotapus.start()
  const service = await startServiceHarness(dir, "opencode", { modelEndpoint: quotapus.address })
  const delivery = createProjectHandbooks({
    configDir: dir,
    serviceUrl: service.url,
    logDir: dir,
    publishStatus: (sid, patch) => {
      status.set(sid, { ...(status.get(sid) ?? {}), ...patch })
    },
    readStatus: (sid) => status.get(sid) ?? {},
  })
  attachDelivery(ctx, delivery)
  const client = await attachRizzstructionsProgram(ctx, {
    configDir: dir,
    serviceUrl: service.url,
    logDir: dir,
  })

  return {
    hooks,
    transcript,
    catalogue,
    status,
    service,
    tool: client.tool,
    dir,
    stop: async () => {
      client.detach()
      await service.close()
    },
    quotapus,
  }
}

/** Let the harness go and the scratch with it: a service that is not closed keeps the test alive. */
async function cleanup(h: Harness): Promise<void> {
  await h.stop()
  rmSync(h.dir, { recursive: true, force: true })
}

let pushTurn = 0

/**
 * Say something in a session and let the model call happen.
 *
 * The returned array is the transcript of that call: the forms the budget paced are in it.
 */
async function say(h: Harness, sessionID: string, text: string): Promise<string[]> {
  const before = h.transcript.length
  const messageID = `m${++pushTurn}`
  for (const hook of h.hooks["session:prompt"] ?? []) {
    await hook({ sessionID, messageID, prompt: { text } })
  }
  const system: { type: string; text: string }[] = []
  for (const hook of h.hooks["session:context"] ?? []) {
    await hook({ sessionID, system })
  }
  return h.transcript.slice(before).map((entry) => entry.text)
}

test("the forms of the skills are pushed into the transcript of the session", async () => {
  const h = await startHarness()
  try {
    const context = await say(h, "s1", "fix the web design and css layout")

    assert.equal(context.join("\n").includes("The body of web-craft"), true)
    // The skill travels with the transcript, so that the agent keeps the instructions
    // between two calls.
    assert.match(context.join("\n"), /web-craft/)
  } finally { await cleanup(h) }
})

test("the catalogue of the host is never touched", async () => {
  const h = await startHarness()
  try {
    await say(h, "s1", "fix the web design and css layout")
    await say(h, "s1", "now check the database schema")

    assert.deepEqual(h.catalogue.added, [])
    assert.deepEqual(h.catalogue.removed, [])
  } finally { await cleanup(h) }
})

test("a domain that leaves the session takes its skill with it", async () => {
  const h = await startHarness()
  try {
    const first = await say(h, "s1", "fix the web design and css layout")
    assert.equal(first.join("\n").includes("The body of web-craft"), true)

    const second = await say(h, "s1", "now check the database schema")
    // The transcript keeps what was said: the agent is told that the skill left.
    assert.match(second.join("\n"), /web-craft/)
    assert.match(second.join("\n"), /withdrawn/)
  } finally { await cleanup(h) }
})

test("the skill of the project handbook stays while a domain leaves", async () => {
  const h = await startHarness()
  try {
    const first = await say(h, "s1", "work on noble-rot/ui.ts web design and css layout")
    assert.match(first.join("\n"), /The body of noble-dev/)
    assert.match(first.join("\n"), /The body of web-craft/)
    const secondText = (await say(h, "s1", "now tune the combat math")).join("\n")
    assert.match(secondText, /web-craft/)
    assert.match(secondText, /withdrawn/)
    assert.doesNotMatch(secondText, /The body of web-craft/)
    assert.doesNotMatch(secondText, /"noble-dev" stopped belonging/)
  } finally { await cleanup(h) }
})

test("switching the project handbook takes the skills of the old one out", async () => {
  const h = await startHarness()
  try {
    const first = await say(h, "s1", "work on noble-rot/engine.ts")
    assert.match(first.join("\n"), /The body of noble-dev/)
    const second = await say(h, "s1", "now work on personal-hermes-stack/SOUL.md")
    const third = await say(h, "s1", "and now the deployment of it")
    assert.match(second.join("\n"), /withdrawn/)
    assert.match(second.join("\n"), /The body of marvin-dev/)
    assert.doesNotMatch(third.join("\n"), /"marvin-dev" stopped belonging/)
    assert.doesNotMatch(third.join("\n"), /The body of noble-dev/)
  } finally { await cleanup(h) }
})

test("an overlay that leaves takes its skill with it", async () => {
  const h = await startHarness()
  try {
    const first = await say(h, "s1", "work on noble-rot/engine.ts and ping marvin")
    assert.match(first.join("\n"), /The body of talk-to-marvin/)
    const secondText = (await say(h, "s1", "now tune the combat math")).join("\n")
    assert.match(secondText, /withdrawn/)
    assert.match(secondText, /talk-to-marvin/)
    assert.doesNotMatch(secondText, /"noble-dev" stopped belonging/)
  } finally { await cleanup(h) }
})

test("a session that is deleted gives its skills back", async () => {
  const h = await startHarness()
  try {
    await say(h, "s1", "fix the web design and css layout")
    const actions = await h.tool.handle({ kind: "session.end", ide: "opencode", sessionId: "s1", reason: "deleted" })
    assert.match(actions.map((action) => ("text" in action ? action.text : "")).join("\n"), /withdrawn/)
  } finally { await cleanup(h) }
})

test("a compaction brings the brief form of every skill of the session back", async () => {
  const h = await startHarness()
  try {
    await say(h, "s1", "fix the web design and css layout")
    // The summary of the compaction drops what the context held: the brief form of every skill
    // comes back, not a burst of full skills.
    const actions = await h.tool.handle({ kind: "compaction.after", ide: "opencode", sessionId: "s1" })
    const text = actions.map((action) => ("text" in action ? action.text : "")).join("\n")
    assert.match(text, /web-craft/)
    assert.match(text, /Web craft brief/)
    assert.doesNotMatch(text, /The body of web-craft/)
  } finally { await cleanup(h) }
})

test("a compaction tells the summarizer what has to survive it", async () => {
  const h = await startHarness()
  try {
    await say(h, "s1", "fix the web design and css layout")
    const actions = await h.tool.handle({ kind: "compaction.before", ide: "opencode", sessionId: "s1" })

    // One instruction, and it goes to the summarizer of the IDE, not into the session.
    const instructions = actions.filter((action) => action.kind === "inform-compaction")
    assert.equal(instructions.length, 1)
    assert.equal(actions.filter((action) => action.kind === "say").length, 0)

    const text = instructions[0].kind === "inform-compaction" ? instructions[0].text : ""
    assert.match(text, /about to be compacted/)
    // The service named the scopes of the session, so they are not "none".
    assert.match(text, /the active scopes: (?!none)/)
    assert.match(text, /the active requests: /)
    assert.match(text, /Informative note to all agents/)
    assert.match(text, /squirrelevant recall <id>/)
  } finally { await cleanup(h) }
})

test("a skill section names the skill alone, not the form it came in", async () => {
  const h = await startHarness()
  try {
    const context = await say(h, "s1", "fix the web design and css layout")
    assert.match(context.join("\n"), /of skill:web-craft within your context/)
  } finally { await cleanup(h) }
})

test("nothing advertises a skill to be pulled and no missing skill is reported", async () => {
  const h = await startHarness()
  try {
    const context = await say(h, "s1", "fix the web design and css layout")

    // The session keeps the skills that belong to it — and no list that asks the agent to
    // pull a skill.
    const text = context.join("\n")
    assert.doesNotMatch(text, /pull/i)
    assert.doesNotMatch(text, /missing skill/i)
  } finally { await cleanup(h) }
})

test("a skill that a scope names is given out once, not once per scope", async () => {
  const registry: TargetRegistry = {
    general: { alwaysSkills: [] },
    skills: {
      "shared-craft": { brief: "Shared craft brief.", nudge: "Shared craft." },
    },
    targets: {
      noble: { scopes: { develop: { skills: ["shared-craft"], match: { paths: ["noble-rot/"] } } } },
      marvin: { scopes: { use: { skills: ["shared-craft"], match: { keywords: ["ping marvin"] } } } },
    },
    domains: {
      "web-design": { skills: ["shared-craft"], match: { keywords: ["web design", "css layout"] } },
    },
  }
  const dir = mkdtempSync(join(tmpdir(), "rizz-shared-"))
  for (const [name, content] of Object.entries({
    "targets/noble/skills/shared-craft/SKILL.md": "---\nname: shared-craft\n---\nThe body of shared-craft",
    "targets/marvin/skills/shared-craft/SKILL.md": "---\nname: shared-craft\n---\nThe body of shared-craft",
    "domains/web-design/skills/shared-craft/SKILL.md": "---\nname: shared-craft\n---\nThe body of shared-craft",
  })) {
    const path = join(dir, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  writeFileSync(join(dir, "cmoniq-tools.json"), JSON.stringify({ version: 1, tools: { squirrelevant: { enabled: true } } }))
  writeFileSync(join(dir, "targets.json"), JSON.stringify(registry, null, 2))

  const catalogue = new FakeCatalogue()
  const hooks: Record<string, ((ev: any) => Promise<void> | void)[]> = {}
  const transcript: Array<{ type: string; text: string }> = []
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
    mcp: { transform: async () => {}, reload: async () => {} },
    tool: { transform: async () => {}, hook: () => {} },
  } as unknown as OpenCodeProgramContext

  const service = await startServiceHarness(dir)
  const delivery = createProjectHandbooks({ configDir: dir, serviceUrl: service.url, logDir: dir })
  const client = await attachRizzstructionsProgram(ctx, {
    configDir: dir,
    serviceUrl: service.url,
    logDir: dir,
  })
  attachDelivery(ctx, delivery)

  try {
    for (const hook of hooks["session:prompt"] ?? []) {
      await hook({ sessionID: "s1", prompt: { text: "work on noble-rot/ui.ts, ping marvin, fix web design and css layout" } })
    }

    const pushes = transcript.filter((entry) => entry.text.includes("The body of shared-craft"))
    assert.equal(pushes.length, 1)
  } finally {
    client.detach()
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
