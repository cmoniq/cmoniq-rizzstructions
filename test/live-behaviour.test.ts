import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { OpenCodeProgramContext } from "@cmoniq/cmoniq-ide-adapter"
import {
  RizzstructionsEngine,
  compileGeneralReminderPrompts,
  createProjectHandbooks,
  type TargetRegistry,
} from "../src/index.js"
import { attachDelivery } from "./host-doubles.js"
import { archiveOf, eventLines } from "./log-archive.js"
import { FakeQuotapus } from "./quotapus-double.js"
import { attachRizzstructionsProgram, startServiceHarness, type ServiceHarness } from "./service-harness.js"

const COMPETING_REGISTRY: TargetRegistry = {
  general: {
    description: "Global rules.",
    alwaysSkills: ["follow-simons-conventions"],
  },
  skills: {
    "follow-simons-conventions": { brief: "Follow conventions brief.", nudge: "Follow conventions." },
    "marvin-craft": { brief: "Marvin craft brief.", nudge: "Marvin craft." },
    "board-craft": { brief: "Board craft brief.", nudge: "Board craft." },
  },
  targets: {
    marvin: {
      description: "Marvin personal assistant.",
      rules: "targets/marvin/AGENTS.md", rulesBrief: "Brief rules (targets/marvin/AGENTS.md)", rulesNudge: "Nudge rules (targets/marvin/AGENTS.md)",
      skills: ["marvin-craft"],
      match: {
        paths: ["configs/personal-hermes-stack", "05_documentation/docs/marvin"],
        keywords: ["marvin", "hermes"],
      },
    },
    board: {
      description: "The odroid board.",
      rules: "targets/board/AGENTS.md", rulesBrief: "Brief rules (targets/board/AGENTS.md)", rulesNudge: "Nudge rules (targets/board/AGENTS.md)",
      skills: ["board-craft"],
      match: {
        paths: ["homelab-host-docker/"],
        hosts: ["192.0.2.10"],
        keywords: ["odroid", "forgejo"],
      },
    },
  },
}

const COMPETING_FILES: Record<string, string> = {
  "targets/marvin/AGENTS.md": "# Marvin rules v1",
  "targets/board/AGENTS.md": "# Board rules v1",
  "targets/marvin/skills/marvin-craft/SKILL.md": "---\nname: marvin-craft\ndescription: Marvin craft\n---\nBody",
  "targets/board/skills/board-craft/SKILL.md": "---\nname: board-craft\ndescription: Board craft\n---\nBody",
}

interface Harness {
  dir: string
  hooks: Record<string, ((ev: any) => Promise<void> | void)[]>
  entries: Map<string, string>
  status: Map<string, any>
  injections: Array<{ sessionID: string; source: string; id: string; text: string }>
  /** The transcript of the sessions: the one way a prompt reaches the model. */
  transcript: Array<{ sessionID: string; text: string }>
  service: ServiceHarness
  cleanup(): void
}

