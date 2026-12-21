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
import { attachDelivery } from "./host-doubles.js"
import { FakeQuotapus } from "./quotapus-double.js"
import { attachRizzstructionsProgram, startServiceHarness, type ServiceHarness } from "./service-harness.js"

/**
 * What rizzstructions does on its own when the work moves on.
 *
 * Two rules are tested here: the project handbook that fits the work takes over the session,
 * and the overlay that no longer fits leaves it. Both are automatic — a choice that Simon
 * named stands, and then the agent asks him.
 * Proves TST-RIZ-015, TST-RIZ-016 — the system requirements whose proof this suite carries.
 */

const REGISTRY: TargetRegistry = {
  general: { description: "Global rules." },
  targets: {
    board: {
      description: "The board.",
      rules: "targets/board/AGENTS.md", rulesBrief: "Brief rules (targets/board/AGENTS.md)", rulesNudge: "Nudge rules (targets/board/AGENTS.md)",
      match: { hosts: ["192.0.2.10"] },
    },
    portal: {
      description: "Portal PRiM.",
      rules: "targets/portal/AGENTS.md", rulesBrief: "Brief rules (targets/portal/AGENTS.md)", rulesNudge: "Nudge rules (targets/portal/AGENTS.md)",
      match: { paths: ["projects/portal-"] },
    },
    marvin: {
      description: "The personal assistant.",
      rules: "targets/marvin/AGENTS.md", rulesBrief: "Brief rules (targets/marvin/AGENTS.md)", rulesNudge: "Nudge rules (targets/marvin/AGENTS.md)",
      scopes: {
        develop: { rules: "targets/marvin/AGENTS.md", rulesBrief: "Brief rules (targets/marvin/AGENTS.md)", rulesNudge: "Nudge rules (targets/marvin/AGENTS.md)" },
        use: { rules: "targets/marvin/USE.md", rulesBrief: "Brief rules (targets/marvin/USE.md)", rulesNudge: "Nudge rules (targets/marvin/USE.md)", match: { keywords: ["ping marvin"] } },
      },
    },
  },
}

const FILES: Record<string, string> = {
  "targets/board/AGENTS.md": "# Board rules",
  "targets/portal/AGENTS.md": "# Portal rules",
  "targets/marvin/AGENTS.md": "# Marvin rules",
  "targets/marvin/USE.md": "# Marvin usage manual",
}

interface Harness {
  hooks: Record<string, Array<(ev: any) => Promise<void> | void>>
  entries: Map<string, string>
  /** The transcript of the session: everything the host carries into the model call. */
  transcript: Array<{ type: string; text: string }>
  status: Map<string, any>
  service: ServiceHarness
  dir: string
  /** The quotapus that answers the identification of the session. */
  quotapus: FakeQuotapus
  /** Let go of the client of the service. */
  stop(): void
}

/** Run every hook of a moment of the session, in the order the plugins registered them. */
async function run(hooks: Harness["hooks"], name: string, event: any): Promise<void> {
  for (const hook of hooks[name] ?? []) await hook(event)
}

/** The text of the transcript of the session, from its first entry on. */
function said(transcript: Harness["transcript"], from = 0): string {
  return transcript
    .slice(from)
    .map((entry) => entry.text)
    .join("\n")
}

async function startHarness(registry: TargetRegistry = REGISTRY): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), "rizz-automatic-"))
  for (const [name, content] of Object.entries(FILES)) {
    const path = join(dir, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  writeFileSync(join(dir, "targets.json"), JSON.stringify(registry, null, 2))
  // The machine of the test holds rattorney: rattorney names the work of a session, so the focus
  // gate stays out of the writes of these sessions (the gate itself is tested in focus.test.ts).
  writeFileSync(
    join(dir, "cmoniq-tools.json"),
    JSON.stringify({ version: 1, tools: { rattorney: { enabled: true } } }, null, 2),
  )

  const hooks: Record<string, Array<(ev: any) => Promise<void> | void>> = {}
  const entries = new Map<string, string>()
  const status = new Map<string, any>()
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
    readStatus: (sid) => status.get(sid) ?? {},
  })
  attachDelivery(ctx, delivery)

  // The tool of the interface writes the prompts of the session into the transcript.
  const client = await attachRizzstructionsProgram(ctx, {
    configDir: dir,
    serviceUrl: service.url,
    logDir: dir,
  })

  return {
    hooks,
    entries,
    transcript,
    status,
    service,
    dir,
    quotapus,
    stop: () => client.detach(),
  }
}

