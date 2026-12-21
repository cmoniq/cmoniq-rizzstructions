import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { OpenCodeProgramContext } from "@cmoniq/cmoniq-ide-adapter"
import {
  compileTargetInstructions,
  extractUseScopeSignals,
  matchUseScopes,
  createProjectHandbooks,
  type TargetRegistry,
} from "../src/index.js"
import { attachDelivery, FakeCatalogue } from "./host-doubles.js"
import {
  attachRizzstructionsProgram,
  said,
  skillIdsOf,
  startServiceHarness,
  type ServiceHarness,
} from "./service-harness.js"
import { FakeQuotapus } from "./quotapus-double.js"

/**
 * A registry that carries the split: two project handbooks that are worked on, two project handbooks that are
 * used through their usage manuals, and one project handbook that knows nothing about scopes.
 * Proves TST-RIZ-004, TST-RIZ-010, TST-RIZ-031 — the system requirements whose proof this suite carries.
 */
const SCOPED_REGISTRY: TargetRegistry = {
  general: {
    description: "Global rules.",
    alwaysSkills: ["follow-simons-conventions"],
  },
  skills: {
    "follow-simons-conventions": { brief: "Follow conventions brief.", nudge: "Follow conventions." },
    "noble-dev": { brief: "Noble dev brief.", nudge: "Noble dev." },
    "talk-to-marvin": { brief: "Talk to Marvin brief.", nudge: "Talk to Marvin." },
    "use-rattorney": { brief: "Use rattorney brief.", nudge: "Use rattorney." },
    "legacy-skill": { brief: "Legacy skill brief.", nudge: "Legacy skill." },
  },
  targets: {
    noble: {
      description: "The game prototype.",
      rules: "targets/noble/AGENTS.md", rulesBrief: "Brief rules (targets/noble/AGENTS.md)", rulesNudge: "Nudge rules (targets/noble/AGENTS.md)",
      scopes: {
        develop: {
          rules: "targets/noble/AGENTS.md", rulesBrief: "Brief rules (targets/noble/AGENTS.md)", rulesNudge: "Nudge rules (targets/noble/AGENTS.md)",
          skills: ["noble-dev"],
          match: { paths: ["noble-rot/"] },
          conditionalInstructions: [
            {
              id: "develop-instruction",
              label: "noble develop conditional instruction",
              on: "prompt",
              forms: { full: "Develop conditional instruction of noble.", brief: "Develop conditional instruction of noble.", nudge: "Develop conditional instruction of noble." },
            },
          ],
        },
      },
    },
    marvin: {
      description: "The personal assistant.",
      rules: "targets/marvin/AGENTS.md", rulesBrief: "Brief rules (targets/marvin/AGENTS.md)", rulesNudge: "Nudge rules (targets/marvin/AGENTS.md)",
      scopes: {
        develop: {
          rules: "targets/marvin/AGENTS.md", rulesBrief: "Brief rules (targets/marvin/AGENTS.md)", rulesNudge: "Nudge rules (targets/marvin/AGENTS.md)",
          match: { paths: ["personal-hermes-stack/"] },
        },
        use: {
          rules: "targets/marvin/USE.md", rulesBrief: "Brief rules (targets/marvin/USE.md)", rulesNudge: "Nudge rules (targets/marvin/USE.md)",
          skills: ["talk-to-marvin"],
          match: { keywords: ["ping marvin"] },
          conditionalInstructions: [
            {
              id: "use-instruction",
              label: "marvin use conditional instruction",
              on: "prompt",
              forms: { full: "Use conditional instruction of marvin.", brief: "Use conditional instruction of marvin.", nudge: "Use conditional instruction of marvin." },
            },
          ],
        },
      },
    },
    rattorney: {
      description: "The request contract tool.",
      scopes: {
        use: {
          rules: "targets/rattorney/USE.md", rulesBrief: "Brief rules (targets/rattorney/USE.md)", rulesNudge: "Nudge rules (targets/rattorney/USE.md)",
          skills: ["use-rattorney"],
          match: { keywords: ["ask rattorney"] },
        },
      },
    },
    legacy: {
      description: "A project handbook that knows nothing about scopes.",
      rules: "targets/legacy/AGENTS.md", rulesBrief: "Brief rules (targets/legacy/AGENTS.md)", rulesNudge: "Nudge rules (targets/legacy/AGENTS.md)",
      skills: ["legacy-skill"],
      match: { keywords: ["legacy"] },
    },
  },
}