async function startTargetsHarness(
  registry: TargetRegistry = COMPETING_REGISTRY,
  files: Record<string, string> = COMPETING_FILES,
  initialStatus?: Map<string, any>,
): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), "rizz-live-"))
  for (const [name, content] of Object.entries(files)) {
    const filePath = join(dir, name)
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(filePath, content)
  }
  writeFileSync(join(dir, "targets.json"), JSON.stringify(registry, null, 2))
  // The machine of the test holds rattorney: rattorney names the work of a session, so the focus
  // gate stays out of the writes of these sessions (the gate itself is tested in focus.test.ts).
  writeFileSync(
    join(dir, "cmoniq-tools.json"),
    JSON.stringify({ version: 1, tools: { rattorney: { enabled: true } } }, null, 2),
  )

  const hooks: Record<string, ((ev: any) => Promise<void> | void)[]> = {}
  const entries = new Map<string, string>()
  const status = initialStatus ?? new Map<string, any>()
  const injections: Array<{ sessionID: string; source: string; id: string; text: string }> = []
  const transcript: Array<{ sessionID: string; text: string }> = []

  const ctx = {
    session: {
      synthetic: async (input: { sessionID: string; text: string }) => void transcript.push({ sessionID: input.sessionID, text: input.text }),
      instructions: {
        entry: {
          put: async ({ key, value }: { key: string; value: string }) => void entries.set(key, value),
          remove: async ({ key }: { key: string }) => void entries.delete(key),
        },
      },
      hook(name: string, cb: (ev: any) => unknown) {
        ;(hooks[`session:${name}`] ??= []).push(cb as any)
      },
    },
    tool: {
      transform: async () => {},
      hook(name: string, cb: (ev: any) => unknown) {
        ;(hooks[`tool:${name}`] ??= []).push(cb as any)
      },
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
    publishInjection: (sessionID, source, id, text) => {
      injections.push({ sessionID, source, id, text })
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
    dir,
    hooks,
    entries,
    status,
    injections,
    transcript,
    service,
    cleanup: () => {
      client.detach()
    },
  }
}

let liveTurn = 0

/** Say something in a session and let the model call happen. */
async function say(h: Harness, sessionID: string, text: string): Promise<string[]> {
  const before = h.transcript.length
  const messageID = `m${++liveTurn}`
  for (const hook of h.hooks["session:prompt"] ?? []) {
    await hook({ sessionID, messageID, prompt: { text } })
  }
  const system: { type: string; text: string }[] = []
  for (const hook of h.hooks["session:context"] ?? []) {
    await hook({ sessionID, system })
  }
  return h.transcript.slice(before).map((entry) => entry.text)
}

test("Fault 3 (Option 3A): alternating reads never flap; 2 consecutive foreign writes or a foreign prompt switches", async () => {
  const h = await startTargetsHarness()
  try {
    // Session starts on marvin (auto-assigned from prompt).
    await say(h, "s1", "inspect configs/personal-hermes-stack/config.yaml")
    assert.equal(h.status.get("s1").target.id, "marvin")

    // Alternating reads across marvin and board 10 times: zero switches, zero flapping.
    for (let i = 0; i < 5; i++) {
      for (const hook of h.hooks["tool:execute.before"] ?? []) {
        await hook({
          sessionID: "s1",
          tool: "read",
          input: { filePath: "homelab-host-docker/docker-compose.yml" },
        })
      }
      await say(h, "s1", "keep going")
      assert.equal(h.status.get("s1").target.id, "marvin")

      for (const hook of h.hooks["tool:execute.before"] ?? []) {
        await hook({
          sessionID: "s1",
          tool: "read",
          input: { filePath: "configs/personal-hermes-stack/SOUL.md" },
        })
      }
      await say(h, "s1", "keep going")
      assert.equal(h.status.get("s1").target.id, "marvin")
    }
    assert.equal(h.injections.filter((i) => i.id === "switched").length, 0)

    // Single write to board does NOT switch yet; an intervening write to marvin resets the streak.
    for (const hook of h.hooks["tool:execute.before"] ?? []) {
      await hook({ sessionID: "s1", tool: "edit", input: { filePath: "homelab-host-docker/Caddyfile" } })
    }
    await say(h, "s1", "keep going")
    assert.equal(h.status.get("s1").target.id, "marvin")

    for (const hook of h.hooks["tool:execute.before"] ?? []) {
      await hook({ sessionID: "s1", tool: "edit", input: { filePath: "configs/personal-hermes-stack/SOUL.md" } })
      await hook({ sessionID: "s1", tool: "edit", input: { filePath: "homelab-host-docker/Caddyfile" } })
    }
    await say(h, "s1", "keep going")
    assert.equal(h.status.get("s1").target.id, "marvin", "intervening marvin write reset the board streak")

    // Second consecutive write to board switches immediately.
    for (const hook of h.hooks["tool:execute.before"] ?? []) {
      await hook({ sessionID: "s1", tool: "write", input: { filePath: "homelab-host-docker/compose.yml" } })
    }
    await say(h, "s1", "keep going")
    assert.equal(h.status.get("s1").target.id, "board")
    // The rules of the project handbook travel with the transcript of the next turn: the
    // switch happened, and the rules of the new handbook follow it.
    const turn = await say(h, "s1", "keep going")
    assert.match(turn.join(" "), /# Board rules v1/)
    assert.doesNotMatch(turn.join(" "), /# Marvin rules v1/)

    // A new user prompt clearly naming marvin switches immediately (intent-anchored, zero timer).
    await say(h, "s1", "now check marvin hermes logs")
    assert.equal(h.status.get("s1").target.id, "marvin")
  } finally {
    h.cleanup()
    await h.service.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})

test("Fault 1: the skills of the assigned project handbook are pushed into the context", async () => {
  const h = await startTargetsHarness()
  try {
    // Assigned via deterministic path signal.
    const context = await say(h, "s1", "update configs/personal-hermes-stack/config.yaml")

    const target = h.status.get("s1").target
    assert.equal(target.id, "marvin")
    // The full form of the skill of the project handbook travels with the transcript.
    assert.match(context.join(" "), /marvin-craft/)
  } finally {
    h.cleanup()
    await h.service.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})

test("Fault 2a: a rewritten general reminder speaks with its new wording, and restored sessions reload rules", async () => {
  const engine = new RizzstructionsEngine()
  const spoken: string[] = []
  const sink = {
    pushTranscript: async (text: string) => void spoken.push(text),
  }

  const v1: TargetRegistry = {
    general: {
      reminders: [{ id: "r1", title: "RULE ONE", enabled: true, forms: { full: "Old long text", brief: "Old long text", nudge: "Old short text" } }],
    },
    targets: {},
  }
  const v2: TargetRegistry = {
    general: {
      reminders: [{ id: "r1", title: "RULE ONE", enabled: true, forms: { full: "New long text", brief: "New long text", nudge: "New short text" } }],
    },
    targets: {},
  }

  engine.replaceOwnerRules("rizzstructions", compileGeneralReminderPrompts(v1))
  const first = await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(first.length, 1)
  assert.match(spoken.join(" "), /Old long text/)

  // The same step speaks the reminder once more: the attention budget pays for it again.
  const second = await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(second.length, 1)

  // Updated targets.json replaces the rules -> the running session gets the new wording with
  // the next step.
  engine.replaceOwnerRules("rizzstructions", compileGeneralReminderPrompts(v2))
  const third = await engine.evaluate("s1", "prompt", {}, sink)
  assert.equal(third.length, 1)
  assert.match(spoken.join(" "), /New long text/)

  // Restored project-handbooks session after reload refreshes the rules of the handbook from disk.
  const persisted = new Map<string, any>([
    ["s2", { target: { id: "marvin", derived: true, loadedSkills: ["follow-simons-conventions", "marvin-craft"] } }],
  ])
  const h = await startTargetsHarness(
    COMPETING_REGISTRY,
    { ...COMPETING_FILES, "targets/marvin/AGENTS.md": "# Marvin rules v2" },
    persisted,
  )
  try {
    await say(h, "s2", "keep going")
    assert.match(h.transcript.map((entry) => entry.text).join(" "), /# Marvin rules v2/)
  } finally {
    h.cleanup()
    await h.service.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})

test("Fault 2b: every location keeps its own trace, and the sessions of the locations stay apart", async () => {
  const logDir = mkdtempSync(join(tmpdir(), "rizz-multi-"))
  const dir = mkdtempSync(join(tmpdir(), "rizz-multi-cfg-"))
  const service = await startServiceHarness(dir)
  const clients: Array<{ detach(): void }> = []
  try {
    const hooksByLoc: Array<Record<string, ((ev: any) => Promise<void> | void)[]>> = []
    for (const location of ["/tmp/wt1", "/tmp/wt2", "/tmp/wt3"]) {
      const hooks: Record<string, ((ev: any) => Promise<void> | void)[]> = {}
      hooksByLoc.push(hooks)
      const ctx = {
        location: { directory: location },
        session: {
          hook(name: string, cb: (ev: any) => unknown) {
            ;(hooks[`session:${name}`] ??= []).push(cb as any)
          },
        },
        tool: {
          hook(name: string, cb: (ev: any) => unknown) {
            ;(hooks[`tool:${name}`] ??= []).push(cb as any)
          },
        },
      } as unknown as OpenCodeProgramContext
      clients.push(
        await attachRizzstructionsProgram(ctx, {
          configDir: dir,
          serviceUrl: service.url,
          logDir: join(logDir, location.split("/").pop() ?? location),
        }),
      )
    }

    // Two turns in the first location: the trace of that location has one line per turn.
    for (const text of ["turn 1", "turn 2"]) {
      for (const hook of hooksByLoc[0]["session:prompt"] ?? []) {
        await hook({ sessionID: "s1", prompt: { text } })
      }
      for (const hook of hooksByLoc[0]["session:context"] ?? []) {
        await hook({ sessionID: "s1", system: [] })
      }
    }

    const lines = eventLines(archiveOf(join(logDir, "wt1")), "rizzstructions.ask.")
    assert.equal(lines.length, 2, "one outcome line per turn of the location")

    // The other locations never heard of the session of the first one.
    assert.equal(eventLines(archiveOf(join(logDir, "wt2")), "rizzstructions.ask.").length, 0)

  } finally {
    for (const client of clients) client.detach()
    await service.close()
    rmSync(logDir, { recursive: true, force: true })
    rmSync(dir, { recursive: true, force: true })
  }
})

/** Let the agent read a file in a session. */
async function read(h: Harness, sessionID: string, filePath: string): Promise<void> {
  for (const hook of h.hooks["tool:execute.before"] ?? []) {
    await hook({ sessionID, tool: "read", input: { filePath } })
  }
}

test("TST-RIZ-003, TST-RIZ-015: a path that the agent only reads never makes a project handbook fit", async () => {
  const h = await startTargetsHarness()
  try {
    // A session on marvin reads the files of the board through three turns: the look of the
    // drift sees the reads, and the board does not take over.
    await say(h, "s1", "inspect configs/personal-hermes-stack/config.yaml")
    assert.equal(h.status.get("s1").target.id, "marvin")
    for (let turn = 0; turn < 3; turn++) {
      await read(h, "s1", "homelab-host-docker/docker-compose.yml")
      await say(h, "s1", "keep going")
    }
    assert.equal(h.status.get("s1").target.id, "marvin")

    // A session without a project handbook reads the files of the board: they do not make the
    // handbook of the board fit.
    await say(h, "s2", "what do you think")
    await read(h, "s2", "homelab-host-docker/docker-compose.yml")
    await say(h, "s2", "and then")
    assert.notEqual(h.status.get("s2").target?.id, "board")
  } finally {
    h.cleanup()
    await h.service.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})