/** The words of the system message of a turn. */
function words(system: Array<{ type: string; text: string }>): string {
  return system.map((message) => message.text).join("\n")
}

test("the project handbook that fits the work takes over the session", async () => {
  const h = await startHarness()
  try {
    // The work is about the board: the handbook that fits it is derived, not named by Simon.
    // The rules of the handbook travel with the transcript of the session.
    await run(h.hooks, "session:prompt", { sessionID: "s1", prompt: { text: "check ssh on 192.0.2.10" } })
    assert.match(said(h.transcript), /# Board rules/)

    // The work moves to the PRiM application: two consecutive writes in Portal make
    // the handbook that fits take over the session (a single read never switches it).
    await run(h.hooks, "tool:execute.before", {
      sessionID: "s1",
      tool: "edit",
      input: { filePath: "projects/portal-app/pom.xml" },
    })
    await run(h.hooks, "tool:execute.before", {
      sessionID: "s1",
      tool: "edit",
      input: { filePath: "projects/portal-app/src/App.java" },
    })
    const system: Array<{ type: string; text: string }> = []
    await run(h.hooks, "session:context", { sessionID: "s1", system })

    assert.equal(h.status.get("s1").target.id, "portal")
    assert.match(words(system), /The work moved to "portal" work/)
    // The agent is not asked to switch: the switch happened.
    assert.doesNotMatch(words(system), /Tell Simon which project handbook fits/)

    // The rules of the new handbook travel with the transcript of the next turn, and the
    // rules of the old one leave the session with a notice.
    const before = h.transcript.length
    await run(h.hooks, "session:prompt", { sessionID: "s1", prompt: { text: "now the application" } })
    const turn = said(h.transcript, before)
    assert.match(turn, /# Portal rules/)
    assert.match(turn, /withdrawn/)
    assert.doesNotMatch(turn, /# Board rules/)
  } finally {
    await h.service.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})

test("an overlay that a match put on falls away when the work leaves it", async () => {
  const h = await startHarness()
  try {
    await run(h.hooks, "session:prompt", { sessionID: "s1", prompt: { text: "please ping marvin about the calendar" } })
    await run(h.hooks, "session:context", { sessionID: "s1", system: [] })
    assert.deepEqual(h.status.get("s1").target.useTargets, [{ id: "marvin" }])

    // The manual of the overlay travels with the transcript of the turn that follows.
    await run(h.hooks, "session:prompt", { sessionID: "s1", prompt: { text: "please ping marvin about the agenda" } })
    assert.match(said(h.transcript), /# Marvin usage manual/)

    // The work moves on: the work at hand is the last turns of Simon, so the overlay falls
    // away when three turns without its work have passed.
    await run(h.hooks, "session:prompt", { sessionID: "s1", prompt: { text: "now the database schema of the app" } })
    await run(h.hooks, "session:prompt", { sessionID: "s1", prompt: { text: "and the tests of it" } })
    const before = h.transcript.length
    await run(h.hooks, "session:prompt", { sessionID: "s1", prompt: { text: "and now the docs of it" } })
    assert.deepEqual(h.status.get("s1").target.useTargets, [])
    // The manual leaves the transcript with a notice — the agent is told that it does not
    // apply any more.
    assert.match(said(h.transcript, before), /withdrawn/)
  } finally {
    await h.service.close()
    rmSync(h.dir, { recursive: true, force: true })
  }
})