const FILES: Record<string, string> = {
  "targets/noble/AGENTS.md": "# Noble rules",
  "targets/noble/skills/noble-dev/SKILL.md": "---\nname: noble-dev\ndescription: develop the game\n---\nBody",
  "targets/marvin/AGENTS.md": "# Marvin rules",
  "targets/marvin/USE.md": "# Marvin usage manual",
  "targets/marvin/skills/talk-to-marvin/SKILL.md":
    "---\nname: talk-to-marvin\ndescription: talk to marvin\n---\nBody",
  "targets/rattorney/USE.md": "# Rattorney usage manual",
  "targets/rattorney/skills/use-rattorney/SKILL.md":
    "---\nname: use-rattorney\ndescription: use the request contract\n---\nBody",
  "targets/legacy/AGENTS.md": "# Legacy rules",
  "targets/legacy/skills/legacy-skill/SKILL.md":
    "---\nname: legacy-skill\ndescription: a legacy skill\n---\nBody",
}

interface Harness {
  hooks: Record<string, Array<(ev: any) => Promise<void> | void>>
  /** The transcript of the session: everything the host carries into the model call. */
  transcript: Array<{ type: string; text: string }>
  skills: string[]
  mcp: string[]
  status: Map<string, any>
  service: ServiceHarness
  dir: string
  /** The quotapus that answers the identification of the session. */
  quotapus: FakeQuotapus
  /** Run every hook of a moment of the session. */
  run(name: string, event: any): Promise<void>
  /** Let go of the client of the service. */
  stop(): void
}

async function startHarness(registry: TargetRegistry = SCOPED_REGISTRY): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), "rizz-scopes-"))
  for (const [name, content] of Object.entries(FILES)) {
    const path = join(dir, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  writeFileSync(join(dir, "targets.json"), JSON.stringify(registry, null, 2))

  const hooks: Record<string, Array<(ev: any) => Promise<void> | void>> = {}
  const transcript: Array<{ type: string; text: string }> = []
  const mcp: string[] = []
  const status = new Map<string, any>()
  const catalogue = new FakeCatalogue()
  const skills = catalogue.added

  const ctx: any = {
    session: {
      synthetic: async ({ text }: { sessionID: string; text: string }) => {
        transcript.push({ type: "synthetic", text })
      },
      hook(name: string, cb: (ev: any) => unknown) {
        ;(hooks[`session:${name}`] ??= []).push(cb as any)
      },
    },
    skill: catalogue.skill,
    mcp: {
      transform: async (cb: (editor: { set(name: string, spec: Record<string, unknown>): void }) => void) => {
        cb({ set: (name: string) => void mcp.push(name) })
      },
      reload: async () => {},
    },
    tool: {
      transform: async () => {},
      hook(name: string, cb: (ev: any) => unknown) {
        ;(hooks[`tool:${name}`] ??= []).push(cb as any)
      },
    },
  }

  const quotapus = await FakeQuotapus.start()
  const service = await startServiceHarness(dir, "opencode", { modelEndpoint: quotapus.address })
  // The identification of the session asks quotapus, the one process of the machine
  // that talks to a model. The double of quotapus answers it.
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

  const client = await attachRizzstructionsProgram(ctx as unknown as OpenCodeProgramContext, {
    configDir: dir,
    serviceUrl: service.url,
    logDir: dir,
  })
  let turn = 0

  return {
    hooks,
    transcript,
    skills,
    mcp,
    status,
    service,
    dir,
    quotapus,
    async run(name: string, event: any): Promise<void> {
      const payload =
        name === "session:prompt" && event && !event.messageID
          ? { ...event, messageID: `m${++turn}` }
          : event
      for (const hook of hooks[name] ?? []) await hook(payload)
    },
    stop: () => client.detach(),
  }
}

test("the develop scope is locked to one project handbook: a new target prompt replaces the first", async () => {
  const h = await startHarness()
  try {
    await h.run("session:prompt", { sessionID: "s1", prompt: { text: "work on noble-rot/engine.ts" } })
    await h.run("session:context", { sessionID: "s1", system: [] })
    assert.match(said(h.transcript), /# Noble rules/)

    await h.run("session:prompt", { sessionID: "s1", prompt: { text: "now fix personal-hermes-stack/SOUL.md" } })
    await h.run("session:context", { sessionID: "s1", system: [] })
    // The scope that fits takes over: its rules travel with the transcript of the next turn.
    await h.run("session:prompt", { sessionID: "s1", prompt: { text: "now fix personal-hermes-stack/SOUL.md" } })

    assert.match(said(h.transcript), /# Marvin rules/)
    assert.match(said(h.transcript), /withdrawn/)
    assert.equal(h.status.get("s1").target.id, "marvin")
    assert.deepEqual(h.status.get("s1").target.useTargets, [])
  } finally {
    await h.service.close()
    await h.service.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})

test("two or more matched overlays sit beside one develop scope", async () => {
  const h = await startHarness()
  try {
    await h.run("session:prompt", {
      sessionID: "s1",
      prompt: { text: "work on noble-rot/engine.ts, ping marvin and ask rattorney" },
    })
    await h.run("session:context", { sessionID: "s1", system: [] })

    assert.match(said(h.transcript), /# Noble rules/)
    assert.equal(h.status.get("s1").target.id, "noble")

    assert.match(said(h.transcript), /# Marvin usage manual/)
    assert.match(said(h.transcript), /# Rattorney usage manual/)
    assert.deepEqual(h.status.get("s1").target.useTargets, [{ id: "marvin" }, { id: "rattorney" }])

    // The skills of the scopes travel into the transcript of the session.
    const skills = skillIdsOf(await h.service.ask("s1", ["prompt"]))
    assert.equal(skills.includes("skill:talk-to-marvin:full"), true)
    assert.equal(skills.includes("skill:use-rattorney:full"), true)
    assert.equal(skills.includes("skill:noble-dev:full"), true)
    // The catalogue of the host is never touched: the skills are pushed, never pulled.
    assert.deepEqual(h.skills, [])
  } finally {
    await h.service.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})

test("the conditional instructions of the develop scope and of the overlays fire together, each once", async () => {
  const h = await startHarness()
  try {
    await h.run("session:prompt", {
      sessionID: "s1",
      prompt: { text: "work on noble-rot/engine.ts and ping marvin" },
    })
    await h.run("session:context", { sessionID: "s1", system: [] })

    // The conditional instructions of the scopes travel with the transcript of the turn — each
    // of them speaks once in it.
    const spoken = said(h.transcript)
    assert.equal(spoken.match(/Develop conditional instruction of noble\./g)?.length, 1)
    assert.equal(spoken.match(/Use conditional instruction of marvin\./g)?.length, 1)
  } finally {
    await h.service.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})

test("a project handbook without a use scope is never activated as an overlay", async () => {
  const h = await startHarness()
  try {
    await h.run("session:prompt", { sessionID: "s1", prompt: { text: "work on the legacy stuff" } })
    await h.run("session:context", { sessionID: "s1", system: [] })

    assert.deepEqual(h.status.get("s1").target.useTargets, [])

    const useSignals = extractUseScopeSignals(SCOPED_REGISTRY)
    assert.equal(useSignals.has("legacy"), false)
    assert.equal(useSignals.has("marvin"), true)

    assert.deepEqual(matchUseScopes({ text: "work on the legacy stuff" }, useSignals), [])
  } finally {
    await h.service.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})

test("a use scope whose match hits joins the session on its own", async () => {
  const h = await startHarness()
  try {
    await h.run("session:prompt", { sessionID: "s1", prompt: { text: "please ping marvin about the calendar" } })
    await h.run("session:context", { sessionID: "s1", system: [] })

    assert.deepEqual(h.status.get("s1").target.useTargets, [{ id: "marvin" }])
    assert.match(said(h.transcript), /# Marvin usage manual/)
  } finally {
    await h.service.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})

test("the conditional instructions of a use scope keep their own id and stay silent without the overlay", async () => {
  const compiled = compileTargetInstructions(SCOPED_REGISTRY)
  const useInstruction = compiled.find((instruction) => instruction.id === "marvin:use:use-instruction")
  assert.ok(useInstruction, "the use conditional instruction of marvin is compiled")

  const developInstruction = compiled.find((instruction) => instruction.id === "noble:develop-instruction")
  assert.ok(developInstruction, "the develop conditional instruction of noble is compiled")

  const snapshot = (useTargets: { id: string; skills: string[] }[]) => ({
    handbooks: ["noble"],
    derived: true,
    unmatched: false,
    skills: [],
    loadedSkills: [],
    lastPrompt: "",
    useTargets,
  })

  let state = snapshot([{ id: "marvin", skills: [] }])
  const ctx = {
    state: <T>(namespace: string) => (namespace === "target" ? (state as unknown as T) : undefined),
    payload: {},
    toolCalls: 0,
  } as any

  assert.equal(await useInstruction.when!(ctx), true)
  assert.equal(await developInstruction.when!(ctx), true)

  state = snapshot([])
  assert.equal(await useInstruction.when!(ctx), false)
  assert.equal(await developInstruction.when!(ctx), true)
})
